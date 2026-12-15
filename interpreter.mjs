import { FFSError, parse } from './parser.mjs'
import {
  calculate, checkedFloat, convertNumber, formatValue, inputNumber,
  integerLiteral, numericTypes, signedNumber, value,
} from './numbers.mjs'

export { FFSError }
const allTypes = [...numericTypes, 'string']
const defaultMemory = 64 * 1048576
const isAsk = node => node?.kind === 'call' && node.token.kind === 'ask'
const location = node => node.token ?? node

function typeError(token, phase, message) {
  throw new FFSError('TypeError', message, token, phase)
}

function checkName(bindings, name, phase) {
  if (!bindings.has(name.value)) {
    throw new FFSError('NameError', '선언되지 않은 변수 ' + name.value + '입니다.', name, phase)
  }
  return bindings.get(name.value)
}

function accepts(target, actual) {
  return target === actual || (target === 'float' && actual === 'int')
}

function operationTypes(operator, left, right, policy) {
  if (left === 'string' || right === 'string') {
    if (operator === '+' && left === right) return ['string']
    if (operator === '*' && (left === 'int' || right === 'int')) return ['string']
    return []
  }
  if (operator === '/' || left === 'float' || right === 'float') return ['float']
  if (operator === '**' || (policy === 'promote' && operator !== '%')) return numericTypes
  return ['int']
}

function binaryTypeError(token, phase) {
  typeError(token, phase, token.kind + ' 연산에 사용할 수 없는 자료형 조합입니다.')
}

const abstract = (types, constant) => ({ types, constant })
const known = constant => abstract([constant.type], constant)

function inferNumber(compute, possible) {
  try {
    return known(compute())
  } catch (error) {
    if (error instanceof FFSError && error.phase === 'runtime') return abstract(possible)
    throw error
  }
}

function infer(node, bindings, policy, askTarget) {
  const token = location(node)
  switch (node.kind) {
    case 'integer':
      return inferNumber(() => integerLiteral(node.value, policy, token), numericTypes)
    case 'decimal':
      return inferNumber(() => checkedFloat(Number(node.value), token), ['float'])
    case 'literal-string':
      return abstract(['string'])
    case 'identifier':
      return checkName(bindings, node, 'compile').expression ?? abstract(allTypes)
    case 'group':
      return infer(node.expression, bindings, policy)
    case 'unary': {
      if (node.operand.kind === 'integer') {
        return inferNumber(() => integerLiteral(token.kind + node.operand.value, policy, token), numericTypes)
      }
      const operand = infer(node.operand, bindings, policy)
      const possible = operand.types.filter(type => numericTypes.includes(type))
      if (!possible.length) typeError(token, 'compile', '단항 부호에는 숫자가 필요합니다.')
      if (operand.constant) return inferNumber(() => signedNumber(operand.constant, token, policy), possible)
      if (token.kind === '-' && policy === 'promote' && possible.includes('int')) return abstract(numericTypes)
      return abstract(possible)
    }
    case 'binary': {
      const left = infer(node.left, bindings, policy)
      const right = infer(node.right, bindings, policy)
      const possible = new Set(left.types.flatMap(a =>
        right.types.flatMap(b => operationTypes(token.kind, a, b, policy))))
      if (!possible.size) binaryTypeError(token, 'compile')
      if (left.constant && right.constant) {
        return inferNumber(() => calculate(left.constant, right.constant, token, policy), [...possible])
      }
      return abstract([...possible])
    }
    case 'call': {
      if (token.kind === 'typeof') {
        if (node.argument.kind === 'identifier') checkName(bindings, node.argument, 'compile')
        else infer(node.argument, bindings, policy)
        return abstract(['string'])
      }
      const argument = node.argument && infer(node.argument, bindings, policy)
      if (token.kind === 'valueof') return argument
      if (token.kind === 'ask') {
        if (argument && !argument.types.includes('string')) {
          typeError(token, 'compile', 'ask 안내에는 문자열이 필요합니다.')
        }
        return abstract(askTarget ? [askTarget] : allTypes)
      }
      return abstract([token.kind])
    }
  }
}

