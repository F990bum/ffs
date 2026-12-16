import { findMatches, planEdit } from './search.mjs'
import { replaceRange } from './editor.mjs'

export function setupEditTools(source, view) {
  const byId = id => document.getElementById(id)
  const panel = byId('edit-tools')
  const openFind = byId('open-find')
  const position = byId('position')
  const modes = panel.querySelectorAll('[data-mode]')
  const status = byId('tool-status')
  const query = byId('find-text')
  const replacement = byId('replace-text')
  const line = byId('line-number')
  const matchCase = byId('match-case')
  const matchWord = byId('match-word')
  const previous = byId('find-prev')
  const next = byId('find-next')
  const replaceOne = byId('replace-one')
  const replaceAll = byId('replace-all')
  let mode
  let matches = []
  let current = -1
  let anchor = 0
  let editing = false

  function message(text, error = false) {
    status.textContent = text
    status.classList.toggle('error', error)
  }

  function draw() {
    const empty = !matches.length
    previous.disabled = next.disabled = empty
    replaceOne.disabled = replaceAll.disabled = empty || source.readOnly
    if (mode === 'line') {
      message('전체 ' + view.lineCount() + '줄')
    } else if (empty) {
      message(query.value ? '결과 없음' : '', !!query.value)
    } else {
      message((current + 1) + ' / ' + matches.length)
    }
    view.highlight(matches, matches[current])
  }

  function select(index) {
    current = index
    draw()
    if (matches[index]) view.select(matches[index])
  }

  function refresh(reveal = false) {
    if (!mode || editing) return
    matches = mode === 'line' ? [] :
      findMatches(source.value, query.value, matchCase.ariaPressed === 'true', matchWord.ariaPressed === 'true')
    const offset = reveal ? anchor : source.selectionStart
    const index = matches.findIndex(hit => hit.start >= offset)
    current = matches.length ? Math.max(index, 0) : -1
    if (reveal) select(current)
    else draw()
  }

  function close(focus = true) {
    if (!mode) return
    mode = undefined
    panel.hidden = true
    openFind.ariaExpanded = 'false'
    position.ariaExpanded = 'false'
    matches = []
    current = -1
    view.highlight(matches)
    if (focus) source.focus({ preventScroll: true })
  }

  function open(name) {
    const fromEditor = !mode || document.activeElement === source
    const selected = source.value.slice(source.selectionStart, source.selectionEnd)
    view.clearSelections()
    anchor = !fromEditor && matches[current] ? matches[current].start : source.selectionStart
    if (fromEditor && name !== 'line' && selected && !selected.includes('\n')) query.value = selected
    mode = name
    panel.hidden = false
    const jump = name === 'line'
    openFind.ariaExpanded = String(!jump)
    position.ariaExpanded = String(jump)
    for (const button of modes) button.ariaPressed = String(button.dataset.mode === name)
    byId('find-row').hidden = jump
    byId('replace-row').hidden = name !== 'replace'
    byId('line-row').hidden = !jump
    line.value = view.currentLine()
    line.placeholder = '1–' + view.lineCount()
    line.removeAttribute('aria-invalid')
    refresh(true)
    const field = jump ? line : name === 'replace' && matches.length ? replacement : query
    field.focus({ preventScroll: true })
    field.select()
    panel.scrollIntoView({ block: 'nearest' })
  }

  function move(step) {
    if (!matches.length) return
    select((current + step + matches.length) % matches.length)
  }

  function replace(all) {
    if (source.readOnly || !matches.length) return
    const targets = all ? matches : [matches[current]]
    const edit = planEdit(source.value, targets, replacement.value)
    const caret = edit.start + edit.text.length
    editing = true
    try {
      source.focus({ preventScroll: true })
      replaceRange(source, edit.start, edit.end, edit.text, caret)
    } finally {
      editing = false
    }
    anchor = all ? 0 : caret
    refresh(!all)
    if (all || !matches.length) {
      view.select({ start: caret, end: caret })
      message(targets.length + '개 바꿈')
    }
    if (!all && matches.length) {
      replacement.focus({ preventScroll: true })
      replacement.select()
    }
  }

  for (const button of modes) button.addEventListener('click', () => open(button.dataset.mode))
  openFind.addEventListener('click', () => open('find'))
  position.addEventListener('click', () => open('line'))
  byId('close-tools').addEventListener('click', () => close())
  query.addEventListener('input', () => refresh(true))
  for (const option of [matchCase, matchWord]) {
    option.addEventListener('click', () => {
      option.ariaPressed = String(option.ariaPressed !== 'true')
      refresh(true)
      query.focus({ preventScroll: true })
    })
  }
  previous.addEventListener('click', () => move(-1))
  next.addEventListener('click', () => move(1))
  replaceOne.addEventListener('click', () => replace(false))
  replaceAll.addEventListener('click', () => replace(true))
  line.addEventListener('input', () => {
    line.removeAttribute('aria-invalid')
    draw()
  })
  byId('line-row').addEventListener('submit', event => {
    event.preventDefault()
    const value = Number(line.value)
    if (!/^\d+$/.test(line.value.trim()) || value < 1 || value > view.lineCount()) {
      line.setAttribute('aria-invalid', 'true')
      message('1–' + view.lineCount() + '줄 입력', true)
      line.focus()
      line.select()
      return
    }
    close(false)
    view.goToLine(value)
  })

  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing || event.altKey || document.querySelector('dialog[open]')) return
    const inPanel = panel.contains(event.target)
    const inEditor = byId('editor-pane').contains(event.target) || event.target === document.body
    if (!inEditor) return
    const mod = event.ctrlKey || event.metaKey
    const key = event.key.toLowerCase()
    if (mod && !event.shiftKey && ['f', 'h', 'g'].includes(key)) {
      event.preventDefault()
      open({ f: 'find', h: 'replace', g: 'line' }[key])
    } else if (mode && event.key === 'Escape') {
      event.preventDefault()
      close()
    } else if (event.key === 'F3' && query.value) {
      event.preventDefault()
      if (!mode || mode === 'line') open('find')
      else move(event.shiftKey ? -1 : 1)
    } else if (inPanel && event.key === 'Enter' && !mod) {
      if (event.target === query || event.target === replacement) {
        event.preventDefault()
        if (event.target === replacement) replace(false)
        else move(event.shiftKey ? -1 : 1)
      }
    }
  })

  return { refresh, close }
}
