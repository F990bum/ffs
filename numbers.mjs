import { FFSError } from './parser.mjs'

const minimum = -2147483648
const maximum = 2147483647
const integerText = /^[+-]?[0-9]+(?![\s\S])/
const decimalText = /^[+-]?[0-9]+(?:\.[0-9]+)?(?![\s\S])/
export const numericTypes = ['int', 'float']
export const value = (type, data) => ({ type, data })

export function checkedFloat(data, token) {
  if (Number.isNaN(data)) throw new FFSError('DomainError', '실수로 계산할 수 없습니다.', token)
  if (!Number.isFinite(data)) throw new FFSError('OverflowError', '실수 범위를 초과했습니다.', token)
  return value('float', data)
}

function fitInteger(data, policy, token, wrapped) {
  if (data >= minimum && data <= maximum) return value('int', Number(data) || 0)
  if (policy === 'wrap') return value('int', Number(BigInt.asIntN(32, wrapped ?? BigInt(data))))
  if (policy === 'error') {
    throw new FFSError('IntegerOverflowError', '32비트 정수 범위를 초과했습니다.', token)
  }
  return checkedFloat(Number(data), token)
}

export function integerLiteral(text, policy, token) {
  const data = Number(text)
  if (policy !== 'wrap' || (data >= minimum && data <= maximum)) return fitInteger(data, policy, token)
  // 10 ** 32 is a multiple of 2 ** 32, so earlier digits do not change the result.
  const tail = text.slice(-32)
  const wrapped = text.startsWith('-') && !tail.startsWith('-') ? -BigInt(tail) : BigInt(tail)
  return fitInteger(data, policy, token, wrapped)
}

function floorQuotient(a, b) {
  const quotient = a / b
  const oppositeSigns = (a < 0n) !== (b < 0n)
  return oppositeSigns && a % b !== 0n ? quotient - 1n : quotient
}

function integerPower(base, exponent, policy, token) {
  if (exponent < 0) return checkedFloat(base ** exponent, token)
  if (Math.abs(base) <= 1 || exponent === 0) return value('int', base ** exponent)
  if (policy === 'wrap') {
    let factor = BigInt(base)
    let product = 1n
    for (let remaining = exponent; remaining > 0; remaining = Math.floor(remaining / 2)) {
      if (remaining % 2) product = BigInt.asIntN(32, product * factor)
      factor = BigInt.asIntN(32, factor * factor)
    }
    return value('int', Number(product))
  }
  // Beyond this exponent any integer base with magnitude at least 2 exceeds int32.
  // Powers through 1023 stay small enough as BigInts to round the final result once.
  if (exponent > 1023) return fitInteger(base ** exponent, policy, token)
  return fitInteger(BigInt(base) ** BigInt(exponent), policy, token)
}

export function calculate(left, right, token, policy) {
  const operator = token.kind
  const a = left.data
  const b = right.data
  if ((['/', '//', '%'].includes(operator) && b === 0) || (operator === '**' && a === 0 && b < 0)) {
    throw new FFSError('ZeroDivisionError', '0으로 나눌 수 없습니다.', token)
  }
  if (left.type === 'int' && right.type === 'int' && operator !== '/') {
    if (operator === '**') return integerPower(a, b, policy, token)
    const x = BigInt(a)
    const y = BigInt(b)
    let result
    switch (operator) {
      case '+': result = x + y; break
      case '-': result = x - y; break
      case '*': result = x * y; break
      case '//': result = floorQuotient(x, y); break
      case '%': result = x - floorQuotient(x, y) * y; break
    }
    return fitInteger(result, policy, token)
  }

  let result
  switch (operator) {
    case '+': result = a + b; break
    case '-': result = a - b; break
    case '*': result = a * b; break
    case '/': result = a / b; break
    case '//': result = Math.floor(a / b); break
    case '%':
      result = a % b
      if (result !== 0 && (result < 0) !== (b < 0)) result += b
      break
    case '**': result = a ** b; break
  }
  return checkedFloat(result, token)
}

export function signedNumber(input, token, policy) {
  if (token.kind === '+') return input
  if (input.type === 'float') return value('float', -input.data)
  return fitInteger(-input.data, policy, token)
}

export function formatValue(input) {
  if (input.type !== 'float') return String(input.data)
  if (Object.is(input.data, -0)) return '-0.0'
  const text = String(input.data)
  if (!text.includes('e')) return text.includes('.') ? text : text + '.0'
  const [coefficient, exponent] = text.replace(/^-/, '').split('e')
  const [whole, fraction = ''] = coefficient.split('.')
  const digits = whole + fraction
  const point = whole.length + Number(exponent)
  const sign = input.data < 0 ? '-' : ''
  if (point <= 0) return sign + '0.' + '0'.repeat(-point) + digits
  if (point >= digits.length) return sign + digits.padEnd(point, '0') + '.0'
  return sign + digits.slice(0, point) + '.' + digits.slice(point)
}

export function convertNumber(input, target, token, errorName = 'ConversionError') {
  const fail = () => {
    throw new FFSError(errorName, target + ' 형으로 읽을 수 없는 값입니다.', token)
  }
  if (input.type === 'string' &&
      !(target === 'int' ? integerText : decimalText).test(input.data)) fail()
  const data = Number(input.data)
  if (target === 'float') {
    if (!Number.isFinite(data)) fail()
    return value('float', data)
  }
  const truncated = Math.trunc(data)
  if (truncated < minimum || truncated > maximum || !Number.isFinite(truncated)) {
    if (errorName === 'InputError') fail()
    throw new FFSError('IntegerOverflowError', '명시적 int 변환 결과가 32비트 범위를 벗어났습니다.', token)
  }
  return value('int', truncated || 0)
}

export function inputNumber(text, target, token, policy) {
  if (target === 'string') return null
  if (target) return convertNumber(value('string', text), target, token, 'InputError')
  if (integerText.test(text)) return integerLiteral(text, policy, token)
  if (decimalText.test(text)) return checkedFloat(Number(text), token)
  return null
}

