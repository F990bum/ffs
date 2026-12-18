import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { run } from './interpreter.mjs'
import { decodeSource } from './parser.mjs?v=0.2.7'
import { inputLines, runSession } from './session.mjs'
import { highlight } from './highlight.mjs'
import { wordAt, findMatches, selectNext, planEdit } from './search.mjs'
import { suggestions } from './completion.mjs'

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
  ['make a\nprint(a)', { name: 'UndefinedValueError', phase: 'runtime' }],
  ['make a set 10\nset a type float to a\nprint(a)', '10.0\n'],
  ['set a 3 type float\nprint(a)', '3.0\n'],
  ['make a set "10" type int', { name: 'TypeError', phase: 'compile' }],
  ['make a\nset a', { name: 'SyntaxError', phase: 'compile' }],
  ['make a set "12"\nsettype(a, int)\nprint(a + 1)', '13\n'],
  ['a is 10\na is "x"\nprint(valueof(a))', 'x\n'],
  ['print(-7 // 3, -7 % 3)', '-3 2\n'],
  ['print(2 ** 3 ** 2)', '512\n'],
  ['print("a" * 3, 2 * "b")', 'aaa bb\n'],
  ['print("a" + 3)', { name: 'TypeError', phase: 'compile' }],
  ['make a set ask()\nprint(a + 10)', '15\n', ['5']],
  ['print(typeof(-2147483648), typeof(2147483648))', 'int float\n'],
  ['rule overflow error\nprint(2147483647 + 1)', { name: 'IntegerOverflowError', phase: 'runtime' }],
  ['rule memorylimit 10 B\nprint("감" * 4)', { name: 'MemoryLimitError', phase: 'runtime' }],
  ['print("#", 10 // 2) # 끝', '# 5\n'],
  ['print()\nprint("끝")', '\n끝\n'],
  ['make a type int\nset a to "1"', { name: 'TypeError', phase: 'compile' }],
  ['make a type int set 5\nset a "1"\nprint(typeof(a))', 'string\n'],
  ['make a type bool set 1\nprint(a)', 'true\n'],
  ['make a set 0\nsettype(a, bool)\nprint(a, typeof(a))', 'false bool\n'],
  ['print(bool("false"), bool(1))', 'false true\n'],
  ['make a type bool set "true"', { name: 'TypeError', phase: 'compile' }],
  ['if (true) then run { print(3) }', '3\n'],
  ['if () {}', { name: 'SyntaxError', phase: 'compile' }],
  ['if (1) {}', { name: 'TypeError', phase: 'compile', line: 1, column: 5 }],
  ['print(false && 1 / 0 > 0)', 'false\n'],
  ['print(true or bool(ask()))', 'true\n'],
  ['if false {} elif true { print(1) } else { print(2) }', '1\n'],
  ['make n set 2\nrepeat n times { set n to n + 1 }\nprint(n)', '4\n'],
  ['make n set 2\nrepeat (n > 0) { set n n - 1 }\nprint(n)', '0\n'],
  ['repeat 2 { repeat { break }\nprint(1) }', '1\n1\n'],
  ['repeat 3 { continue\nprint(0) }', ''],
  ['break', { name: 'SyntaxError', phase: 'compile' }],
  ['make a set 7\nprint(f"{{{a}}}")', '{7}\n'],
  ['print(f"{}")', { name: 'SyntaxError', phase: 'compile' }],
  ['repeat true times {}', { name: 'TypeError', phase: 'compile' }],
  ['print(true or false and false)', 'true\n'],
  ['make a set 0\nif (a != 0 && 100 / a > 5) {} else { print("OK") }', 'OK\n'],
  ['if 1 {}', { name: 'TypeError', phase: 'compile' }],
  ['if 0 {}', { name: 'TypeError', phase: 'compile' }],
  ['if (0) {}', { name: 'TypeError', phase: 'compile' }],
  ['make a type bool set 1\nif a { print("OK") }', 'OK\n'],
  ['make a type bool set 0\nif a { print("X") }', ''],
  ['make a type bool set 1\nset a 1\nif a {}', { name: 'TypeError', phase: 'compile' }],
  ['repeat 1 { print("한 번") }', '한 번\n'],
  ['if false {} else if 0 {}', { name: 'TypeError', phase: 'compile' }],
  ['rep 5 { print(1) }', '1\n1\n1\n1\n1\n'],
  ['rep (5) { print(1) }', '1\n1\n1\n1\n1\n'],
  ['rep (5 times) { print(1) }', '1\n1\n1\n1\n1\n'],
  ['rep (5) times { print(1) }', '1\n1\n1\n1\n1\n'],
  ['rep (((((((5)))))) times) { print(1) }', '1\n1\n1\n1\n1\n'],
  ['repeat (2 times) { print(1) }', '1\n1\n'],
  ['rep { break }', ''],
  ['make n set 2\nrep (n > 0) { set n n - 1 }\nprint(n)', '0\n'],
  ['rep () {}', { name: 'SyntaxError', phase: 'compile' }],
  ['rep (true times) {}', { name: 'TypeError', phase: 'compile' }],
  ['rep (5 times) times {}', { name: 'SyntaxError', phase: 'compile' }],
  ['make rep set 1', { name: 'SyntaxError', phase: 'compile' }],
  ['set ifready to 1\nprint(ifready)', '1\n'],
  ['make 감자_수2 set 3\nprint(감자_수2)', '3\n'],
  ['x is 1\nif false { make x }', { name: 'RedeclarationError', phase: 'compile' }],
  ['x is x', { name: 'NameError', phase: 'compile' }],
  ['if true { make a } else { make a }', ''],
  ['print(false && 1)', { name: 'TypeError', phase: 'compile' }],
  ['print(false && ask())', 'false\n'],
  ['print(a)\nprint(1 + )', { name: 'SyntaxError', phase: 'compile', line: 2, column: 11 }],
  ['make a type int\nprint(typeof((a)))', 'int\n'],
  ['make a\nprint(typeof(valueof(a)))', { name: 'UndefinedValueError', phase: 'runtime' }],
  ['print(typeof(-(2147483648)))', 'float\n'],
  ['print(typeof(- 2147483648))', 'int\n'],
  ['rule overflow error\nprint(-2147483648 % -1)', '0\n'],
  ['print(7 // -3, 7 % -3)', '-3 -2\n'],
  ['print(-7.5 // 2, -7.5 % 2)', '-4.0 0.5\n'],
  ['print(0 ** 0, 0.0 ** 0)', '1 1.0\n'],
  ['print((-2) ** 0.5)', { name: 'DomainError', phase: 'runtime' }],
  ['print(0 ** -1)', { name: 'ZeroDivisionError', phase: 'runtime' }],
  ['print(0.0001, 0.00001)', '0.0001 1.0e-5\n'],
  ['print(-0.0, -0.0 == 0.0)', '-0.0 true\n'],
  ['make a type string set (ask())\nprint(a)', '007\n', ['007']],
  ['print(string(ask()))', '7\n', ['007']],
  ['make a type bool set ask()', { name: 'InputError', phase: 'runtime' }, ['01']],
  ['print(ask() == "")', 'true\n', ['']],
  ['print(ask())', { name: 'InputError', phase: 'runtime' }],
  ['print("A", ask("B"), 1 / 0)', { name: 'ZeroDivisionError', phase: 'runtime', line: 1, column: 24 }, ['1'], 'B'],
  ['print(f"{{{1 + 2}}}")', '{3}\n'],
  ['print(f"{"}"}")', '}\n'],
  ['rep ask() { print(1) }', { name: 'TypeError', phase: 'runtime' }, ['true', '2'], '1\n'],
  ['rep ask() { print(1) }', '1\n1\n', ['2']],
  ['rule memorylimit 6 B\nprint("감" * 1)', '감\n'],
  ['rule memorylimit 5 B\nprint("감" * 1)', { name: 'MemoryLimitError', phase: 'runtime' }],
  ['rule memorylimit 3 B\nmake a set "감"\nmake b set a\nprint(b)', '감\n'],
  ['rule memorylimit 3 B\nmake a set "감"\nmake b set "감"', { name: 'MemoryLimitError', phase: 'runtime' }],
  ['rule memorylimit 1KiB\nprint(1)', { name: 'RuleError', phase: 'compile' }],
  ['rule overflow error\nrule overflow promote', { name: 'RuleError', phase: 'compile' }],
  ['make a type bool\nset a 1\nset a 0\nprint(typeof(a))', 'int\n'],
  ['make a set true\nrep a { set a 1 }', { name: 'TypeError', phase: 'runtime' }],
  ['rep 2 { rep { break }\nprint(2) }', '2\n2\n'],
  ['print(ask("A"))\nif (0) {}', { name: 'TypeError', phase: 'compile', line: 2, column: 5 }],
]

