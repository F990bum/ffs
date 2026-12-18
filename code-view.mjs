import { setupCompletion } from './completion.mjs?v=0.2.7'
import { checkCode, cancelCheck } from './worker-client.mjs'
import { enableEditorShortcuts } from './editor.mjs'
import { setupEditTools } from './edit-tools.mjs'
import { setupMultiEdit } from './multi-edit.mjs'
import { highlight } from './highlight.mjs'

export const source = document.querySelector('#source')
const mirror = document.querySelector('#source-highlight')
const gutter = document.querySelector('#gutter')
const cursor = document.querySelector('#cursor-row')
const mark = document.querySelector('#row-mark')
const diagnostic = document.querySelector('#diagnostic')
const position = document.querySelector('#position')
const extraCursors = document.querySelector('#extra-cursors')
const selectionCount = document.querySelector('#selection-count')

let lineHeight
let padding
let lines = []
let starts = [0]
let cursorLine = 1
let cursorNumber
let markedNumber
let marked
let checkTimer

function paintRow() {
  const top = line => padding + (line - 1) * lineHeight - source.scrollTop + 'px'
  cursor.hidden = document.activeElement !== source || source.readOnly || marked?.line === cursorLine
  cursor.style.top = top(cursorLine)
  mark.hidden = !marked
  if (marked) {
    mark.style.top = top(marked.line)
  }
  const current = cursor.hidden ? null : gutter.children[cursorLine - 1]
  if (current !== cursorNumber) {
    cursorNumber?.classList.remove('current')
    cursorNumber = current
    cursorNumber?.classList.add('current')
  }
  const target = marked && gutter.children[marked.line - 1]
  if (target !== markedNumber) {
    markedNumber?.classList.remove('error')
    markedNumber = target
    markedNumber?.classList.add('error')
  }
}

function syncScroll() {
  mirror.scrollTop = source.scrollTop
  mirror.scrollLeft = source.scrollLeft
  gutter.scrollTop = source.scrollTop
  paintRow()
  if (hits.length || selections.length) queuePaint()
}

// Keep the top source line stable when the user changes text metrics.
export function applyTextStyle(fontSize, leading, tracking) {
  const firstRow = source.scrollTop / (lineHeight || 1)
  const nextHeight = Math.round(fontSize * leading / 100)
  const style = document.documentElement.style
  style.setProperty('--font-size', fontSize + 'px')
  style.setProperty('--lh', nextHeight + 'px')
  style.setProperty('--tracking', tracking + 'px')
  source.scrollTop = firstRow * nextHeight
  syncSize()
}

function syncSize() {
  const style = getComputedStyle(source)
  lineHeight = parseFloat(style.lineHeight)
  padding = parseFloat(style.paddingTop)
  mirror.style.right = source.offsetWidth - source.clientWidth + 'px'
  mirror.style.bottom = source.offsetHeight - source.clientHeight + 'px'
  gutter.style.bottom = mirror.style.bottom
  syncScroll()
}

function lineAt(offset) {
  let first = 0
  let last = starts.length
  while (first + 1 < last) {
    const middle = Math.floor((first + last) / 2)
    if (starts[middle] > offset) last = middle
    else first = middle
  }
  return first + 1
}

function cursorPosition() {
  const offset = source.selectionDirection === 'backward' ? source.selectionStart : source.selectionEnd
  cursorLine = lineAt(offset)
  const before = source.value.slice(starts[cursorLine - 1], offset)
  const column = Array.from(cursorLine === 1 ? before.replace(/^\uFEFF/, '') : before).length + 1
  position.textContent = cursorLine + '행 ' + column + '열'
  paintRow()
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
  fragment.append(plainText + '\u200b')
  mirror.replaceChildren(fragment)
  textNodes = undefined
  lines = source.value.split('\n')
  starts = [0]
  for (let i = 1; i < lines.length; i++) starts.push(starts[i - 1] + lines[i - 1].length + 1)
  while (gutter.childElementCount > lines.length) gutter.lastElementChild.remove()
  for (let i = gutter.childElementCount; i < lines.length; i++) {
    const number = document.createElement('span')
    number.textContent = i + 1
    gutter.append(number)
  }
  source.parentElement.style.setProperty('--digits', String(lines.length).length)
  syncSize()
  cursorPosition()
}

