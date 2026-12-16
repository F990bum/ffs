import { utf8Size } from './interpreter.mjs'
import { consoleLimit, inputLines } from './session.mjs'
import { startRun } from './worker-client.mjs'
import { source, lockSource, goToLine, resetDiagnostic, showDiagnostic } from './code-view.mjs'
import { notify, sampleInput, setupPrograms } from './programs.mjs'

const stdin = document.querySelector('#stdin')
const prefill = document.querySelector('#prefill')
const tabs = [...document.querySelectorAll('[role="tab"]')]
const variables = document.querySelector('#variables')
const variablePane = document.querySelector('#variables-pane')
const emptyVariables = document.querySelector('#empty-variables')
const idle = document.querySelector('#idle')
const copy = document.querySelector('#copy-output')
const clear = document.querySelector('#clear-output')
const openFile = document.querySelector('#open-file')
const exampleSelect = document.querySelector('#examples')
const runButton = document.querySelector('#run')
const stopButton = document.querySelector('#stop')
const output = document.querySelector('#output')
const logText = output.querySelector('span')
const status = document.querySelector('#status')
const panel = status.closest('.pane')
const form = document.querySelector('#input-form')
const input = document.querySelector('#input')
const eof = document.querySelector('#eof')
const variableCount = document.querySelector('#var-count')
const inputCount = document.querySelector('#input-count')
let job
let inputBudget
let outputText = ''
let truncated = false
const rows = new Map()

function setStatus(state, label) {
  panel.dataset.state = state
  status.textContent = label
}

// Follow the latest prompt as the console or its text resizes, unless the
// reader has scrolled up to inspect earlier output.
let followOutput = true
output.addEventListener('scroll', () => {
  followOutput = output.scrollHeight - output.scrollTop - output.clientHeight < 30
})
const logObserver = new ResizeObserver(() => {
  if (followOutput) output.scrollTop = output.scrollHeight
})
logObserver.observe(output)
logObserver.observe(logText)

function updateOutput(text, reset = false, clipped = false) {
  if (!reset && !text) return
  if (reset) followOutput = true
  outputText = reset || clipped ? text : outputText + text
  truncated = clipped || (!reset && truncated) || outputText.length > consoleLimit
  if (outputText.length > consoleLimit) {
    outputText = outputText.slice(-consoleLimit).replace(/^[\uDC00-\uDFFF]/, '')
  }
  logText.textContent = (truncated ? '… 이전 출력 생략 …\n' : '') + outputText
  if (followOutput) output.scrollTop = output.scrollHeight
  copy.disabled = clear.disabled = !outputText
}

function clearOutput() {
  updateOutput('', true)
}

function updatePrefill() {
  inputCount.textContent = inputLines(stdin.value).length || ''
  prefill.hidden = tabs[0].ariaSelected !== 'true' || (!stdin.value && !sampleInput())
  prefill.textContent = stdin.value ? '비우기' : '예시 채우기'
  prefill.disabled = !!job
}

function switchTab(tab) {
  for (const item of tabs) {
    const selected = item === tab
    item.ariaSelected = String(selected)
    item.tabIndex = selected ? 0 : -1
    document.getElementById(item.getAttribute('aria-controls')).hidden = !selected
  }
  updatePrefill()
}

function createRow(item) {
  const row = variables.insertRow()
  const name = row.insertCell()
  name.textContent = item.name
  if (item.depth) {
    const scope = document.createElement('small')
    scope.textContent = '지역'
    name.append(scope)
  }
  const type = row.insertCell()
  const value = row.insertCell()
  const jump = document.createElement('button')
  jump.type = 'button'
  jump.textContent = item.line + '행'
  jump.title = item.name + ' 선언으로 이동'
  jump.addEventListener('click', () => goToLine(item.line))
  row.insertCell().append(jump)
  return { row, type, value }
}

function renderVariables(items, state) {
  const active = new Set()
  let changed
  for (const item of items) {
    const key = item.line + ':' + item.name
    active.add(key)
    const previous = rows.get(key)
    const entry = previous ?? createRow(item)
    if (!previous) rows.set(key, entry)
    const updated = entry.type.textContent !== item.type || entry.value.textContent !== item.text
    if (updated) {
      entry.type.textContent = item.type
      entry.value.textContent = item.text
      changed = entry.row
    }
    entry.row.classList.toggle('changed', updated && (state === 'running' || state === 'input'))
  }
  for (const [key, entry] of rows) {
    if (active.has(key)) continue
    entry.row.remove()
    rows.delete(key)
  }
  variables.closest('table').hidden = !items.length
  emptyVariables.hidden = !!items.length
  emptyVariables.textContent = !state ? '실행하면 변수의 자료형과 값을 볼 수 있어요.'
    : state === 'done' ? '남아 있는 전역 변수가 없습니다.' : '현재 범위에 변수가 없습니다.'
  variableCount.textContent = items.length || ''
  if (changed && state === 'input' && !variablePane.hidden) {
    const bottom = variablePane.getBoundingClientRect().bottom
    const row = changed.getBoundingClientRect()
    if (row.bottom > bottom) variablePane.scrollTop += row.bottom - bottom
  }
}

