import { FFSError, run, utf8Size } from './interpreter.mjs'
import { highlight } from './highlight.mjs'
import { enableEditorShortcuts } from './editor.mjs'

const examples = {
  order: [
    'rule memorylimit 64 MiB',
    'rule overflow promote',
    '',
    'make price set 1500',
    'make count set int(ask("주문 수량: "))',
    'make money set int(ask("받은 금액: "))',
    'make total set price * count',
    '',
    'print("-" * 16)',
    'print("합계:", total, "원")',
    'print("거스름돈:", money - total, "원")',
    'print("최대 구매 수량:", money // price)',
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
const output = document.querySelector('#output')
const status = document.querySelector('#status')
const panel = status.closest('.pane')
const form = document.querySelector('#input-form')
const input = document.querySelector('#input')
const inputLimit = document.querySelector('#input-limit')
const eof = document.querySelector('#eof')
let running = false
let pending

function setStatus(state, label) {
  panel.dataset.state = state
  status.textContent = label
}

function append(text) {
  output.append(document.createTextNode(text))
  output.scrollTop = output.scrollHeight
}

function read(prompt, budget, check) {
  append(prompt)
  setStatus('running', '입력 대기')
  form.hidden = false
  inputLimit.textContent = ''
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
  if (running) return
  running = true
  runButton.disabled = true
  exampleSelect.disabled = true
  output.textContent = ''
  const code = source.value
  setStatus('running', '실행 중')
  try {
    await run(code, { read, write: append })
    setStatus('done', '실행 완료')
  } catch (error) {
    if (error instanceof FFSError) {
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
    running = false
    runButton.disabled = false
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
input.addEventListener('input', () => {
  const overLimit = pending && utf8Size(input.value, pending.budget) > pending.budget
  inputLimit.textContent = overLimit ? '이 줄이 남은 문자열 메모리 한도를 초과합니다.' : ''
})
eof.addEventListener('click', () => finishInput(null))

