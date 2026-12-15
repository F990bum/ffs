import assert from 'node:assert/strict'
import { test } from 'node:test'
import { run } from './interpreter.mjs'

function outputOf(source, inputs = [], options = {}) {
  let output = ''
  const queue = [...inputs]
  return run(source, {
    ...options,
    write: line => { output += line },
    read: () => queue.shift(),
  }).then(() => output)
}

const conformance = [
  ['make a\nprint(typeof(a))', 'undefined\n'],
  ['make a\nprint(a)', { name: 'UndefinedValueError' }],
  ['make a set 10\nset a type float to a\nprint(a)', '10.0\n'],
  ['make a\nset a 3 type float\nprint(a)', '3.0\n'],
  ['make a set "10" type int', { name: 'TypeError', phase: 'compile' }],
  ['make a\nset a', { name: 'SyntaxError', phase: 'compile' }],
  ['make a set "12"\nsetclass(a, int)\nprint(a + 1)', '13\n'],
  ['make a set 10\nset a to "x"\nprint(valueof(a))', 'x\n'],
  ['print(-7 // 3, -7 % 3)', '-3 2\n'],
  ['print(2 ** 3 ** 2)', '512\n'],
  ['print("a" * 3, 2 * "b")', 'aaa bb\n'],
  ['print("a" + 3)', { name: 'TypeError', phase: 'compile' }],
  ['make a set ask()\nprint(a + 10)', '15\n', ['5']],
  ['print(typeof(-2147483648), typeof(2147483648))', 'int float\n'],
  ['rule overflow error\nprint(2147483647 + 1)', { name: 'IntegerOverflowError' }],
  ['rule memorylimit 10 B\nprint("감" * 4)', { name: 'MemoryLimitError' }],
  ['print("#", 10 // 2) # 끝', '# 5\n'],
  ['print()\nprint("끝")', '\n끝\n'],
  ['make a type int\nset a to "1"', { name: 'TypeError', phase: 'compile' }],
  ['make a type int set 5\nset a "1"\nprint(typeof(a))', 'string\n'],
]

for (const [index, [source, expected, inputs]] of conformance.entries()) {
  test('명세 10절 · ' + String(index + 1).padStart(2, '0'), async () => {
    const result = outputOf(source, inputs)
    if (typeof expected === 'string') assert.equal(await result, expected)
    else await assert.rejects(result, expected)
  })
}

test('13번의 문자열 입력은 실행 단계에서 실패한다', async () => {
  await assert.rejects(outputOf('make a set ask()\nprint(a + 10)', ['abc']), {
    name: 'TypeError', phase: 'runtime',
  })
})

test('구문과 정적 자료형을 입력이나 출력 전에 검사한다', async () => {
  for (const line of ['print("a" + 3)', 'print(missing)', 'set not_declared']) {
    await assert.rejects(run('print("first")\nmake a set ask()\n' + line, {
      read: () => assert.fail('read'), write: () => assert.fail('write'),
    }), { phase: 'compile', line: 3 })
  }
  await assert.rejects(run('print(1 / 0, "a" + 3)'), { name: 'TypeError', phase: 'compile' })
})

test('입력의 형 지정, 공백, 앞자리 0, EOF, 중첩 호출', async () => {
  const script = 'make code type string set ask()\nmake x set ask()\nmake y set ask()\nprint(code, typeof(code), x, y)'
  assert.equal(await outputOf(script, ['007', '007', ' abc ']), '007 string 7  abc \n')
  assert.equal(await outputOf('make x type string set string(ask())\nprint(x)', ['007']), '7\n')
  await assert.rejects(outputOf('make x type int set ask()', ['1.0']), { name: 'InputError' })
  await assert.rejects(outputOf('make x set ask()'), { name: 'InputError' })
  await assert.rejects(outputOf('rule memorylimit 2 B\nmake x set ask()', ['123']), { name: 'MemoryLimitError' })
})

test('단항과 거듭제곱, 실수 나머지, 출력 형식', async () => {
  assert.equal(await outputOf('print(-2 ** 2, (-2) ** 2, 2 ** -1, 10 / 2, -7.0 % 3, string(123))'),
    '-4 4 0.5 5.0 2.0 123\n')
  assert.equal(await outputOf('rule overflow wrap\nprint(2147483647 + 1, 2 ** 2147483647, 2147483649)'),
    '-2147483648 0 -2147483647\n')
  await assert.rejects(outputOf('print(2 ** 2147483647)'), { name: 'OverflowError' })
  await assert.rejects(outputOf('print(0 ** -1)'), { name: 'ZeroDivisionError' })
  await assert.rejects(outputOf('print((-2) ** 0.5)'), { name: 'DomainError' })
  await assert.rejects(outputOf('print(int("1\\n"))'), { name: 'ConversionError' })
})

test('메모리 예산은 동시 참조, 임시값, 정확한 UTF-8 경계를 반영한다', async () => {
  const prefix = 'rule memorylimit 3 B\nmake a set "감"\nmake b set a\n'
  assert.equal(await outputOf(prefix + 'print(a, b)'), '감 감\n')
  assert.equal(await outputOf(prefix + 'set a 0\nset b 0\nprint("자")'), '자\n')
  await assert.rejects(outputOf(prefix + 'print("자")'), { name: 'MemoryLimitError' })
  assert.equal(await outputOf('rule memorylimit 6 B\nprint("a" + "bc")'), 'abc\n')
  await assert.rejects(outputOf('rule memorylimit 5 B\nprint("a" + "bc")'), { name: 'MemoryLimitError' })
  await assert.rejects(outputOf('rule memorylimit 10 MiB\nprint("감")', [], { memoryLimit: 2 }),
    { name: 'MemoryLimitError' })
})

test('유니코드 변수명, CRLF, 문자열 탈출, 규칙과 예약어 검사', async () => {
  assert.equal(await outputOf('make 감자_수량2 set 4\r\nprint(감자_수량2, "a\\tb\\\\c\\\"d")'),
    '4 a\tb\\c"d\n')
  for (const source of [
    'rule memorylimit 1B', 'rule memorylimit 0 B', 'rule overflow "wrap"',
    'rule overflow wrap\nrule overflow error', 'print()\nrule overflow wrap',
  ]) await assert.rejects(outputOf(source), { name: 'RuleError', phase: 'compile' })
  for (const source of [
    'make print', 'print(.5)', 'print(1e2)', 'print("\\q")', 'print(1); print(2)',
    'make a type int type float', 'make a set 1 set 2', 'print(string)',
  ]) await assert.rejects(outputOf(source), { name: 'SyntaxError', phase: 'compile' })
})