function controls(running) {
  lockSource(running)
  stdin.readOnly = exampleSelect.disabled = openFile.disabled = running
  stopButton.hidden = !running
  runButton.hidden = running
  stopButton.disabled = false
  form.hidden = true
  inputBudget = undefined
  input.value = ''
  updatePrefill()
}

function finishInput(line) {
  if (!job || form.hidden) return
  form.hidden = true
  input.value = ''
  inputBudget = undefined
  setStatus('running', '실행 중')
  job.answer(line)
}

function receive({ type, text, truncated, variables, error, budget }) {
  updateOutput(text, false, truncated)
  if (variables) renderVariables(variables, type)
  if (type === 'running') return
  if (type === 'input') {
    inputBudget = budget
    form.hidden = false
    setStatus('running', '입력 대기')
    input.focus()
    return
  }

  job = undefined
  controls(false)
  if (type === 'done') {
    setStatus('done', '실행 완료')
  } else if (type === 'stopped') {
    setStatus('idle', '실행 중지됨')
  } else if (error) {
    showDiagnostic(error, true)
    const line = source.value.split('\n')[error.line - 1] ?? ''
    const newline = outputText && !outputText.endsWith('\n') ? '\n' : ''
    updateOutput(newline + error.line + '행 ' + error.column + '열 · ' + error.name + '\n' +
      line + '\n' + error.message + '\n')
    setStatus('error', error.phase === 'compile' ? '코드 검사 오류' : '실행 오류')
  } else {
    updateOutput('\n실행 환경에 문제가 생겼습니다. 페이지를 새로고침하고 다시 실행하세요.\n')
    setStatus('error', '실행 오류')
  }
}

function execute() {
  if (job) return
  resetDiagnostic()
  idle.hidden = true
  clearOutput()
  renderVariables([], 'running')
  switchTab(tabs[1])
  setStatus('running', '실행 중')
  try {
    job = startRun(source.value, stdin.value, receive)
    controls(true)
  } catch (error) {
    console.error(error)
    receive({ type: 'failed' })
  }
}

setupPrograms(() => {
  job?.close()
  job = undefined
  controls(false)
  clearOutput()
  renderVariables([])
  stdin.value = ''
  switchTab(tabs[0])
  idle.hidden = false
  setStatus('idle', '실행 대기')
})
source.addEventListener('input', () => {
  if (idle.hidden) {
    renderVariables([])
    setStatus('idle', '코드 수정됨')
  }
  updatePrefill()
})
for (const tab of tabs) {
  tab.addEventListener('click', () => switchTab(tab))
  tab.addEventListener('keydown', event => {
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const other = tabs.find(item => item !== tab)
    const next = event.key === 'Home' ? tabs[0] : event.key === 'End' ? tabs[1] : other
    switchTab(next)
    next.focus()
  })
}
stdin.addEventListener('input', updatePrefill)
prefill.addEventListener('click', () => {
  stdin.value = stdin.value ? '' : sampleInput() ?? ''
  updatePrefill()
  stdin.focus()
})
clear.addEventListener('click', clearOutput)
copy.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(output.textContent)
    notify('콘솔 출력을 복사했습니다.')
  } catch {
    window.getSelection().selectAllChildren(output)
    notify('선택된 출력을 직접 복사하세요.')
  }
})
runButton.addEventListener('click', execute)
stopButton.addEventListener('click', () => {
  if (!job) return
  form.hidden = true
  stopButton.disabled = true
  setStatus('running', '중지 중')
  job.stop()
})
document.addEventListener('keydown', event => {
  if (event.isComposing || document.querySelector('dialog[open]') || !form.hidden) return
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault()
    if (!event.repeat) execute()
  }
})
form.addEventListener('submit', event => {
  event.preventDefault()
  finishInput(input.value)
})
input.addEventListener('input', event => {
  if (event.isComposing || form.hidden) return
  if (utf8Size(input.value, inputBudget) > inputBudget) finishInput(input.value)
})
eof.addEventListener('click', () => finishInput(null))
