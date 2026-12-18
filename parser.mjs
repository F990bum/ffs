import { scanLine, types } from './lexer.mjs?v=0.2.7'

export class FFSError extends Error {
  constructor(name, message, location, phase = 'runtime') {
    super(message)
    this.name = name
    this.line = location.line
    this.column = location.column
    this.phase = phase
  }
}

const escapes = new Map([['"', '"'], ['\\', '\\'], ['n', '\n'], ['r', '\r'], ['t', '\t']])
const valueCalls = new Set(['ask', 'valueof', 'typeof', ...types])
export const comparisons = new Set(['==', '!=', '<', '>', '<=', '>='])
export const logical = new Set(['&&', 'and', '||', 'or'])
const precedence = new Map([
  ['or', 1], ['||', 1], ['and', 2], ['&&', 2],
  ...Array.from(comparisons, op => [op, 3]),
  ['+', 4], ['-', 4], ['*', 5], ['/', 5], ['//', 5], ['%', 5], ['**', 7],
])

function syntax(token, message) {
  throw new FFSError('SyntaxError', message, token, 'compile')
}

function decode(token) {
  const literal = token.kind === 'literal-string'
  const raw = literal ? token.value.slice(1, -1) : token.value
  const text = raw.replace(/\\(.)/gu, (escape, char, index) => {
    if (!escapes.has(char)) {
      const column = token.column + Number(literal) + Array.from(raw.slice(0, index)).length
      syntax({ line: token.line, column }, '허용되지 않는 문자열 이스케이프입니다.')
    }
    return escapes.get(char)
  })
  return literal ? text : text.replace(/\{\{|\}\}/g, pair => pair[0])
}

function sourcePosition(prefix) {
  const lines = prefix.replace(/^\uFEFF/, '').split('\n')
  return { line: lines.length, column: Array.from(lines.at(-1)).length + 1 }
}

function validateSource(source) {
  const bad = /\r(?!\n)|[\uD800-\uDFFF]/u.exec(source)
  if (bad) syntax(sourcePosition(source.slice(0, bad.index)), '올바른 UTF-8 문자와 LF 또는 CRLF 줄바꿈이 필요합니다.')
  return source
}

// Keep the BOM until tokenization so only one signature is ignored. A textarea
// would silently turn a bare CR into LF, so check file bytes before display too.
export function decodeSource(bytes) {
  const decoder = () => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  try {
    return validateSource(decoder().decode(bytes))
  } catch (error) {
    if (!(error instanceof TypeError)) throw error
    let low = 0
    let high = bytes.length
    while (low < high) {
      const mid = Math.ceil((low + high) / 2)
      try {
        decoder().decode(bytes.subarray(0, mid), { stream: true })
        low = mid
      } catch {
        high = mid - 1
      }
    }
    const valid = decoder().decode(bytes.subarray(0, low), { stream: true })
    syntax(sourcePosition(validateSource(valid)), 'UTF-8로 해독할 수 없는 문자입니다.')
  }
}

function tokenize(source) {
  const tokens = []
  const lines = validateSource(source).replace(/^\uFEFF/, '').split(/\r?\n/)
  for (const [index, line] of lines.entries()) {
    const scanned = scanLine(line, index + 1)
    const parts = scanned.tokens.filter(t => t.kind !== 'space' && t.kind !== 'comment')
    if (!parts.length) continue
    if (tokens.at(-2)?.kind === '}' && ['elif', 'else'].includes(parts[0].kind)) tokens.pop()
    for (const part of parts) {
      if (part.kind === 'invalid') syntax(part, '해석할 수 없는 문자입니다.')
      if (part.kind === 'nested-format') syntax(part, '포맷 문자열 안에 포맷 문자열을 넣을 수 없습니다.')
      if (part.kind === 'unclosed-string') syntax(part, '문자열을 큰따옴표로 닫아야 합니다.')
      if (part.kind === 'literal-string' || part.kind === 'format-text') part.value = decode(part)
      tokens.push(part)
    }
    if (scanned.mode === 'format') {
      const open = parts.findLast(t => t.kind === 'format-start')
      syntax({ ...open, column: open.column + 1 }, '보간 문자열을 큰따옴표로 닫아야 합니다.')
    }
    tokens.push({ kind: 'end', line: index + 1, column: scanned.column })
  }
  tokens.push({ kind: 'eof', line: lines.length, column: Array.from(lines.at(-1)).length + 1 })
  return tokens
}

