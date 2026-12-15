import { FFSError, run, utf8Size } from './interpreter.mjs'
import { highlight } from './highlight.mjs'
import { enableEditorShortcuts } from './editor.mjs'

const examples = {
  order: [
    'make open type bool set 1',
    'make price set 1500',
    '',
    'if open {',
    '    make count type int set ask("주문 수량: ")',
    '    make money type int set ask("받은 금액: ")',
    '    make total set price * count',
    '    print("-" * 16)',
    '    if money >= total {',
    '        print(f"합계: {total}원")',
    '        print(f"거스름돈: {money - total}원")',
    '    } else {',
    '        print(f"부족한 금액: {total - money}원")',
    '    }',
    '    print("최대 구매 수량:", money // price)',
    '} else {',
    '    print("주문을 받지 않습니다.")',
    '}',
  ],
  loop: [
    'make n set 0',
    'repeat n < 10 {',
    '    set n to n + 1',
    '    if n % 2 == 0 { continue }',
    '    if n > 5 { break }',
    '    print(f"홀수: {n}")',
    '}',
  ],
  branch: [
    'make ready type bool set ask("영업 중인가요? (1 또는 0) ")',
    'if ready and bool(ask("재고가 있나요? (1 또는 0) ")) {',
    '    print("주문 가능")',
    '} elif ready {',
    '    print("재료 소진")',
    '} else {',
    '    print("영업 종료")',
    '}',
  ],
  format: [
    'make price set 1500',
    'make count set 1',
    'repeat 3 times {',
    '    print(f"감자튀김 {count}개 = {price * count}원")',
    '    set count count + 1',
    '}',
    'print(f"중괄호 그대로 쓰기: {{price}}")',
  ],
  types: [
    'make 감자_수량2 type int',
    'print(typeof(감자_수량2))',
    'set 감자_수량2 to 3',
    'print("감자" * 감자_수량2)',
    'set 감자_수량2 "007"',
    'setclass(감자_수량2, int)',
    'print(감자_수량2 + 1, typeof(감자_수량2))',
  ],
  overflow: [
    'rule overflow promote',
    'print(2147483647 + 1)',
    'print(typeof(2147483647 + 1))',
    'print(-7 // 3, -7 % 3)',
  ],
  blank: [],
}

const source = document.querySelector('#source')
const highlightedSource = document.querySelector('#source-highlight')
const exampleSelect = document.querySelector('#examples')
const runButton = document.querySelector('#run')
const stopButton = document.querySelector('#stop')
const output = document.querySelector('#output')
const status = document.querySelector('#status')
const panel = status.closest('.pane')
const form = document.querySelector('#input-form')
const input = document.querySelector('#input')
const eof = document.querySelector('#eof')
let controller
let pending
let outputText = ''
let frame
let truncated = false
const consoleLimit = 100000

function setStatus(state, label) {
  panel.dataset.state = state
  status.textContent = label
}

function trimOutput() {
  if (outputText.length > consoleLimit) {
    outputText = outputText.slice(-consoleLimit)
    if (/^[\uDC00-\uDFFF]/.test(outputText)) outputText = outputText.slice(1)
    truncated = true
  }
}

function flushOutput() {
  cancelAnimationFrame(frame)
  frame = undefined
  trimOutput()
  output.textContent = (truncated ? '… 이전 출력 생략 …\n' : '') + outputText
  output.scrollTop = output.scrollHeight
}

function append(text) {
  outputText += text
  if (outputText.length > consoleLimit * 2) trimOutput()
  frame ??= requestAnimationFrame(flushOutput)
}

function read(prompt, budget, check) {
  append(prompt)
  flushOutput()
  setStatus('running', '입력 대기')
  form.hidden = false
  input.value = ''
  input.focus()
  return new Promise((resolve, reject) => {
    pending = { resolve, reject, budget, check }
  })
}

function finishInput(line) {
  if (!pending) return
  const { resolve, reject, budget, check } = pending
  pending = undefined
  form.hidden = true
  setStatus('running', '실행 중')
  try {
    if (line !== null) {
      check(utf8Size(line, budget))
      append(line + '\n')
    }
    resolve(line)
  } catch (error) {
    reject(error)
  }
}

async function execute() {
  if (controller) return
  controller = new AbortController()
  runButton.hidden = true
  stopButton.hidden = false
  exampleSelect.disabled = true
  outputText = ''
  truncated = false
  output.textContent = ''
  const code = source.value
  setStatus('running', '실행 중')
  try {
    await run(code, { read, write: append, signal: controller.signal })
    setStatus('done', '실행 완료')
  } catch (error) {
    if (controller.signal.aborted) {
      setStatus('idle', '실행 중지됨')
    } else if (error instanceof FFSError) {
      const line = code.split(/\r?\n/)[error.line - 1]
      append('\n' + error.line + '행 ' + error.column + '열 · ' + error.name + '\n')
      append(line + '\n' + error.message + '\n')
      setStatus('error', error.phase === 'compile' ? '컴파일 오류' : '실행 오류')
    } else {
      console.error(error)
      append('\n실행 환경에서 오류가 발생했습니다.\n')
      setStatus('error', '실행 오류')
    }
  } finally {
    flushOutput()
    controller = undefined
    pending = undefined
    form.hidden = true
    runButton.hidden = false
    stopButton.hidden = true
    exampleSelect.disabled = false
  }
}

function syncEditorScroll() {
  highlightedSource.scrollTop = source.scrollTop
  highlightedSource.scrollLeft = source.scrollLeft
}

function syncEditorSize() {
  highlightedSource.style.right = source.offsetWidth - source.clientWidth + 'px'
  highlightedSource.style.bottom = source.offsetHeight - source.clientHeight + 'px'
  syncEditorScroll()
}

function updateHighlight() {
  const fragment = document.createDocumentFragment()
  let plainText = ''
  for (const { token, kind } of highlight(source.value)) {
    if (!kind) {
      plainText += token
      continue
    }
    if (plainText) fragment.append(plainText)
    plainText = ''
    const span = document.createElement('span')
    span.className = 'syntax-' + kind
    span.textContent = token
    fragment.append(span)
  }
  // Keep the trailing empty row scrollable when the text ends with a newline.
  fragment.append(plainText + '\u200b')
  highlightedSource.replaceChildren(fragment)
  syncEditorSize()
}

function loadExample(key) {
  source.value = examples[key].join('\n')
  source.setSelectionRange(0, 0)
  source.scrollTop = 0
  source.scrollLeft = 0
  updateHighlight()
}

loadExample('order')
enableEditorShortcuts(source)
source.addEventListener('input', updateHighlight)
source.addEventListener('scroll', syncEditorScroll)
new ResizeObserver(syncEditorSize).observe(source)
exampleSelect.addEventListener('change', () => {
  loadExample(exampleSelect.value)
  exampleSelect.value = ''
  source.focus()
})
runButton.addEventListener('click', execute)
stopButton.addEventListener('click', () => {
  controller.abort()
  pending?.reject(controller.signal.reason)
})
source.addEventListener('keydown', event => {
  if (!event.isComposing && event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault()
    execute()
  }
})
form.addEventListener('submit', event => {
  event.preventDefault()
  finishInput(input.value)
})
input.addEventListener('input', event => {
  if (event.isComposing || !pending) return
  const bytes = utf8Size(input.value, pending.budget)
  if (bytes > pending.budget) finishInput(input.value)
})
eof.addEventListener('click', () => finishInput(null))

