import { FFSError, comparisons, logical, parse } from './parser.mjs?v=0.2.5'
import {
  calculate, checkedFloat, convertNumber, formatValue, inputNumber,
  integerLiteral, numericTypes, signedNumber, value,
} from './numbers.mjs?v=0.2.5'
import {
  accepts, binaryTypeError, checkCondition, checkName, checkRepeat,
  expressionStart, location, operationTypes, typeError, unwrap, validate,
} from './semantics.mjs?v=0.2.5'

export { FFSError }
const defaultMemory = 64 * 1048576

function booleanValue(input, token, errorName = 'ConversionError') {
  if (input.type === 'bool') return input
  if (input.type === 'int' && accepts('bool', 'int', input.data)) return value('bool', input.data === 1)
  if (input.type === 'string') {
    if (input.data === 'true' || input.data === '1') return value('bool', true)
    if (input.data === 'false' || input.data === '0') return value('bool', false)
  }
  throw new FFSError(errorName, 'bool에는 true, false, 정수 1 또는 0이 필요합니다.', token)
}

function compareStrings(a, b) {
  let index = 0
  while (index < a.length && index < b.length) {
    const left = a.codePointAt(index)
    const right = b.codePointAt(index)
    if (left !== right) return left - right
    index += left > 0xffff ? 2 : 1
  }
  return a.length - b.length
}

function compare(left, right, operator) {
  if (operator === '==') return left.data === right.data
  if (operator === '!=') return left.data !== right.data
  const order = left.type === 'string'
    ? compareStrings(left.data, right.data)
    : left.data - right.data
  switch (operator) {
    case '<': return order < 0
    case '<=': return order <= 0
    case '>': return order > 0
    case '>=': return order >= 0
  }
}

export function utf8Size(text, limit = Infinity) {
  if (text.length > limit) return text.length
  let bytes = 0
  for (const char of text) {
    const code = char.codePointAt(0)
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4
    if (bytes > limit) break
  }
  return bytes
}

class StringMemory {
  constructor(limit) {
    this.limit = limit
    this.used = 0
  }

  get remaining() {
    return this.limit - this.used
  }

  check(size, token) {
    if (size > this.remaining) {
      throw new FFSError('MemoryLimitError', '문자열 메모리 한도를 초과했습니다.', token)
    }
  }

  create(size, token, build) {
    this.check(size, token)
    let data
    try {
      data = build()
    } catch (error) {
      if (!(error instanceof RangeError)) throw error
      throw new FFSError('AllocationError', '문자열을 할당할 수 없습니다.', token)
    }
    const result = { type: 'string', data, size, references: 1 }
    this.used += size
    return result
  }

  fromText(data, token) {
    return this.create(utf8Size(data, this.remaining), token, () => data)
  }

  retain(item) {
    if (item?.type === 'string') item.references++
    return item
  }

  release(item) {
    if (item?.type === 'string' && --item.references === 0) this.used -= item.size
  }

  operate(left, right, token) {
    if (token.kind === '+') {
      // Adjacent UTF-16 surrogates become one code point at the concatenation boundary.
      const end = left.data.charCodeAt(left.data.length - 1)
      const start = right.data.charCodeAt(0)
      const joinedPair = end >= 0xd800 && end <= 0xdbff && start >= 0xdc00 && start <= 0xdfff
      const size = left.size + right.size - (joinedPair ? 2 : 0)
      return this.create(size, token, () => left.data + right.data)
    }
    const text = left.type === 'string' ? left : right
    const count = Math.max(0, left.type === 'int' ? left.data : right.data)
    if (text.size && count > Math.floor(this.remaining / text.size)) this.check(Infinity, token)
    const size = text.size * count
    return this.create(size, token, () => size ? text.data.repeat(count) : '')
  }
}

class Runtime {
  constructor(program, io) {
    this.bindings = new Map()
    this.io = io
    this.scopes = []
    this.nextReport = 0
    this.reportedFailure = false
    this.nextYield = performance.now() + 16
    this.policy = program.rules.overflow
    this.memory = new StringMemory(Math.min(program.rules.memorylimit, io.memoryLimit ?? defaultMemory))
  }

  variables() {
    return this.scopes.flatMap((locals, depth) => locals.map(({ value: name, line }) => {
      const { item, pending } = this.bindings.get(name)
      return { name, line, depth, type: item?.type ?? pending ?? 'undefined', data: item?.data }
    }))
  }

  // Observers only see completed assignments. Never wait for a debugger or retain history.
  report(reason) {
    if (this.io.onVariables) this.io.onVariables(this.variables(), reason)
  }