class Parser {
  constructor(tokens) {
    this.tokens = tokens
    this.index = 0
  }

  get next() {
    return this.tokens[this.index]
  }

  take() {
    return this.tokens[this.index++]
  }

  accept(kind) {
    if (this.next.kind === kind) return this.take()
  }

  expect(kind, message) {
    return this.accept(kind) ?? syntax(this.next, message ?? kind + ' 위치를 확인하세요.')
  }

  type() {
    if (!types.includes(this.next.kind)) syntax(this.next, 'int, float, bool, string 중 하나가 필요합니다.')
    return this.take().kind
  }

  clauses(declaration) {
    let target
    let expression
    if (this.accept('type')) target = this.type()
    if (!declaration || this.accept('set')) {
      if (!declaration) this.accept('to')
      expression = this.expression()
    }
    if (!target && this.accept('type')) target = this.type()
    return { target, expression }
  }

  statements(until, inLoop = false) {
    const statements = []
    while (this.next.kind !== until) {
      if (this.next.kind === 'eof') syntax(this.next, '블록을 }로 닫아야 합니다.')
      statements.push(this.statement(inLoop))
      if (this.next.kind !== '}') this.expect('end', '같은 블록의 문장은 줄바꿈으로 구분하세요.')
    }
    return statements
  }

  block(inLoop) {
    this.expect('{', '제어문과 같은 줄에 {가 필요합니다.')
    this.accept('end')
    const body = this.statements('}', inLoop)
    this.expect('}')
    return body
  }

  branch(token, inLoop) {
    const arms = []
    while (true) {
      const condition = this.expression()
      if (this.accept('then')) this.expect('run', 'then 다음에는 run이 필요합니다.')
      arms.push({ condition, body: this.block(inLoop) })
      if (this.accept('elif')) continue
      if (!this.accept('else')) break
      if (this.accept('if')) continue
      arms.push({ body: this.block(inLoop) })
      break
    }
    return { token, kind: 'if', arms }
  }

  statement(inLoop) {
    const token = this.take()
    const kind = token.kind
    switch (kind) {
      case 'identifier': {
        if (token.value === 'setclass' && this.next.kind === '(') {
          syntax(token, '개정 05에서는 settype(변수명, 자료형)을 사용하세요.')
        }
        this.expect('is', '변수명 뒤에 is가 필요합니다.')
        return { token, kind: 'set', name: token, expression: this.expression() }
      }
      case 'make':
      case 'set': {
        const name = this.expect('identifier', '변수명이 필요합니다.')
        return { token, kind, name, ...this.clauses(kind === 'make') }
      }
      case 'settype': {
        this.expect('(')
        const name = this.expect('identifier', '변수명이 필요합니다.')
        this.expect(',')
        const target = this.type()
        this.expect(')')
        return { token, kind, name, target }
      }
      case 'print': {
        this.expect('(')
        const args = []
        if (this.next.kind !== ')') {
          do args.push(this.expression())
          while (this.accept(','))
        }
        this.expect(')')
        return { token, kind, args }
      }
      case 'if':
        return this.branch(token, inLoop)
      case 'rep':
      case 'repeat': {
        // A times immediately inside the first matching ')' distinguishes
        // (n times) from an ordinary parenthesized expression such as (n) + 1.
        let wrapped = false
        if (this.next.kind === '(') {
          let depth = 0
          for (let i = this.index; this.tokens[i].kind !== 'end'; i++) {
            const part = this.tokens[i]
            if (part.kind === '(') depth++
            if (part.kind === ')' && --depth === 0) {
              wrapped = this.tokens[i - 1].kind === 'times'
              break
            }
          }
        }
        if (wrapped) this.take()
        const expression = this.next.kind === '{' ? undefined : this.expression()
        const times = Boolean(this.accept('times'))
        if (wrapped) this.expect(')')
        return { token, kind: 'repeat', expression, times, body: this.block(true) }
      }
      case 'continue':
      case 'break':
        if (!inLoop) syntax(token, kind + '는 repeat 블록 안에서만 쓸 수 있습니다.')
        return { token, kind }
      case 'rule':
        throw new FFSError('RuleError', '실행 규칙은 파일 맨 앞에만 쓸 수 있습니다.', token, 'compile')
      default:
        syntax(token, '문장이 필요합니다. 키워드와 중괄호 위치를 확인하세요.')
    }
  }

