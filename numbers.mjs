import { FFSError } from './parser.mjs?v=0.2.7'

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

// Decompose a finite binary64 into an integer times a power of two.
const bits = new DataView(new ArrayBuffer(8))
function dyadic(x) {
  bits.setFloat64(0, x)
  const raw = bits.getBigUint64(0)
  const exponent = Number((raw >> 52n) & 2047n)
  const fraction = raw & ((1n << 52n) - 1n)
  const m = exponent ? (1n << 52n) + fraction : fraction
  return { m: x < 0 ? -m : m, e: Math.max(1, exponent) - 1075 }
}

// Discard excess bits once, with ties to even, including for subnormals.
function roundDyadic(m, e) {
  if (m === 0n) return 0
  if (m < 0n) return -roundDyadic(-m, e)
  const drop = Math.max(m.toString(2).length - 53, -1074 - e)
  if (drop <= 0) return Number(m) * 2 ** e
  const high = m >> BigInt(drop)
  const low = m - (high << BigInt(drop))
  const half = 1n << BigInt(drop - 1)
  const up = low > half || (low === half && high % 2n === 1n)
  return Number(high + BigInt(up)) * 2 ** (e + drop)
}

function realDivision(a, b, remainder) {
  const x = dyadic(a)
  const y = dyadic(b)
  const e = Math.min(x.e, y.e)
  const left = x.m << BigInt(x.e - e)
  const right = y.m << BigInt(y.e - e)
  const q = floorQuotient(left, right)
  if (!remainder) return q === 0n && Object.is(a / b, -0) ? -0 : Number(q)
  const r = left - q * right
  return r === 0n && b < 0 ? -0 : roundDyadic(r, e)
}

function floorRoot(x) {
  if (x < 2n) return x
  let root = 1n << BigInt(Math.ceil(x.toString(2).length / 2))
  while (true) {
    const next = (root + x / root) >> 1n
    if (next >= root) return root
    root = next
  }
}

// Every binary64 exponent is p / 2^k. Bound the k square roots and the
// integer power from both sides until they round to the same binary64.
function powerBound(base, exponent, precision, upper) {
  const scale = 1n << BigInt(precision)
  const divide = (x, y) => upper ? (x + y - 1n) / y : x / y
  const { m, e } = dyadic(base)
  let factor = m << BigInt(precision + e)
  if (exponent < 0) factor = divide(scale * scale, factor)
  let p = Math.abs(exponent)
  while (!Number.isInteger(p)) {
    const x = factor * scale
    factor = floorRoot(x)
    if (upper && factor * factor !== x) factor++
    p *= 2
  }
  let result = scale
  const overflow = scale << 1024n
  while (p > 0) {
    if (factor >= overflow) return Infinity
    if (p % 2) result = divide(result * factor, scale)
    p = Math.floor(p / 2)
    if (p) factor = divide(factor * factor, scale)
  }
  return roundDyadic(result, -precision)
}

function realPower(base, exponent) {
  if (exponent === 0 || base === 1) return 1
  if (base < 0 && !Number.isInteger(exponent)) return NaN
  if (exponent === 1) return base
  if (exponent === 2) return base * base
  if (exponent === -1) return 1 / base
  const negative = (base < 0 || Object.is(base, -0)) && Math.abs(exponent % 2) === 1
  const x = Math.abs(base)
  if (x === 0) return negative ? -0 : 0
  if (x === 1) return negative ? -1 : 1
  if (Math.abs(exponent) < 2 ** -65) return 1
  for (let precision = 1152; ; precision *= 2) {
    const low = powerBound(x, exponent, precision, false)
    const high = powerBound(x, exponent, precision, true)
    if (low === high) return negative ? -low : low
  }
}

function integerPower(base, exponent, policy, token) {
  if (exponent < 0) return checkedFloat(realPower(base, exponent), token)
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
    case '//': result = realDivision(a, b, false); break
    case '%': result = realDivision(a, b, true); break
    case '**': result = realPower(a, b); break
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
  const data = input.data
  const text = String(data)
  if (Math.abs(data) >= 1e16 || (data !== 0 && Math.abs(data) < 1e-4)) {
    const [digits, exponent] = data.toExponential().split('e')
    return (digits.includes('.') ? digits : digits + '.0') + 'e' + exponent
  }
  return text.includes('.') ? text : text + '.0'
}

export function convertNumber(input, target, token, errorName = 'ConversionError') {
  const fail = () => {
    throw new FFSError(errorName, target + ' 형으로 읽을 수 없는 값입니다.', token)
  }
  if (input.type === 'string' &&
      !(target === 'int' ? integerText : decimalText).test(input.data)) fail()
  const data = Number(input.data)
  if (target === 'float') {
    if (!Number.isFinite(data) && errorName === 'InputError') fail()
    return checkedFloat(data, token)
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