function validate(statements, policy) {
  const bindings = new Map()
  for (const statement of statements) {
    const { kind, token, name, target, expression, args } = statement
    if (kind === 'print') {
      for (const arg of args) infer(arg, bindings, policy)
      continue
    }
    if (kind === 'make' && bindings.has(name.value)) {
      throw new FFSError('RedeclarationError', '이미 선언된 변수입니다.', name, 'compile')
    }
    const previous = kind === 'make' ? undefined : checkName(bindings, name, 'compile')
    if (!expression && kind === 'make') {
      bindings.set(name.value, { pending: target })
      continue
    }
    if (kind === 'setclass') {
      bindings.set(name.value, { expression: abstract([target]) })
      continue
    }
    const goal = target ?? previous?.pending
    const inferred = infer(expression, bindings, policy, goal)
    if (goal && !inferred.types.some(type => accepts(goal, type))) {
      typeError(token, 'compile', goal + ' 형에 대입할 수 없는 식입니다.')
    }
    const result = goal
      ? abstract([goal], inferred.constant && value(goal, inferred.constant.data))
      : inferred
    bindings.set(name.value, { expression: result })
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
    this.policy = program.rules.overflow
    this.memory = new StringMemory(Math.min(program.rules.memorylimit, io.memoryLimit ?? defaultMemory))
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
    return convertNumber(input, target, token)
  }

  async evaluate(node, askTarget) {
    const token = location(node)
    switch (node.kind) {
      case 'integer': return integerLiteral(node.value, this.policy, token)
      case 'decimal': return checkedFloat(Number(node.value), token)
      case 'literal-string': return this.memory.fromText(node.value, token)
      case 'identifier': return this.readVariable(node)
      case 'group': return this.evaluate(node.expression)
      case 'unary': {
        if (node.operand.kind === 'integer') {
          return integerLiteral(token.kind + node.operand.value, this.policy, token)
        }
        const operand = await this.evaluate(node.operand)
        try {
          if (operand.type === 'string') typeError(token, 'runtime', '단항 부호에는 숫자가 필요합니다.')
          return signedNumber(operand, token, this.policy)
        } finally {
          this.memory.release(operand)
        }
      }
      case 'binary': {
        const left = await this.evaluate(node.left)
        let right
        try {
          right = await this.evaluate(node.right)
          const possible = operationTypes(token.kind, left.type, right.type, this.policy)
          if (!possible.length) binaryTypeError(token, 'runtime')
          return possible.includes('string')
            ? this.memory.operate(left, right, token)
            : calculate(left, right, token, this.policy)
        } finally {
          this.memory.release(left)
          this.memory.release(right)
        }
      }
      case 'call': return this.call(node, askTarget)
    }
  }

  async call({ token, argument }, askTarget) {
    if (token.kind === 'valueof') return this.readVariable(argument)
    if (token.kind === 'typeof' && argument.kind === 'identifier') {
      const { item, pending } = checkName(this.bindings, argument, 'runtime')
      return this.memory.fromText(item?.type ?? pending ?? 'undefined', token)
    }
    const input = argument && await this.evaluate(argument)
    try {
      switch (token.kind) {
        case 'typeof': return this.memory.fromText(input.type, token)
        case 'ask': {
          if (input && input.type !== 'string') typeError(token, 'runtime', 'ask 안내에는 문자열이 필요합니다.')
          const checkInput = size => this.memory.check(size, token)
          const line = await this.io.read?.(input?.data ?? '', this.memory.remaining, checkInput)
          if (line == null) throw new FFSError('InputError', '입력 스트림이 끝났습니다.', token)
          const raw = line.replace(/\r?\n$/, '')
          checkInput(utf8Size(raw, this.memory.remaining))
          return inputNumber(raw, askTarget, token, this.policy) ?? this.memory.fromText(raw, token)
        }
        default: return this.convert(input, token.kind, token)
      }
    } finally {
      this.memory.release(input)
    }
  }

  async execute(statement) {
    const { kind, token, args, name, expression, target } = statement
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

    if (kind === 'setclass') {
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
    const evaluated = await this.evaluate(expression, isAsk(expression) ? goal : undefined)
    let item = evaluated
    if (goal && !accepts(goal, evaluated.type)) {
      this.memory.release(evaluated)
      typeError(token, 'runtime', goal + ' 형에 ' + evaluated.type + ' 값을 대입할 수 없습니다.')
    }
    if (goal === 'float' && evaluated.type === 'int') item = value('float', evaluated.data)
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
  for (const statement of program.statements) {
    await runtime.execute(statement)
  }
}