for (const [index, [source, expected, inputs = [], partial = '']] of conformance.entries()) {
  test('v0.2 R5 부록 B · ' + String(index + 1).padStart(3, '0'), async () => {
    let output = ''
    let requests = 0
    const result = run(source, {
      read: () => inputs[requests++],
      write: text => { output += text },
    })
    if (typeof expected === 'string') await result
    else await assert.rejects(result, expected)
    assert.equal(output, typeof expected === 'string' ? expected : partial)
    // Case 85 requests a line at EOF. Case 100 must fail before asking.
    assert.equal(requests, index === 84 ? 1 : inputs.length)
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

test('bool 대입과 명시적 변환, 입력의 판별 순서', async () => {
  assert.equal(await outputOf('print(bool(true), bool(0), bool("1"), bool("0"), int(true), float(false), string(false))'),
    'true false true false 1 0.0 false\n')
  assert.equal(await outputOf('make a type bool\nset a 1\nprint(a)\nset a 1\nprint(typeof(a))'), 'true\nint\n')
  assert.equal(await outputOf('print(typeof(ask()), typeof(ask()), typeof(ask()), typeof(ask()))',
    ['true', '0', 'false', 'false ']), 'bool int bool string\n')
  assert.equal(await outputOf('make a type bool set ask()\nmake s type string set ask()\nprint(a, typeof(s))',
    ['1', 'true']), 'true string\n')
  await assert.rejects(outputOf('make a type bool set ask()', ['01']), { name: 'InputError' })
  await assert.rejects(outputOf('make a type bool set ask()', ['True']), { name: 'InputError' })
  await assert.rejects(outputOf('make a type bool set 2'), { name: 'TypeError', phase: 'runtime' })
  await assert.rejects(outputOf('make a type bool set 1.0'), { name: 'TypeError', phase: 'compile' })
  for (const raw of ['2', '1.0', '" true"', '"True"', '""']) {
    await assert.rejects(outputOf('print(bool(' + raw + '))'), { name: 'ConversionError' })
  }
  for (const policy of ['promote', 'error', 'wrap']) {
    await assert.rejects(outputOf('rule overflow ' + policy + '\nprint(int("2147483648"))'),
      { name: 'IntegerOverflowError' })
  }
})

test('비교는 코드 포인트 순서를 사용하고 bool 산술과 연쇄 비교를 거부한다', async () => {
  assert.equal(await outputOf('print(1 == 1.0, "😀" > "Ａ", "ㄱ" < "ㄱㄴ", true != false, 1+2*3>=7 && false || true)'),
    'true true true true true\n')
  for (const expr of ['true < false', '1 == true', '1 != "1"', 'true+1', '-false', 'true*""', 'false && 1']) {
    await assert.rejects(outputOf('print(' + expr + ')'), { name: 'TypeError', phase: 'compile' })
  }
  await assert.rejects(outputOf('print(1 < 2 == 3)'), { name: 'SyntaxError' })
  await assert.rejects(outputOf('print("🥔", missing)'), { name: 'NameError', column: 12 })
})

test('실행 전 검사와 입력 의존 조건, 조건식의 단락 평가', async () => {
  for (const source of [
    'if false {print(1 + true)}', 'if (3 / 2) {}', 'if true {} elif "x" {}',
    'repeat 0 {print(true or 0)}', 'if false {print(f"{true + 1}")}',
  ]) {
    await assert.rejects(run('print(0)\n' + source, {write: () => assert.fail('early output')}),
      { name: 'TypeError', phase: 'compile' })
  }
  const conditional = 'make a set ask()\nif a {print("OK")}'
  assert.equal(await outputOf(conditional, ['true']), 'OK\n')
  await assert.rejects(outputOf(conditional, ['1']), { name: 'TypeError', phase: 'runtime', line: 2 })
  assert.equal(await outputOf('print(false and bool(ask()), true || bool(ask()), true && ask(), false or ask())',
    ['true', 'false']), 'false true true false\n')
  assert.equal(await outputOf('if false {} # 끝\n\n# 주석\nelse if true then run {print(1)}\nelif ask() {} else {}'), '1\n')
  assert.equal(await outputOf('if true {} elif ask() {}'), '')
})

test('지역 변수와 제어 이동에 따라 메모리를 해제하고 바깥 대입은 보존한다', async () => {
  const source = [
    'rule memorylimit 3 B', 'make n set 0', 'repeat 6 {',
    '  make a set "감"', '  set n n+1', '  if n < 3 { continue }', '  break', '}',
    'if true {make a set "자"\nprint(n, a)}', 'make a set "튀"', 'print(a)',
  ].join('\n')
  assert.equal(await outputOf(source), '3 자\n튀\n')
  await assert.rejects(outputOf('make n\nif false {make n}'), { name: 'RedeclarationError', phase: 'compile' })
  await assert.rejects(outputOf('repeat 2 {make local}\nprint(local)'), { name: 'NameError', phase: 'compile' })
  assert.equal(await outputOf('make a\nif true {make s set "x"\nset a s}\nprint(a)'), 'x\n')
})

test('반복 시작 형을 고정하고 제어 이동 뒤에 조건을 한 번씩 다시 검사한다', async () => {
  assert.equal(await outputOf('repeat ask() { print(1)\ncontinue }\nprint(ask())',
    ['true', 'true', 'false', '끝']), '1\n1\n끝\n')
  assert.equal(await outputOf('repeat ask() { print(ask()) }', ['2', 'a', 'b']), 'a\nb\n')
  assert.equal(await outputOf('repeat (0) { print(1) }\nrepeat false { print(2) }'), '')
  await assert.rejects(outputOf('repeat -1 {}'), { name: 'DomainError' })
  await assert.rejects(outputOf('make a set true\nrepeat a {set a 1}'), { name: 'TypeError', phase: 'runtime' })
  await assert.rejects(outputOf('repeat 1.0 {}'), { name: 'TypeError', phase: 'compile' })
  await assert.rejects(outputOf('repeat ask() times {}', ['true']), { name: 'TypeError', phase: 'runtime' })
  const controller = new AbortController()
  const infinite = run('repeat {}', { signal: controller.signal })
  setTimeout(() => controller.abort(), 0)
  await assert.rejects(infinite, { name: 'AbortError' })
})

test('분기와 반복이 끝난 뒤에는 도달 가능한 변수 상태를 검사한다', async () => {
  const source = 'make x set true\nif ask() {set x 0}\nif x {print(1)}'
  assert.equal(await outputOf(source, ['false']), '1\n')
  await assert.rejects(outputOf(source, ['true']), { name: 'TypeError', phase: 'runtime' })
  assert.equal(await outputOf('make a set 3\nrepeat 3 {set a a-1}\nmake b type bool set a\nprint(b)'), 'false\n')
  const first = 'make a type bool\nif ask() {set a true}\nset a 1\nprint(typeof(a))'
  assert.equal(await outputOf(first, ['true']), 'int\n')
  assert.equal(await outputOf(first, ['false']), 'bool\n')
})

test('포맷 문자열은 식을 한 번씩 순서대로 평가하고 완성 시점의 값을 저장한다', async () => {
  const program = [
    'make a set 7', 'make s set f"{{a}} = {{{a}}}, {ask()}-{ask()}, {a>0}, {a/1}"',
    'set a 100', 'print(s)', 'print(f"{string("}")} {int("007")} #", "{a}")',
  ].join('\n')
  assert.equal(await outputOf(program, ['x', 'y']), '{a} = {7}, x-y, true, 7.0\n} 7 # {a}\n')
  assert.equal(await outputOf('rule memorylimit 4 B\nprint(f"감{1}")'), '감1\n')
  await assert.rejects(outputOf('rule memorylimit 3 B\nprint(f"감{1}")'), { name: 'MemoryLimitError' })
  await assert.rejects(outputOf('print(f"{x}")'), { name: 'NameError', phase: 'compile' })
})

test('블록 경계, 삽입식, 예약어 및 줄 단위 문법 검사', async () => {
  for (const source of [
    'make repeat', 'make true', 'continue', 'if true {break}', 'if true\n{}',
    'if true then {}', 'if true {} else {} else {}', 'if true { print(1) print(2) }',
    'if true {} print(2)', 'if true {', '}', 'repeat times {}', 'print(\ntrue)',
    'print(f"{a")', 'print(f"}")', 'print(f"{1:2}")', 'print(f"{f"x"}")', 'print(f"abc)',
    'print(f "{}")', 'print(bool())', 'make a set 1 type bool type bool', 'rep (2 times) times {}',
  ]) await assert.rejects(outputOf(source), { name: 'SyntaxError', phase: 'compile' }, source)
  await assert.rejects(outputOf('if false {rule overflow error}'), { name: 'RuleError' })
  assert.equal(await outputOf('make f set 2\r\nif f == 2 {\r\nprint(f)\r\n}'), '2\n')
})

test('편집기는 여러 줄 블록과 보간식 괄호를 짝짓고 입력 중인 문자열도 보존한다', () => {
  const source = 'if true {\n    print(f"{{#}} {int(수량)}") # }\n}\nprint(f"{아직'
  const tokens = [...highlight(source)]
  assert.equal(tokens.map(t => t.token).join(''), source)
  const brackets = tokens.filter(t => t.kind?.startsWith('bracket-'))
  assert.deepEqual(brackets.slice(0, 4).map(t => t.kind), brackets.slice(4, 8).reverse().map(t => t.kind))
  assert.equal(tokens.find(t => t.token === '수량').kind, 'variable')
  assert.equal(tokens.find(t => t.token === 'int').kind, 'function')
  assert.equal(tokens.find(t => t.token === '# }').kind, 'comment')
})

test('일반 텍스트와 변수, 함수, 제어문, 자료형, 연산자를 구분한다', () => {
  const source = '일반 텍스트\nmake 수량 type int set 1\nif 수량 > 0 { print(수량) }\n수량'
  const tokens = [...highlight(source)]
  assert.equal(tokens.map(t => t.token).join(''), source)
  assert.deepEqual(tokens.filter(t => t.token === '수량').map(t => t.kind), Array(4).fill('variable'))
  for (const [word, kind] of [
    ['일반', undefined], ['텍스트', undefined], ['make', 'keyword'], ['int', 'type'],
    ['if', 'control'], ['print', 'function'], ['>', 'operator'], ['1', 'number'],
  ]) assert.equal(tokens.find(t => t.token === word).kind, kind)
})

test('입력 대기 중에는 현재 범위를, 정상 종료 시에는 전역 변수만 보고한다', async () => {
  const program = [
    'make n set 0', 'repeat 2 times {', '    make local set n',
    '    set n n + 1', '    print(ask())', '}', 'make result type int',
  ].join('\n')
  const requests = []
  let result
  assert.equal(await outputOf(program, ['A', 'B'], {
    onVariables(items, reason) {
      if (reason === 'input') requests.push(items)
    },
    onFinish: items => { result = items },
  }), 'A\nB\n')
  assert.equal(requests.length, 2)
  assert.deepEqual(requests[0], [
    { name: 'n', line: 1, depth: 0, type: 'int', data: 1 },
    { name: 'local', line: 3, depth: 1, type: 'int', data: 0 },
  ])
  assert.deepEqual(requests[1].map(item => item.data), [2, 1])
  assert.deepEqual(result, [
    { name: 'n', line: 1, depth: 0, type: 'int', data: 2 },
    { name: 'result', line: 7, depth: 0, type: 'int', data: undefined },
  ])
})

test('오류가 나면 블록을 정리하기 전에 이전 대입과 지역 변수를 한 번만 보고한다', async () => {
  const reports = []
  const code = [
    'make n set 10', 'if true {', '    make a set "문자"',
    '    set n to int(a)', '}',
  ].join('\n')
  await assert.rejects(run(code, {
    onVariables(items, reason) { reports.push([reason, items.map(it => it.data)]) },
    onFinish() { assert.fail('오류 후 정상 종료') },
  }), { name: 'ConversionError', line: 4 })
  assert.deepEqual(reports, [['error', [10, '문자']]])
})

test('긴 반복은 중간 값을 알리고 중지 요청을 반영한다', async () => {
  const controller = new AbortController()
  const events = []
  await assert.rejects(run('make n set 0\nrepeat { set n n + 1 }', {
    signal: controller.signal,
    onVariables(items, reason) {
      events.push([reason, items[0].data])
      if (reason === 'running') controller.abort()
    },
    onFinish: () => assert.fail('중단된 프로그램이 완료됨'),
  }), { name: 'AbortError' })
  assert.equal(events[0][0], 'running')
  assert.equal(events[1][0], 'stopped')
  assert.equal(events[1][1], events[0][1])
})

test('변수 표에서 복사한 값을 바꿔도 프로그램은 영향을 받지 않는다', async () => {
  assert.equal(await outputOf('make n set 7\nprint(ask(), n)', ['입력'], {
    onVariables: items => { items[0].data = 0 },
  }), '입력 7\n')
})

async function session(code, stdin = '', read = () => assert.fail('예상하지 않은 입력 요청')) {
  const messages = []
  await runSession(code, stdin, {
    signal: new AbortController().signal, read,
    send: message => messages.push(message),
  })
  return messages
}

test('입력 줄의 빈칸과 빈 응답, CRLF를 유지하고 새 실행마다 처음부터 읽는다', async () => {
  assert.deepEqual(inputLines(''), [])
  assert.deepEqual(inputLines('\n'), [''])
  assert.deepEqual(inputLines('  7 \r\n\r\n'), ['  7 ', ''])
  for (let run = 0; run < 2; run++) {
    const replies = await session('make code type string set ask()\nprint(code)', '007\n')
    assert.equal(replies.at(-1).text, '007\n')
    assert.equal(replies.at(-1).variables[0].text, '"007"')
  }
})

test('미리 적은 입력이 부족할 때만 콘솔에 요청하며 값과 출력을 한 번씩 전송한다', async () => {
  const code = 'make a set ask("A ") \nmake b set ask("B ")\nprint(a + b)'
  let calls = 0
  const messages = await session(code, '2', () => { calls++; return '5' })
  assert.equal(calls, 1)
  assert.deepEqual(messages.map(m => [m.type, m.text, m.variables.map(v => v.text)]), [
    ['input', 'A B ', ['2']], ['done', '7\n', ['2', '5']],
  ])
})

test('실행 전 오류는 입출력이 없으며 입력 종료 시에는 기존 출력과 변수를 남긴다', async () => {
  const [failure] = await session('print("이전")\nif 1 {}')
  assert.equal(failure.type, 'error')
  assert.equal(failure.error.phase, 'compile')
  assert.equal(failure.text, '')
  const messages = await session('make n set 1\nprint(n)\nset n ask()', '', () => null)
  assert.equal(messages[0].text, '1\n')
  assert.equal(messages[1].error.name, 'InputError')
  assert.equal(messages[1].variables[0].text, '1')
})

test('입력 대기 중 중지하면 다음 문장을 실행하지 않는다', async () => {
  const controller = new AbortController()
  const replies = []
  await runSession('make n set 9\nset n ask()\nprint("금지")', '', {
    signal: controller.signal,
    send: message => replies.push(message),
    read() { controller.abort(); return '10' },
  })
  assert.deepEqual(replies.map(m => m.type), ['input', 'stopped'])
  assert.equal(replies[1].variables[0].text, '9')
  assert.equal(replies[1].text, '')
})

test('큰 문자열은 변수 미리보기와 콘솔에만 제한을 두고 원래 값은 유지한다', async () => {
  const [result] = await session('make a set "🍟" * 120000\nprint(a)\nprint(a == "🍟" * 120000)')
  assert.equal(result.type, 'done')
  assert.equal(result.truncated, true)
  assert.ok(result.text.length <= 100000)
  assert.ok(!/^[\uDC00-\uDFFF]/.test(result.text))
  assert.ok(result.text.endsWith('\ntrue\n'))
  assert.ok(result.variables[0].text.endsWith('…'))
  assert.ok(result.variables[0].text.length < 170)
})

test('오류에 잘못된 자료형과 고치는 방법을 포함한다', async () => {
  await assert.rejects(outputOf('if (1) {}'), { message: /true 또는 bool\(1\)/ })
  await assert.rejects(outputOf('print("금액" + 3)'), { message: /string \+ int.*string\(\)/ })
  await assert.rejects(outputOf('print(missing)'), { message: /missing.*make/ })
  await assert.rejects(outputOf('print(ask() + 1)', ['문자']), { phase: 'runtime', message: /string \+ int/ })
})

function cli(args, input = '') {
  return spawnSync(process.execPath, ['ffs.mjs', ...args], {
    cwd: fileURLToPath(new URL('.', import.meta.url)),
    input, encoding: 'utf8', timeout: 5000, windowsHide: true,
  })
}

test('터미널은 두 줄의 입력을 순서대로 읽고 출력과 오류를 구분한다', () => {
  const result = cli(['order.ffs'], '3\r\n10000\r\n')
  assert.equal(result.status, 0)
  assert.equal(result.stderr, '')
  assert.match(result.stdout, /합계: 4500원\n거스름돈: 5500원/)
  const bad = cli(['order.ffs'], '셋\n')
  assert.equal(bad.status, 1)
  assert.equal(bad.stdout, '주문 수량: ')
  assert.match(bad.stderr, /order\.ffs:3:25 · InputError/)
})

test('터미널의 검사 모드는 입력을 요구하지 않으며 잘못된 호출과 파일 오류를 구별한다', () => {
  const checked = cli(['--check', 'order.ffs'])
  assert.equal(checked.status, 0)
  assert.equal(checked.stdout + checked.stderr, '')
  assert.equal(cli([]).status, 2)
  assert.equal(cli(['__absent_ffs_file__.ffs']).status, 2)
})

test('찾기는 특수문자를 그대로 인식하고 편집기와 동일한 위치를 사용한다', () => {
  assert.deepEqual(findMatches('🍟 [.*] [.*]', '[.*]'), [{ start: 3, end: 7 }, { start: 8, end: 12 }])
  assert.deepEqual(findMatches('a\nb', ''), [])
  assert.equal(findMatches('print("x")\nprint("x")', '("x")').length, 2)
  assert.equal(findMatches('aaaaa', 'aa').length, 2)
})

test('영문과 한글을 찾을 때 대소문자와 단어 단위 옵션을 각각 적용한다', () => {
  const code = 'price Price unit_price price2 가격 가격표'
  assert.equal(findMatches(code, 'price').length, 4)
  assert.equal(findMatches(code, 'price', true).length, 3)
  assert.equal(findMatches(code, 'price', false, true).length, 2)
  assert.equal(findMatches(code, 'price', true, true).length, 1)
  assert.equal(findMatches(code, '가격', false, true).length, 1)
})

test('Ctrl+D는 커서가 위치한 줄에서 단어 전체를 선택한다', () => {
  const text = 'x\n단가_2 + 🍟'
  assert.deepEqual(wordAt(text, 2), { start: 2, end: 6 })
  assert.deepEqual(wordAt(text, 6), { start: 2, end: 6 })
  assert.equal(wordAt(text, 7), undefined)
  assert.equal(wordAt('a\n\nb', 2), undefined)
})

test('Ctrl+D는 동일한 단어만 선택하며 처음으로 돌아오면 중복 선택하지 않는다', () => {
  const text = 'a a A a_1 a'
  const ranges = [wordAt(text, 2)]
  ranges.push(selectNext(text, ranges, true))
  ranges.push(selectNext(text, ranges, true))
  assert.deepEqual(ranges.map(r => r.start), [2, 10, 0])
  assert.equal(selectNext(text, ranges, true), undefined)
})

test('직접 선택하면 단어 일부도 찾으며 범위가 겹치지 않는다', () => {
  const ranges = [{ start: 1, end: 3 }]
  ranges.push(selectNext('aaaaa', ranges, false))
  assert.deepEqual(ranges[1], { start: 3, end: 5 })
  assert.equal(selectNext('aaaaa', ranges, false), undefined)
  assert.deepEqual(selectNext('a a2', [{ start: 0, end: 1 }], false), { start: 2, end: 3 })
})

test('다중 편집은 선택 사이의 코드와 마지막으로 추가한 커서를 유지한다', () => {
  const code = 'a\nx a a'
  const ranges = findMatches(code, 'a')
  ranges.push(ranges.shift())
  const edit = planEdit(code, ranges, '단가')
  assert.equal(edit.text, '단가\nx 단가 단가')
  assert.deepEqual(edit.cursors.map(r => r.start), [7, 10, 2])
  const second = planEdit(edit.text, edit.cursors, '2')
  assert.equal(edit.text.slice(0, second.start) + second.text, '단가2\nx 단가2 단가2')
})

test('모두 바꾸기는 입력한 텍스트를 그대로 쓰며 인접한 항목을 지우면 커서를 합친다', () => {
  const ranges = findMatches('xx', 'x')
  assert.equal(planEdit('xx', ranges, '$&x').text, '$&x$&x')
  assert.deepEqual(planEdit('xx', ranges, ''), {
    start: 0, end: 2, text: '', cursors: [{ start: 0, end: 0 }],
  })
})

test('R4 · 검사 단계와 토큰 위치가 여러 오류의 우선순위를 결정한다', async () => {
  for (const [source, name, line, column] of [
    ['if 1 {}\nprint(missing)', 'NameError', 2, 7],
    ['print(1 + )\nrule overflow error', 'RuleError', 2, 1],
    ['print(1 + )\nif true {rule overflow error}', 'RuleError', 2, 10],
    ['print(1 + )\nprint("미완성)', 'SyntaxError', 2, 7],
    ['rule overflow invalid\nprint(@)', 'SyntaxError', 2, 7],
    ['rule overflow error\nrule overflow wrap', 'RuleError', 2, 1],
    ['rule memorylimit 1B', 'RuleError', 1, 19],
    ['make rule set 1', 'SyntaxError', 1, 6],
    ['if ((1 + 2)) {}', 'TypeError', 1, 6],
    ['make x type int set (("1"))', 'TypeError', 1, 23],
    ['rep ((false) times) {}', 'TypeError', 1, 7],
    ['print(1)\n#금지\r', 'SyntaxError', 2, 4],
  ]) await assert.rejects(outputOf(source), { name, phase: 'compile', line, column }, source)
})

test('R4 · 형 집합 검사에서 상수 조건, 값과 제어 이동으로 경로를 지우지 않는다', async () => {
  const opts = { name: 'TypeError', phase: 'runtime' }
  await assert.rejects(outputOf('make x set 1\nif true { set x "s" }\nprint(x + 1)'), opts)
  await assert.rejects(outputOf('make x set 1\nrep 1 {set x "s"}\nprint(x + 1)'), opts)
  await assert.rejects(outputOf('make x type int\nif false {set x "s"}'), { phase: 'compile' })
  await assert.rejects(outputOf('make x type int\nif true {set x 1}\nprint(x + "s")'), opts)
  await assert.rejects(outputOf('make x type bool set (2)'), { ...opts, column: 23 })
  await assert.rejects(outputOf('make x type int set 2 ** -1'), opts)
  assert.equal(await outputOf('if false {make a type bool set 2}\nrep 2times { print(3) }'), '3\n3\n')
})

test('R4 · 실수의 정확한 몫과 나머지, 음의 0과 지수 표기', async () => {
  assert.equal(await outputOf('print(1.0 // 0.1, 1.0 % 0.1, -0.0 // 3, 2 % -1.0)'),
    '9.0 0.09999999999999995 -0.0 -0.0\n')
  assert.equal(await outputOf('print(10.0 ** 16, 2.0 ** -1074, 2.0 ** -1075, (-0.0) ** 3)'),
    '1.0e+16 5.0e-324 0.0 -0.0\n')
  assert.equal(await outputOf('print(2 ** 0.5, 9 ** 1.5, (-2) ** 3.0, 10 ** -4)'),
    '1.4142135623730951 27.0 -8.0 0.0001\n')
  await assert.rejects(outputOf('print(float("' + '9'.repeat(320) + '"))'), { name: 'OverflowError' })
})

test('R4 · 안내 문구를 놓은 뒤 읽고 보간식의 임시 문자열은 복사 후 놓는다', async () => {
  assert.equal(await outputOf('rule memorylimit 3 B\nprint(ask("값"))', ['감']), '값감\n')
  await assert.rejects(outputOf('rule memorylimit 5 B\nprint(f"{"감"}")'), { name: 'MemoryLimitError' })
  assert.equal(await outputOf('rule memorylimit 6 B\nprint(f"{"감"}")'), '감\n')
  assert.equal(await outputOf('make x type string\nset x ((ask()))\nprint(x)', ['007']), '007\n')
  await assert.rejects(outputOf('make x type int set (ask())', ['1.5']), { name: 'InputError' })
})

test('R4 · settype은 이름을 받고 변환 실패 시 값을 보존한다', async () => {
  let state
  await assert.rejects(outputOf('make x set "abc"\nsettype(x, int)', [], {
    onVariables: vars => { state = vars[0] },
  }), { name: 'ConversionError', line: 2, column: 1 })
  assert.equal(state.data, 'abc')
  await assert.rejects(outputOf('make x set 1\nsettype((x), string)'), { name: 'SyntaxError' })
  assert.equal(await outputOf('make setclass set 2\nprint(setclass)'), '2\n')
})


test('R4 · UTF-8 오류와 BOM, Unicode 16.0 식별자를 검사한다', async () => {
  const prefix = Buffer.from('\uFEFFprint(1)\r\n#🍟')
  assert.throws(() => decodeSource(Buffer.concat([prefix, Buffer.from([0xc2])])), {
    name: 'SyntaxError', phase: 'compile', line: 2, column: 3,
  })
  assert.equal(await outputOf(decodeSource(Buffer.from('\uFEFFprint(1)'))), '1\n')
  await assert.rejects(outputOf('\uFEFF\uFEFFprint(1)'), { name: 'SyntaxError', column: 1 })
  assert.equal(await outputOf('make \u{1C89} set 9\nprint(\u{1C89})'), '9\n')
  for (const code of ['make a\u0301', 'make \u{10940}']) {
    await assert.rejects(outputOf(code), { name: 'SyntaxError' })
  }
})


test('completion uses FFS syntax and preserves existing delimiters', () => {
  const names = (code, manual = false) => suggestions(code, code.length, manual).map(item => item.name)
  assert.deepEqual(names('pri'), ['print'])
  assert.equal(suggestions('pri', 3)[0].insert, 'print()')
  assert.equal(suggestions('pri', 3)[0].cursor, 6)
  assert.equal(suggestions('pri()', 3)[0].insert, 'print')
  assert.equal(suggestions('prnt()', 2, true)[0].end, 4)
  assert.deepEqual(names('make x type ', true), ['int', 'float', 'bool', 'string'])
  assert.deepEqual(names('settype(x, st'), ['string'])
  assert.deepEqual(names('make x set as'), ['ask'])
  assert.deepEqual(names('rule overflow w'), ['wrap'])
  assert.deepEqual(names('repeat 3 ti'), ['times'])
  assert.deepEqual(names('# pri'), [])
  assert.deepEqual(names('print("as'), [])
  assert.deepEqual(names('print(f"as'), [])
  assert.deepEqual(names('make pri'), [])
  assert.deepEqual(names('make x set true'), [])
})

test('completion follows variable and loop scope including format expressions', () => {
  const code = 'make 합계 set 1\nrepeat 2 times {\n make 합산 set 3\n'
  const names = tail => suggestions(code + tail, code.length + tail.length).map(item => item.name)
  assert.deepEqual(names('print(f"{합'), ['합산', '합계'])
  assert.deepEqual(names('}\nset 합'), ['합계'])
  assert.deepEqual(names('br'), ['break'])
  assert.deepEqual(names('}\nbr'), [])
  assert.deepEqual(names('make 가격 set 가'), [])
})

test('R5 · is와 set은 처음에만 현재 범위에 변수를 만든다', async () => {
  for (const form of ['a is 10', 'set a 10', 'set a to 10', 'set a type float 10',
    'set a type float to 10', 'set a 10 type float', 'set a to 10 type float']) {
    assert.equal(await outputOf(form + '\nprint(a)'), form.includes('float') ? '10.0\n' : '10\n')
    await assert.rejects(outputOf(form + '\nmake a'), { name: 'RedeclarationError', phase: 'compile' })
  }
  let vars
  assert.equal(await outputOf('합계 is 0\nrepeat 3 times {\n set 값 to 2\n 합계 is 합계 + 값\n}\nprint(합계)',
    [], { onFinish: rows => { vars = rows } }), '6\n')
  assert.deepEqual(vars.map(v => [v.name, v.line, v.data]), [['합계', 1, 6]])
  assert.equal(await outputOf('if true { a is 1 } else { set a 2 }\na is 3\nprint(a)'), '3\n')
  for (const code of ['set a to a + 1', 'a is a + 1', 'make a set a', 'if true { a is 1 }\nprint(a)', 'settype(a, int)']) {
    await assert.rejects(outputOf(code), { name: 'NameError', phase: 'compile' })
  }
})

test('R5 · is의 절 경계, 예약어와 첫 대입 형', async () => {
  for (const code of ['a is', 'a is to 1', 'a is 1 type int', 'make is', 'set is 3', 'if a is 1 {}', 'print(a is 1)', 'set a type int', 'make a set to 10']) {
    await assert.rejects(outputOf(code), { name: 'SyntaxError', phase: 'compile' })
  }
  assert.equal(await outputOf('make a type string\na is ask()\nprint(a, ask())\na is 1\nprint(typeof(a))', ['007','2']), '007 2\nint\n')
  assert.equal(await outputOf('island is "is"\nprint(island == "is")'), 'true\n')
})

test('R5 · 편집기에서 is와 암시적 선언을 인식한다', () => {
  const names = code => suggestions(code, code.length).map(x => x.name)
  assert.deepEqual(names('가격 i'), ['is'])
  assert.deepEqual(names('가격 is 3\nset 수량 2\nprint(가'), ['가격'])
  assert.deepEqual(names('set 수량 to 2\n수'), ['수량'])
  assert.deepEqual(names('if true { a is 1 }\nprint(a').filter(x => x === 'a'), [])
  assert.deepEqual([...highlight('가격 is 1')].map(t => t.kind), ['variable', undefined, 'keyword', undefined, 'number'])
})
