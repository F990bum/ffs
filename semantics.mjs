import { FFSError, comparisons, logical } from './parser.mjs'
import { types } from './lexer.mjs'
import {
  calculate, checkedFloat, integerLiteral, numericTypes, signedNumber, value,
} from './numbers.mjs'

export const location = node => node.token ?? node

export function typeError(token, phase, message) {
  throw new FFSError('TypeError', message, token, phase)
}

export function checkName(bindings, name, phase) {
  if (!bindings.has(name.value)) {
    throw new FFSError('NameError', '선언되지 않은 변수 ' + name.value + '입니다. 이름을 확인하거나 먼저 make로 선언하세요.', name, phase)
  }
  return bindings.get(name.value)
}

export function accepts(target, actual, data) {
  if (target === actual) return true
  if (actual !== 'int') return false
  if (target === 'bool') return data === undefined || data === 0 || data === 1
  return target === 'float'
}

export function operationTypes(operator, left, right, policy) {
  if (logical.has(operator)) return left === 'bool' && right === 'bool' ? ['bool'] : []
  if (comparisons.has(operator)) {
    if (numericTypes.includes(left) && numericTypes.includes(right)) return ['bool']
    if (left !== right) return []
    if (left === 'bool' && operator !== '==' && operator !== '!=') return []
    return ['bool']
  }
  if (left === 'bool' || right === 'bool') return []
  if (left === 'string' || right === 'string') {
    if (operator === '+' && left === right) return ['string']
    if (operator === '*' && (left === 'int' || right === 'int')) return ['string']
    return []
  }
  if (operator === '/' || left === 'float' || right === 'float') return ['float']
  if (operator === '**' || (policy === 'promote' && operator !== '%')) return numericTypes
  return ['int']
}

export function binaryTypeError(token, phase, left, right) {
  if (logical.has(token.kind)) {
    typeError(token, phase, token.kind + ' 양쪽에는 bool이 필요합니다. 비교식을 사용해 보세요.')
  }
  const expression = left.join(' 또는 ') + ' ' + token.kind + ' ' + right.join(' 또는 ')
  const hint = token.kind === '+' && (left.includes('string') || right.includes('string'))
    ? ' 텍스트로 이어 붙이려면 string()으로 변환하세요.'
    : ''
  typeError(token, phase, expression + ' 조합은 계산할 수 없습니다.' + hint)
}

export function checkCondition(node, possible, phase) {
  if (possible.includes('bool')) return
  while (node.kind === 'group') node = node.expression
  const hint = node.kind === 'integer' && ['0', '1'].includes(node.value)
    ? ' ' + (node.value === '1' ? 'true' : 'false') + ' 또는 bool(' + node.value + ')을 사용하세요.'
    : ''
  typeError(location(node), phase, '조건에는 bool이 필요합니다. 현재 형은 ' + possible.join(' 또는 ') + '입니다.' + hint)
}

export function checkRepeat(statement, possible, phase) {
  if (possible.includes('int') || (!statement.times && possible.includes('bool'))) return
  const message = statement.times ? 'times 앞에는 int가 필요합니다.' : 'repeat에는 int 또는 bool이 필요합니다.'
  typeError(location(statement.expression), phase, message)
}

const abstract = (types, constant) => ({ types, constant })
const known = constant => abstract([constant.type], constant)

// Arithmetic faults are observable only if the expression actually runs.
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
    case 'true':
    case 'false':
      return known(value('bool', node.kind === 'true'))
    case 'integer':
      return inferNumber(() => integerLiteral(node.value, policy, token), numericTypes)
    case 'decimal':
      return inferNumber(() => checkedFloat(Number(node.value), token), ['float'])
    case 'literal-string':
      return abstract(['string'])
    case 'format':
      for (const part of node.parts) {
        if (part.kind !== 'format-text') infer(part, bindings, policy)
      }
      return abstract(['string'])
    case 'identifier':
      return checkName(bindings, node, 'compile').expression ?? abstract(types)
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
      if (!possible.size) binaryTypeError(token, 'compile', left.types, right.types)
      if (!possible.has('bool') && left.constant && right.constant) {
        return inferNumber(() => calculate(left.constant, right.constant, token, policy), [...possible])
      }
      return abstract([...possible])
    }
    case 'call': {
      const argument = node.argument && infer(node.argument, bindings, policy)
      if (token.kind === 'typeof') return abstract(['string'])
      if (token.kind === 'valueof') return argument
      if (token.kind === 'ask') {
        if (argument && !argument.types.includes('string')) {
          typeError(token, 'compile', 'ask 안내에는 문자열이 필요합니다.')
        }
        return abstract(askTarget ? [askTarget] : types)
      }
      return abstract([token.kind])
    }
  }
}

