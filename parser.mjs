export class FFSError extends Error {
  constructor(name, message, location, phase = 'runtime') {
    super(message)
    this.name = name
    this.line = location.line
    this.column = location.column
    this.phase = phase
  }
}

const types = ['int', 'float', 'string']
const keywords = new Set([
  'rule', 'make', 'type', 'set', 'to', 'undefined',
  'print', 'ask', 'valueof', 'typeof', 'setclass', ...types,
])
const lexeme = /[ \t]+|[0-9]+(?:\.[0-9]+)?|[\p{L}_][\p{L}\p{Nd}_]*|\*\*|\/\/|[()+\-*/%,]/uy
const word = /^[\p{L}_]/u
const escapes = new Map([['"', '"'], ['\\', '\\'], ['n', '\n'], ['r', '\r'], ['t', '\t']])

function syntax(token, message) {
  throw new FFSError('SyntaxError', message, token, 'compile')
}

function tokenize(source, line) {
  const tokens = []
  let cursor = 0
  const location = () => ({ line, column: cursor + 1 })

  while (cursor < source.length && source[cursor] !== '#') {
    const start = location()
    if (source[cursor] === '"') {
      cursor++
      const chunks = []
      let chunkStart = cursor
      while (cursor < source.length && source[cursor] !== '"') {
        if (source[cursor] === '\\') {
          chunks.push(source.slice(chunkStart, cursor))
          const slash = location()
          const decoded = escapes.get(source[++cursor])
          if (decoded === undefined) syntax(slash, '허용되지 않는 문자열 이스케이프입니다.')
          chunks.push(decoded)
          chunkStart = cursor + 1
        }
        cursor++
      }
      if (cursor === source.length) syntax(start, '문자열을 큰따옴표로 닫아야 합니다.')
      chunks.push(source.slice(chunkStart, cursor++))
      tokens.push({ ...start, kind: 'literal-string', value: chunks.join('') })
      continue
    }

    lexeme.lastIndex = cursor
    const match = lexeme.exec(source)
    if (!match) syntax(start, '해석할 수 없는 문자입니다.')
    const [value] = match
    cursor = lexeme.lastIndex
    if (/^[ \t]/.test(value)) continue

    let kind = value
    if (/^[0-9]/.test(value)) kind = value.includes('.') ? 'decimal' : 'integer'
    if (word.test(value) && !keywords.has(value)) kind = 'identifier'
    tokens.push({ ...start, kind, value })
  }

  tokens.push({ ...location(), kind: 'end' })
  return tokens
}

const valueCalls = new Set(['ask', 'valueof', 'typeof', ...types])

class LineParser {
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
    if (!types.includes(this.next.kind)) syntax(this.next, 'int, float, string 중 하나가 필요합니다.')
    return this.take().kind
  }

  clauses(declaration) {
    let target
    let expression
    if (this.accept('type')) target = this.type()
    if (declaration ? this.accept('set') : true) {
      if (!declaration) this.accept('to')
      expression = this.expression()
    }
    if (!target && this.accept('type')) target = this.type()
    if (declaration && !expression && this.accept('set')) expression = this.expression()
    return { target, expression }
  }

  statement() {
    const token = this.take()
    let statement
    switch (token.kind) {
      case 'make':
      case 'set': {
        const name = this.expect('identifier', '변수명이 필요합니다.')
        statement = { token, kind: token.kind, name, ...this.clauses(token.kind === 'make') }
        break
      }
      case 'setclass': {
        this.expect('(')
        const name = this.expect('identifier', '변수명이 필요합니다.')
        this.expect(',')
        statement = { token, kind: token.kind, name, target: this.type() }
        this.expect(')')
        break
      }
      case 'print': {
        this.expect('(')
        const args = []
        if (this.next.kind !== ')') {
          do args.push(this.expression())
          while (this.accept(','))
        }
        this.expect(')')
        statement = { token, kind: token.kind, args }
        break
      }
      default:
        syntax(token, 'make, set, print 또는 setclass 문장이 필요합니다.')
    }
    this.expect('end', '문장 끝에 예상하지 못한 토큰이 있습니다.')
    return statement
  }

  expression(precedence = 0) {
    const operators = { '+': 1, '-': 1, '*': 2, '/': 2, '//': 2, '%': 2, '**': 4 }
    let left
    if (this.next.kind === '+' || this.next.kind === '-') {
      const token = this.take()
      left = { kind: 'unary', token, operand: this.expression(3) }
    } else {
      left = this.atom()
    }

    let level = operators[this.next.kind]
    while (level !== undefined && level >= precedence) {
      const token = this.take()
      const right = this.expression(level + (token.kind === '**' ? 0 : 1))
      left = { kind: 'binary', token, left, right }
      level = operators[this.next.kind]
    }
    return left
  }

  atom() {
    const token = this.next
    if (this.accept('(')) {
      const expression = this.expression()
      this.expect(')')
      return { kind: 'group', token, expression }
    }
    if (['integer', 'decimal', 'literal-string', 'identifier'].includes(token.kind)) return this.take()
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
  if (seen.has(name.value)) fail(name, '같은 실행 규칙을 두 번 선언할 수 없습니다.')
  seen.add(name.value)
  if (name.value === 'overflow') {
    if (amount?.kind !== 'identifier' || !['promote', 'error', 'wrap'].includes(amount.value) || unit?.kind !== 'end') {
      fail(amount ?? name, 'overflow에는 promote, error, wrap 중 하나가 필요합니다.')
    }
    rules.overflow = amount.value
    return
  }
  const units = new Map([['B', 1], ['KiB', 1024], ['MiB', 1048576]])
  if (amount?.kind !== 'integer' || !/[1-9]/.test(amount.value) ||
      unit?.kind !== 'identifier' || !units.has(unit.value) || unit.column <= amount.column + amount.value.length || end?.kind !== 'end') {
    fail(start, 'memorylimit에는 양의 정수와 B, KiB 또는 MiB 단위가 필요합니다.')
  }
  rules.memorylimit = Number(amount.value) * units.get(unit.value)
}

export function parse(source) {
  const rules = { overflow: 'promote', memorylimit: 64 * 1048576 }
  const seen = new Set()
  const statements = []
  const lines = source.replace(/^\uFEFF/, '').split(/\r?\n/)
  for (const [index, line] of lines.entries()) {
    const tokens = tokenize(line, index + 1)
    if (tokens[0].kind === 'end') continue
    if (tokens[0].kind === 'rule') {
      if (statements.length) {
        throw new FFSError('RuleError', '실행 규칙은 첫 실행문 앞에만 쓸 수 있습니다.', tokens[0], 'compile')
      }
      parseRule(tokens, rules, seen)
    } else {
      try {
        statements.push(new LineParser(tokens).statement())
      } catch (error) {
        if (!(error instanceof RangeError)) throw error
        syntax(tokens[0], '식이 너무 깊게 중첩되었습니다.')
      }
    }
  }
  return { rules, statements }
}