  readVariable(name) {
    const binding = checkName(this.bindings, name, 'runtime')
    if (!binding.item) throw new FFSError('UndefinedValueError', '변수에 저장된 값이 없습니다.', name)
    return this.memory.retain(binding.item)
  }

  convert(input, target, token) {
    if (target === 'string') {
      if (input.type === 'string') return this.memory.retain(input)
      return this.memory.fromText(formatValue(input), token)
    }
    if (target === 'bool') return booleanValue(input, token)
    return convertNumber(input, target, token)
  }

  async evaluate(node, askTarget) {
    const token = location(node)
    switch (node.kind) {
      case 'true':
      case 'false': return value('bool', node.kind === 'true')
      case 'integer': return integerLiteral(node.value, this.policy, token)
      case 'decimal': return checkedFloat(Number(node.value), token)
      case 'literal-string': return this.memory.fromText(node.value, token)
      case 'format': return this.format(node)
      case 'identifier': return this.readVariable(node)
      case 'group': return this.evaluate(node.expression, askTarget)
      case 'unary': {
        if (node.operand.kind === 'integer') {
          return integerLiteral(token.kind + node.operand.value, this.policy, token)
        }
        const operand = await this.evaluate(node.operand)
        try {
          if (!numericTypes.includes(operand.type)) typeError(token, 'runtime', '단항 부호에는 숫자가 필요합니다.')
          return signedNumber(operand, token, this.policy)
        } finally {
          this.memory.release(operand)
        }
      }
      case 'binary': return this.binary(node)
      case 'call': return this.call(node, askTarget)
    }
  }

  async binary({ left, right, token }) {
    const a = await this.evaluate(left)
    let b
    try {
      const operator = token.kind
      if (logical.has(operator)) {
        if (a.type !== 'bool') binaryTypeError(token, 'runtime')
        const conjunction = operator === '&&' || operator === 'and'
        if (a.data !== conjunction) return a
        b = await this.evaluate(right)
        if (b.type !== 'bool') binaryTypeError(token, 'runtime')
        return b
      }
      b = await this.evaluate(right)
      const possible = operationTypes(operator, a.type, b.type, this.policy)
      if (!possible.length) binaryTypeError(token, 'runtime', [a.type], [b.type])
      if (comparisons.has(operator)) return value('bool', compare(a, b, operator))
      if (possible.includes('string')) return this.memory.operate(a, b, token)
      return calculate(a, b, token, this.policy)
    } finally {
      this.memory.release(a)
      this.memory.release(b)
    }
  }

  async format({ parts, token }) {
    // Reserve each segment as it is produced. Later insertions see the bytes
    // already committed to this result, without allocating intermediate joins.
    const chunks = []
    let size = 0
    try {
      for (const part of parts) {
        const item = part.kind === 'format-text' ? undefined : await this.evaluate(part)
        const text = item ? formatValue(item) : part.value
        const bytes = item?.size ?? utf8Size(text, this.memory.remaining)
        try {
          this.memory.check(bytes, location(part))
          this.memory.used += bytes
        } finally {
          this.memory.release(item)
        }
        size += bytes
        chunks.push(text)
      }
    } finally {
      this.memory.used -= size
    }
    return this.memory.create(size, token, () => chunks.join(''))
  }

  async call({ token, argument }, askTarget) {
    if (token.kind === 'valueof') return this.readVariable(argument)
    if (token.kind === 'typeof' && unwrap(argument).kind === 'identifier') {
      const { item, pending } = checkName(this.bindings, unwrap(argument), 'runtime')
      return this.memory.fromText(item?.type ?? pending ?? 'undefined', token)
    }
    let input = argument && await this.evaluate(argument)
    try {
      switch (token.kind) {
        case 'typeof': return this.memory.fromText(input.type, token)
        case 'ask': {
          if (input && input.type !== 'string') typeError(token, 'runtime', 'ask 안내에는 문자열이 필요합니다.')
          const prompt = input?.data ?? ''
          if (prompt) await this.io.write?.(prompt)
          this.memory.release(input)
          input = undefined
          const checkInput = size => this.memory.check(size, token)
          this.report('input')
          const line = await this.io.read?.(prompt, this.memory.remaining, checkInput)
          this.io.signal?.throwIfAborted()
          if (line == null) throw new FFSError('InputError', '입력 스트림이 끝났습니다.', token)
          const raw = line.replace(/\r?\n$/, '')
          checkInput(utf8Size(raw, this.memory.remaining))
          if (askTarget === 'bool') return booleanValue(value('string', raw), token, 'InputError')
          if (!askTarget && (raw === 'true' || raw === 'false')) return value('bool', raw === 'true')
          return inputNumber(raw, askTarget, token, this.policy) ?? this.memory.fromText(raw, token)
        }
        default: return this.convert(input, token.kind, token)
      }
    } finally {
      this.memory.release(input)
    }
  }