  expression(minimum = 1) {
    let left
    if (this.next.kind === '+' || this.next.kind === '-') {
      const token = this.take()
      left = { kind: 'unary', token, operand: this.expression(6) }
    } else {
      left = this.atom()
    }

    let level = precedence.get(this.next.kind)
    while (level >= minimum) {
      const token = this.take()
      const right = this.expression(token.kind === '**' ? level : level + 1)
      left = { kind: 'binary', token, left, right }
      if (comparisons.has(token.kind) && comparisons.has(this.next.kind)) {
        syntax(this.next, '비교식을 이어 쓰려면 and 또는 &&로 연결하세요.')
      }
      level = precedence.get(this.next.kind)
    }
    return left
  }

  format(token) {
    const parts = []
    while (!this.accept('format-end')) {
      if (this.next.kind === 'format-text') {
        parts.push(this.take())
      } else {
        this.expect('insert-open', '포맷 문자열을 큰따옴표로 닫아야 합니다.')
        parts.push(this.expression())
        this.expect('insert-close', '삽입식을 }로 닫아야 합니다.')
      }
    }
    return { kind: 'format', token, parts }
  }

  atom() {
    const token = this.next
    if (this.accept('(')) {
      const expression = this.expression()
      this.expect(')')
      return { kind: 'group', token, expression }
    }
    if (this.accept('format-start')) return this.format(token)
    if (['integer', 'decimal', 'literal-string', 'identifier', 'true', 'false'].includes(token.kind)) {
      return this.take()
    }
    if (!valueCalls.has(token.kind)) syntax(token, '식이 필요합니다.')
    this.take()
    this.expect('(')
    let argument
    if (token.kind === 'valueof') argument = this.expect('identifier', '변수명이 필요합니다.')
    else if (token.kind !== 'ask' || this.next.kind !== ')') argument = this.expression()
    this.expect(')')
    return { kind: 'call', token, argument }
  }
}

function parseRule(tokens, rules, seen) {
  const [start, name, amount, unit, end] = tokens
  const fail = (token, message) => {
    throw new FFSError('RuleError', message, token, 'compile')
  }
  if (name.kind !== 'identifier' || !['memorylimit', 'overflow'].includes(name.value)) fail(name, '알 수 없는 실행 규칙입니다.')
  if (seen.has(name.value)) fail(start, '같은 실행 규칙을 두 번 선언할 수 없습니다.')
  seen.add(name.value)
  if (name.value === 'overflow') {
    if (!['promote', 'error', 'wrap'].includes(amount.value) || amount.kind !== 'identifier') {
      fail(amount, 'overflow에는 promote, error, wrap 중 하나가 필요합니다.')
    }
    if (unit.kind !== 'end') fail(unit, 'overflow 설정 뒤에는 줄바꿈이 필요합니다.')
    rules.overflow = amount.value
    return
  }
  const units = new Map([['B', 1], ['KiB', 1024], ['MiB', 1048576]])
  if (amount.kind !== 'integer' || !/[1-9]/.test(amount.value)) fail(amount, '양의 정수로 한도를 지정하세요.')
  if (unit.kind !== 'identifier' || !units.has(unit.value) || unit.column <= amount.column + amount.value.length) {
    fail(unit, '수량 뒤에 공백을 두고 B, KiB 또는 MiB 단위를 쓰세요.')
  }
  if (end.kind !== 'end') fail(end, '단위 뒤에는 줄바꿈이 필요합니다.')
  rules.memorylimit = Number(amount.value) * units.get(unit.value)
}

function directives(tokens) {
  const rules = { overflow: 'promote', memorylimit: 64 * 1048576 }
  const seen = new Set()
  let index = 0
  while (tokens[index].kind === 'rule') {
    const from = index
    while (tokens[index++].kind !== 'end') {}
    parseRule(tokens.slice(from, index), rules, seen)
  }
  for (let i = index; i < tokens.length; i++) {
    if (tokens[i].kind === 'rule' && ['end', '{'].includes(tokens[i - 1]?.kind)) {
      throw new FFSError('RuleError', '실행 규칙은 파일 맨 앞에만 쓸 수 있습니다.', tokens[i], 'compile')
    }
  }
  return { rules, index }
}

export function parse(source) {
  const parser = new Parser(tokenize(source))
  const { rules, index } = directives(parser.tokens)
  parser.index = index
  try {
    return { rules, statements: parser.statements('eof') }
  } catch (error) {
    if (!(error instanceof RangeError)) throw error
    syntax(parser.next, '식이나 블록이 너무 깊게 중첩되었습니다.')
  }
}
