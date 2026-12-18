import { FFSError, comparisons, logical } from './parser.mjs?v=0.2.7'
import { types } from './lexer.mjs?v=0.2.7'
import { numericTypes } from './numbers.mjs?v=0.2.7'

export const location = node => node.token ?? node

export function typeError(token, phase, message) {
  throw new FFSError('TypeError', message, token, phase)
}

export function checkName(bindings, name, phase) {
  if (!bindings.has(name.value)) {
    throw new FFSError('NameError', '선언되지 않은 변수 ' + name.value + '입니다. 이름을 확인하거나 먼저 값을 대입하거나 make로 선언하세요.', name, phase)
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

export function unwrap(node) {
  while (node.kind === 'group') node = node.expression
  return node
}

export function expressionStart(node) {
  node = unwrap(node)
  while (node.kind === 'binary') node = node.left
  return location(node)
}

export function checkCondition(node, possible, phase) {
  if (possible.includes('bool')) return
  node = unwrap(node)
  const hint = node.kind === 'integer' && ['0', '1'].includes(node.value)
    ? ' ' + (node.value === '1' ? 'true' : 'false') + ' 또는 bool(' + node.value + ')을 사용하세요.'
    : ''
  typeError(expressionStart(node), phase, '조건에는 bool이 필요합니다. 현재 형은 ' + possible.join(' 또는 ') + '입니다.' + hint)
}

export function checkRepeat(statement, possible, phase) {
  if (possible.includes('int') || (!statement.times && possible.includes('bool'))) return
  const message = statement.times ? 'times 앞에는 int가 필요합니다.' : 'repeat에는 int 또는 bool이 필요합니다.'
  typeError(expressionStart(statement.expression), phase, message)
}

function resolve(node, names) {
  if (!node) return
  switch (node.kind) {
    case 'identifier': checkName(names, node, 'compile'); break
    case 'binary': resolve(node.left, names); resolve(node.right, names); break
    case 'unary': resolve(node.operand, names); break
    case 'group': resolve(node.expression, names); break
    case 'call': resolve(node.argument, names); break
    case 'format': for (const part of node.parts) resolve(part, names)
  }
}

// Resolve every name in source order before checking any types. Each recursive
// block returns its writes, excluding names declared within that block.
function bind(statements, names = new Map()) {
  const writes = new Set()
  const locals = []
  for (const statement of statements) {
    const { kind, name, expression, args, arms, body } = statement
    // A first assignment binds a local only after resolving its right-hand side.
    if (kind === 'make' || (kind === 'set' && !names.has(name.value))) {
      statement.declares = true
      if (names.has(name.value)) {
        throw new FFSError('RedeclarationError', '이미 선언된 변수입니다.', name, 'compile')
      }
      resolve(expression, names)
      names.set(name.value, name)
      locals.push(name.value)
    } else if (name) {
      checkName(names, name, 'compile')
      writes.add(name.value)
      resolve(expression, names)
    } else if (args) {
      for (const arg of args) resolve(arg, names)
    } else if (arms) {
      for (const arm of arms) {
        resolve(arm.condition, names)
        for (const key of bind(arm.body, names)) writes.add(key)
      }
    } else if (body) {
      resolve(expression, names)
      statement.writes = bind(body, names)
      for (const key of statement.writes) writes.add(key)
    }
  }
  for (const key of locals) {
    names.delete(key)
    writes.delete(key)
  }
  return writes
}

// U = untyped, P:T = pending first assignment, plain type = initialized.
// Sets of states are immutable, so branches can share their incoming slots.
function slotTypes(states) {
  return states.every(state => types.includes(state)) ? states : types
}

export function validate(statements, policy) {
  bind(statements)
  let first
  function checked(check) {
    try {
      return check()
    } catch (error) {
      if (!(error instanceof FFSError) || error.name !== 'TypeError') throw error
      if (!first || error.line < first.line || (error.line === first.line && error.column < first.column)) first = error
      return types
    }
  }

  function integer(text) {
    const n = Number(text)
    return policy === 'promote' && (n < -2147483648 || n > 2147483647) ? ['float'] : ['int']
  }

  function infer(node, env, target) {
    const token = location(node)
    switch (node.kind) {
      case 'true':
      case 'false': return ['bool']
      case 'integer': return integer(node.value)
      case 'decimal': return ['float']
      case 'literal-string': return ['string']
      case 'format':
        for (const part of node.parts) {
          if (part.kind !== 'format-text') infer(part, env)
        }
        return ['string']
      case 'identifier': return slotTypes(env.get(node.value))
      case 'group': return infer(node.expression, env, target)
      case 'unary': {
        if (node.operand.kind === 'integer') return integer(token.kind + node.operand.value)
        const possible = infer(node.operand, env).filter(type => numericTypes.includes(type))
        if (!possible.length) return checked(() => typeError(token, 'compile', '단항 부호에는 숫자가 필요합니다.'))
        return token.kind === '-' && policy === 'promote' && possible.includes('int') ? numericTypes : possible
      }
      case 'binary': {
        const left = infer(node.left, env)
        const right = infer(node.right, env)
        const possible = new Set(left.flatMap(a => right.flatMap(b => operationTypes(token.kind, a, b, policy))))
        if (!possible.size) return checked(() => binaryTypeError(token, 'compile', left, right))
        return [...possible]
      }
      case 'call': {
        const argument = node.argument && infer(node.argument, env)
        if (token.kind === 'typeof') return ['string']
        if (token.kind === 'valueof') return argument
        if (token.kind !== 'ask') return [token.kind]
        if (argument && !argument.includes('string')) {
          return checked(() => typeError(token, 'compile', 'ask 안내에는 문자열이 필요합니다.'))
        }
        return target ? [target] : types
      }
    }
  }

  function assign({ kind, name, target, expression }, env) {
    const key = name.value
    if (kind === 'settype') return env.set(key, [target])
    if (!expression) return env.set(key, [target ? 'P:' + target : 'U'])
    const states = env.get(key) ?? ['U']
    const goals = new Set(states.map(state => target ?? (state.startsWith('P:') ? state.slice(2) : undefined)))
    const actual = infer(expression, env, goals.size === 1 ? [...goals][0] : undefined)
    const results = new Set()
    for (const goal of goals) {
      for (const source of actual) {
        if (!goal || accepts(goal, source)) results.add(goal ?? source)
      }
    }
    if (!results.size) {
      checked(() => typeError(expressionStart(expression), 'compile', [...goals].join(' 또는 ') + ' 형에 대입할 수 없는 식입니다.'))
    }
    env.set(key, results.size ? [...results] : types)
  }

  function block(statements, env) {
    for (const statement of statements) {
      const { kind, args, arms, expression, body } = statement
      if (kind === 'print') {
        for (const arg of args) infer(arg, env)
      } else if (kind === 'if') {
        const paths = []
        for (const { condition, body } of arms) {
          if (condition) checked(() => checkCondition(condition, infer(condition, env), 'compile'))
          paths.push(block(body, new Map(env)))
        }
        if (arms.at(-1).condition) paths.push(env)
        for (const key of env.keys()) env.set(key, [...new Set(paths.flatMap(path => path.get(key)))])
      } else if (kind === 'repeat') {
        for (const key of statement.writes) env.set(key, [...new Set([...env.get(key), ...types])])
        if (expression) checked(() => checkRepeat(statement, infer(expression, env), 'compile'))
        block(body, new Map(env))
      } else if (statement.name) {
        assign(statement, env)
      }
    }
    return env
  }

  block(statements, new Map())
  if (first) throw first
}
