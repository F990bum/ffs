import { run, FFSError, utf8Size } from './interpreter.mjs'
import { formatValue } from './numbers.mjs'
import { source, lockSource, resetDiagnostic, showStep, showDiagnostic } from './code-view.mjs'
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
const stepButton = document.querySelector('#step')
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
let resume
let previousValues = new Map()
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
  copy.disabled = clear.disabled = !outputText
}

function append(text) {
  outputText += text
  if (outputText.length > consoleLimit * 2) trimOutput()
  frame ??= requestAnimationFrame(flushOutput)
}

function clearOutput() {
  truncated = false
  outputText = ''
  flushOutput()
}

function updatePrefill() {
  prefill.hidden = tabs[0].ariaSelected !== 'true' || (!stdin.value && !sampleInput())
  prefill.textContent = stdin.value ? '비우기' : '예시 채우기'
  prefill.disabled = !!controller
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

function displayValue(item) {
  if (item.data === undefined) return '미초기화'
  if (item.type !== 'string') return formatValue(item)
  const preview = item.data.slice(0, 120).replace(/[\uD800-\uDBFF]$/, '')
  return JSON.stringify(preview) + (preview.length < item.data.length ? '…' : '')
}

function renderVariables(items, stepping = false) {
  const rows = document.createDocumentFragment()
  const next = new Map()
  let changed
  for (const item of items) {
    const row = document.createElement('tr')
    const old = previousValues.get(item.name)
    if (!old || old.type !== item.type || !Object.is(old.data, item.data)) {
      row.className = 'changed'
      changed = row
    }
    for (const text of [item.name, item.type, displayValue(item)]) {
      row.insertCell().textContent = text
    }
    rows.append(row)
    next.set(item.name, item)
  }
  previousValues = next
  variables.replaceChildren(rows)
  variables.closest('table').hidden = !items.length
  emptyVariables.hidden = !!items.length
  emptyVariables.textContent = controller
    ? '현재 범위에 변수가 없습니다.'
    : '실행하면 변수의 자료형과 값을 볼 수 있어요.'
  document.querySelector('#var-count').textContent = items.length || ''
  if (stepping && changed && !variablePane.hidden) {
    // Keep the updated value below the sticky header without scrolling the whole page.
    const row = changed.getBoundingClientRect()
    const top = variablePane.querySelector('thead th').getBoundingClientRect().bottom
    const bottom = variablePane.getBoundingClientRect().bottom
    if (row.top < top || row.height > bottom - top) variablePane.scrollTop += row.top - top
    else if (row.bottom > bottom) variablePane.scrollTop += row.bottom - bottom
  }
}

function controls() {
  lockSource(!!controller)
  stdin.readOnly = exampleSelect.disabled = !!controller
  stopButton.hidden = !controller
  runButton.hidden = stepButton.hidden = !!controller && !resume
  document.querySelector('#step-label').textContent = resume ? '다음 단계' : '한 단계씩'
  document.querySelector('#run-label').textContent = resume ? '계속' : '실행'
  updatePrefill()
}

function pause(step) {
  flushOutput()
  showStep(step)
  renderVariables(step.variables, true)
  setStatus('paused', step.line + '행 실행 전')
  return new Promise(resolve => {
    resume = resolve
    controls()
  })
}

function reader() {
  // A trailing newline terminates the last answer. A second one adds an empty answer.
  const answers = stdin.value ? stdin.value.replace(/\n$/, '').split('\n') : []
  let index = 0
  return (prompt, budget, check) => {
    append(prompt)
    if (index < answers.length) {
      const line = answers[index++]
      check(utf8Size(line, budget))
      append(line + '\n')
      return line
    }
    flushOutput()
    setStatus('running', '입력 대기')
    form.hidden = false
    input.value = ''
    input.focus()
    return new Promise((resolve, reject) => {
      pending = { resolve, reject, budget, check }
    })
  }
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

function stop() {
  if (!controller) return
  controller.abort()
  pending?.reject(controller.signal.reason)
  resume?.(false)
  pending = resume = undefined
  form.hidden = true
  showStep(null)
}

async function execute(stepping) {
  if (resume) {
    resume(stepping)
    resume = undefined
    showStep(null)
    setStatus('running', '실행 중')
    controls()
    return
  }
  if (controller) return
  controller = new AbortController()
  const { signal } = controller
  const code = source.value
  resetDiagnostic()
  controls()
  idle.hidden = true
  clearOutput()
  renderVariables([])
  if (stepping) switchTab(tabs[1])
  setStatus('running', '실행 중')
  try {
    await run(code, {
      signal,
      read: reader(),
      write: append,
      onStep: stepping ? pause : undefined,
      onFinish: renderVariables,
    })
    setStatus('done', '실행 완료')
  } catch (error) {
    if (signal.aborted) {
      if (idle.hidden) setStatus('idle', '실행 중지됨')
    } else if (error instanceof FFSError) {
      showDiagnostic(error, true)
      const line = code.split('\n')[error.line - 1] ?? ''
      if (outputText && !outputText.endsWith('\n')) append('\n')
      append(error.line + '행 ' + error.column + '열 · ' + error.name + '\n')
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
    controls()
  }
}

setupPrograms(() => {
  stop()
  clearOutput()
  renderVariables([])
  stdin.value = ''
  switchTab(tabs[0])
  idle.hidden = false
  setStatus('idle', '실행 대기')
})
source.addEventListener('input', () => {
  if (previousValues.size) renderVariables([])
  if (idle.hidden) setStatus('idle', '코드 수정됨')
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
runButton.addEventListener('click', () => execute(false))
stepButton.addEventListener('click', () => execute(true))
stopButton.addEventListener('click', stop)
document.addEventListener('keydown', event => {
  if (event.isComposing || document.querySelector('dialog[open]') || pending) return
  const step = event.key === 'F10' && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey
  const start = event.key === 'Enter' && (event.ctrlKey || event.metaKey)
  if (step || start) {
    event.preventDefault()
    if (!event.repeat) execute(step)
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