function validateAssignment(statement, bindings, policy) {
  const { kind, token, name, target, expression } = statement
  if (kind === 'make' && bindings.has(name.value)) {
    throw new FFSError('RedeclarationError', '이미 선언된 변수입니다.', name, 'compile')
  }
  const previous = kind === 'make' ? undefined : checkName(bindings, name, 'compile')
  if (kind === 'make' && !expression) {
    bindings.set(name.value, { pending: [target] })
    return
  }
  if (kind === 'setclass') {
    bindings.set(name.value, { expression: abstract([target]) })
    return
  }
  // A conditional first assignment may leave the declared type pending on only some paths.
  const goals = target ? [target] : previous?.pending ?? [undefined]
  const inferred = infer(expression, bindings, policy, goals.length === 1 ? goals[0] : undefined)
  const results = new Set()
  for (const goal of goals) {
    for (const actual of inferred.types) {
      if (!goal || accepts(goal, actual, inferred.constant?.data)) results.add(goal ?? actual)
    }
  }
  if (!results.size) typeError(token, 'compile', goals.join(' 또는 ') + ' 형에 대입할 수 없는 식입니다.')
  let constant
  if (inferred.constant && results.size === 1) {
    const [type] = results
    const data = inferred.constant.data
    constant = value(type, type === 'bool' ? Boolean(data) : data)
  }
  bindings.set(name.value, { expression: abstract([...results], constant) })
}

function mergedExpression(states) {
  const values = states.map(state => state.expression).filter(Boolean)
  if (!values.length) return undefined
  const first = values[0]
  if (values.every(item => item === first)) return first
  if (first.constant && values.every(item => item.constant?.type === first.constant.type &&
      item.constant.data === first.constant.data)) return first
  return abstract([...new Set(values.flatMap(item => item.types))])
}

// Project only the outer names back out of the blocks. Each branch sees the
// same incoming declarations, including first-assignment constraints.
function mergePaths(bindings, paths) {
  if (!paths.length) return
  for (const name of bindings.keys()) {
    const states = paths.map(path => path.get(name))
    if (states.every(state => state === states[0])) {
      bindings.set(name, states[0])
      continue
    }
    const pending = [...new Set(states.flatMap(state => state.pending ?? [undefined]))]
    bindings.set(name, { pending, expression: mergedExpression(states) })
  }
}

function validateBranch(arms, bindings, policy, loopExits) {
  const paths = []
  let mayContinue = true
  for (const { condition, body } of arms) {
    const guard = condition && infer(condition, bindings, policy)
    if (guard) checkCondition(condition, guard.types, 'compile')
    const reachable = mayContinue && guard?.constant?.data !== false
    const path = new Map(bindings)
    const fallsThrough = validate(body, policy, path, reachable ? loopExits : undefined)
    if (reachable && fallsThrough) paths.push(path)
    if (!guard || guard.constant?.data === true) mayContinue = false
  }
  if (mayContinue) paths.push(bindings)
  mergePaths(bindings, paths)
  return paths.length > 0
}

function sameState(before, after) {
  if (before === after) return true
  const sameSet = (a = [], b = []) => a.length === b.length && a.every(item => b.includes(item))
  return sameSet(before.pending ?? [undefined], after.pending ?? [undefined]) &&
    sameSet(before.expression?.types, after.expression?.types) &&
    before.expression?.constant?.data === after.expression?.constant?.data
}

function validateLoop(statement, bindings, policy) {
  const initial = statement.expression && infer(statement.expression, bindings, policy)
  if (initial) checkRepeat(statement, initial.types, 'compile')
  const count = initial?.constant?.data
  const entry = new Map(bindings)
  const exits = []
  if (initial && count === undefined) exits.push(bindings)

  // Join loop-carried types until another pass cannot add a type or remove
  // a constant. A break exits this loop, while continue feeds the next pass.
  while (true) {
    const body = new Map(entry)
    const carried = []
    const controls = { break: exits, continue: carried }
    if (validate(statement.body, policy, body, controls)) carried.push(body)
    if (count === 0 || count === false) return
    if (!carried.length) break
    if (count === 1) {
      exits.push(...carried)
      break
    }
    const previous = new Map(entry)
    mergePaths(entry, [previous, ...carried])
    if ([...entry].every(([name, state]) => sameState(previous.get(name), state))) {
      if (initial) exits.push(...carried)
      break
    }
  }
  mergePaths(bindings, exits)
}

export function validate(statements, policy, bindings = new Map(), loopExits) {
  let fallsThrough = true
  for (const statement of statements) {
    switch (statement.kind) {
      case 'print':
        for (const arg of statement.args) infer(arg, bindings, policy)
        break
      case 'if': {
        const continues = validateBranch(statement.arms, bindings, policy, fallsThrough ? loopExits : undefined)
        fallsThrough = fallsThrough && continues
        break
      }
      case 'repeat':
        validateLoop(statement, bindings, policy)
        break
      case 'break':
      case 'continue':
        if (fallsThrough) loopExits?.[statement.kind].push(new Map(bindings))
        fallsThrough = false
        break
      default:
        validateAssignment(statement, bindings, policy)
    }
  }
  return fallsThrough
}