// The interpreter counts Unicode code points. Textareas and DOM ranges use UTF-16 offsets.
function offsetAt(line, column) {
  const row = lines[line - 1]
  const skip = line === 1 && row.startsWith('\uFEFF') ? 1 : 0
  const prefix = Array.from(row.slice(skip)).slice(0, column - 1).join('')
  return starts[line - 1] + skip + prefix.length
}

function markToken() {
  CSS.highlights?.delete('ffs-error')
  if (!marked) return
  let offset = offsetAt(marked.line, marked.column)
  const walker = document.createTreeWalker(mirror, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (offset >= node.length) {
      offset -= node.length
      continue
    }
    const range = document.createRange()
    const width = node.data.codePointAt(offset) > 0xffff ? 2 : 1
    range.setStart(node, offset)
    range.setEnd(node, node.parentNode === mirror || offset ? offset + width : node.length)
    if (CSS.highlights) CSS.highlights.set('ffs-error', new Highlight(range))
    marked.range = range
    break
  }
}

function reveal(line, range) {
  const y = (line - 1) * lineHeight + padding
  if (y < source.scrollTop + padding || y + lineHeight > source.scrollTop + source.clientHeight - padding) {
    source.scrollTop = Math.max(0, y - source.clientHeight / 3)
  }
  if (range) {
    const { left, width } = range.getBoundingClientRect()
    const x = left - mirror.getBoundingClientRect().left
    if (x < 8 || x + width > source.clientWidth - 12) {
      const margin = Math.max(8, Math.min(source.clientWidth / 3, source.clientWidth - width - 12))
      source.scrollLeft = Math.max(0, mirror.scrollLeft + x - margin)
    }
  }
  syncScroll()
}

export function lockSource(locked) {
  source.readOnly = locked
  if (locked) { multi.clear(); closeCompletion() }
  tools.refresh()
  paintRow()
}

export function resetDiagnostic() {
  clearTimeout(checkTimer)
  cancelCheck()
  diagnostic.hidden = true
  marked = undefined
  markToken()
  paintRow()
}

export function showDiagnostic(error, revealLine = false) {
  marked = { line: error.line, column: error.column }
  markToken()
  diagnostic.textContent = error.line + '행 ' + error.column + '열 · ' + error.name + ' · ' + error.message
  diagnostic.hidden = false
  if (revealLine) reveal(error.line, marked.range)
  else paintRow()
}

function checkSource() {
  if (!source.readOnly) checkCode(source.value, showDiagnostic)
}

export function replaceCode(code) {
  closeCompletion()
  multi.reset()
  tools.close(false)
  resetDiagnostic()
  source.value = code
  source.setSelectionRange(0, 0)
  source.scrollTop = 0
  source.scrollLeft = 0
  updateHighlight()
  checkTimer = setTimeout(checkSource, 350)
}

diagnostic.addEventListener('click', () => {
  if (!marked) return
  const { line, column } = marked
  const start = offsetAt(line, column)
  source.focus({ preventScroll: true })
  source.setSelectionRange(start, start)
  source.scrollIntoView({ block: 'nearest' })
  reveal(line, marked.range)
  cursorPosition()
})

gutter.addEventListener('mousedown', event => event.preventDefault())
gutter.addEventListener('click', event => {
  if (event.target === gutter) return
  multi.clear()
  const line = Number(event.target.textContent)
  const anchorOffset = source.selectionDirection === 'backward'
    ? Math.max(source.selectionStart, source.selectionEnd - 1)
    : source.selectionStart
  const anchor = event.shiftKey ? lineAt(anchorOffset) : line
  const from = starts[Math.min(line, anchor) - 1]
  const to = starts[Math.max(line, anchor)] ?? source.value.length
  source.focus({ preventScroll: true })
  source.setSelectionRange(from, to, line <= anchor ? 'backward' : 'forward')
  cursorPosition()
})
gutter.addEventListener('wheel', event => {
  if (event.ctrlKey || !event.deltaY) return
  const unit = [1, lineHeight, source.clientHeight][event.deltaMode]
  const old = source.scrollTop
  source.scrollTop += event.deltaY * unit
  if (old !== source.scrollTop) event.preventDefault()
}, { passive: false })