  async guard(condition) {
    const result = await this.evaluate(condition)
    this.memory.release(result)
    checkCondition(condition, [result.type], 'runtime')
    return result.data
  }

  async repeat(statement) {
    const { expression, body } = statement
    let remaining = Infinity
    let conditional = false
    if (expression) {
      const first = await this.evaluate(expression)
      this.memory.release(first)
      checkRepeat(statement, [first.type], 'runtime')
      conditional = first.type === 'bool'
      if (conditional && !first.data) return
      if (!conditional) {
        if (first.data < 0) throw new FFSError('DomainError', '반복 횟수는 음수일 수 없습니다.', expressionStart(expression))
        remaining = first.data
      }
    }
    while (remaining > 0) {
      // Let timers and the playground's stop button run even in an empty loop.
      if (performance.now() >= this.nextYield) {
        const now = performance.now()
        if (this.io.onVariables && now >= this.nextReport) {
          this.report('running')
          this.nextReport = now + 80
        }
        await new Promise(resolve => setTimeout(resolve, 0))
        this.nextYield = performance.now() + 16
      }
      this.io.signal?.throwIfAborted()
      const control = await this.block(body)
      if (control === 'break') break
      remaining--
      if (conditional && !await this.guard(expression)) break
    }
  }

  async block(statements, topLevel = false) {
    const locals = []
    this.scopes.push(locals)
    try {
      for (const statement of statements) {
        this.io.signal?.throwIfAborted()
        const control = await this.execute(statement)
        if (statement.kind === 'make') locals.push(statement.name)
        if (control) return control
      }
      this.io.signal?.throwIfAborted()
      if (topLevel && this.io.onFinish) this.io.onFinish(this.variables())
    } catch (error) {
      // Capture the innermost scope once, before finally removes its locals.
      if (!this.reportedFailure) {
        this.reportedFailure = true
        this.report(this.io.signal?.aborted ? 'stopped' : 'error')
      }
      throw error
    } finally {
      this.scopes.pop()
      for (const { value: name } of locals) {
        this.memory.release(this.bindings.get(name).item)
        this.bindings.delete(name)
      }
    }
  }

  async execute(statement) {
    const { kind, token, args, name, expression, target } = statement
    if (kind === 'break' || kind === 'continue') return kind
    if (kind === 'repeat') return this.repeat(statement)
    if (kind === 'if') {
      for (const arm of statement.arms) {
        if (!arm.condition || await this.guard(arm.condition)) return this.block(arm.body)
      }
      return
    }
    if (kind === 'print') {
      const items = []
      try {
        for (const arg of args) items.push(await this.evaluate(arg))
        const line = items.map(formatValue).join(' ') + '\n'
        await this.io.write?.(line)
      } finally {
        for (const item of items) this.memory.release(item)
      }
      return
    }

    const previous = this.bindings.get(name.value)
    if (kind === 'make' && !expression) {
      this.bindings.set(name.value, { pending: target })
      return
    }

    if (kind === 'settype') {
      const old = this.readVariable(name)
      try {
        const item = this.convert(old, target, token)
        this.bindings.set(name.value, { item })
        this.memory.release(previous.item)
      } finally {
        this.memory.release(old)
      }
      return
    }

    const goal = target ?? previous?.pending
    const evaluated = await this.evaluate(expression, goal)
    let item = evaluated
    if (goal && !accepts(goal, evaluated.type, evaluated.data)) {
      this.memory.release(evaluated)
      typeError(expressionStart(expression), 'runtime', goal + ' 형에 ' + evaluated.type + ' 값을 대입할 수 없습니다.')
    }
    if (goal === 'float' && evaluated.type === 'int') item = value('float', evaluated.data)
    if (goal === 'bool' && evaluated.type === 'int') item = value('bool', evaluated.data === 1)
    this.bindings.set(name.value, { item })
    this.memory.release(previous?.item)
  }
}

export function compile(source) {
  const program = parse(source)
  validate(program.statements, program.rules.overflow)
  return program
}

export async function run(source, io = {}) {
  const program = compile(source)
  const runtime = new Runtime(program, io)
  await runtime.block(program.statements, true)
}