// Map textarea offsets to the text nodes of the syntax-coloured mirror.
// Build the index only when a search or multiple selection needs it.
let textNodes
let hits = []
let activeHit
let selections = []
let pendingPaint = false

function rangeFor({ start, end }) {
  if (!textNodes) {
    const walker = document.createTreeWalker(mirror, NodeFilter.SHOW_TEXT)
    textNodes = []
    let offset = 0
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      textNodes.push({ node, offset })
      offset += node.length
    }
  }
  function at(index) {
    let low = 0
    let high = textNodes.length
    while (low + 1 < high) {
      const mid = (low + high) >> 1
      if (textNodes[mid].offset > index) high = mid
      else low = mid
    }
    const { node, offset } = textNodes[low]
    return [node, index - offset]
  }
  const range = document.createRange()
  range.setStart(...at(start))
  range.setEnd(...at(end))
  return range
}

function queuePaint() {
  if (pendingPaint) return
  pendingPaint = true
  requestAnimationFrame(() => {
    pendingPaint = false
    const from = starts[Math.max(0, Math.floor(source.scrollTop / lineHeight) - 2)] ?? 0
    const to = starts[Math.ceil((source.scrollTop + source.clientHeight) / lineHeight) + 2] ?? Infinity
    const visible = range => range.end >= from && range.start < to
    function mark(name, ranges) {
      if (!CSS.highlights) return
      if (!ranges.length) return CSS.highlights.delete(name)
      const layer = new Highlight()
      for (const r of ranges) {
        if (visible(r) && r.start !== r.end) layer.add(rangeFor(r))
      }
      CSS.highlights.set(name, layer)
    }
    mark('ffs-match', hits)
    mark('ffs-current', activeHit ? [activeHit] : [])
    mark('ffs-selection', selections)
    const fragment = document.createDocumentFragment()
    if (selections.length) {
      const box = extraCursors.getBoundingClientRect()
      for (const caret of selections.slice(0, -1)) {
        if (!visible(caret) || caret.start !== caret.end) continue
        const rect = rangeFor(caret).getBoundingClientRect()
        const cursor = document.createElement('i')
        cursor.style.left = rect.left - box.left + 'px'
        cursor.style.top = rect.top - box.top + 'px'
        cursor.style.height = rect.height + 'px'
        fragment.append(cursor)
      }
    }
    extraCursors.replaceChildren(fragment)
  })
}

function selectRange(range) {
  source.setSelectionRange(range.start, range.end)
  reveal(lineAt(range.start), rangeFor(range))
  cursorPosition()
}

const multi = setupMultiEdit(source, {
  select: selectRange,
  closeTools: () => tools.close(false),
  show(ranges) {
    selections = ranges
    selectionCount.hidden = !ranges.length
    selectionCount.textContent = ranges.length + (ranges[0]?.start === ranges[0]?.end ? '개 커서' : '개 선택')
    queuePaint()
  },
})

const tools = setupEditTools(source, {
  select: selectRange,
  clearSelections: multi.clear,
  goToLine,
  currentLine: () => cursorLine,
  lineCount: () => lines.length,
  highlight(ranges, current) {
    hits = ranges
    activeHit = current
    queuePaint()
  },
})

export function goToLine(line) {
  if (!Number.isInteger(line) || line < 1 || line > lines.length) return
  multi.clear()
  source.focus({ preventScroll: true })
  source.setSelectionRange(starts[line - 1], starts[line - 1])
  source.scrollLeft = 0
  reveal(line)
  source.scrollIntoView({ block: 'nearest' })
  cursorPosition()
}

enableEditorShortcuts(source)
source.addEventListener('scroll', syncScroll)
source.addEventListener('input', event => {
  resetDiagnostic()
  updateHighlight()
  tools.refresh()
  if (!event.isComposing) checkTimer = setTimeout(checkSource, 350)
})
source.addEventListener('compositionend', () => {
  clearTimeout(checkTimer)
  checkTimer = setTimeout(checkSource, 350)
})
source.addEventListener('focus', cursorPosition)
source.addEventListener('blur', paintRow)
document.addEventListener('selectionchange', () => {
  if (document.activeElement === source) cursorPosition()
})
new ResizeObserver(syncSize).observe(source)

const closeCompletion = setupCompletion(source, rangeFor, () => selections.length > 0)
