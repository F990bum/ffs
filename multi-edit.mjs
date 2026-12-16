import { replaceRange } from './editor.mjs'
import { wordAt, selectNext, planEdit } from './search.mjs'

export function setupMultiEdit(source, view) {
  let ranges = []
  let whole = false
  let applying = false
  let composition
  let batch

  function clear() {
    if (!ranges.length) return
    ranges = []
    composition = undefined
    view.show([])
  }

  function synced() {
    const active = ranges.at(-1)
    return active && source.selectionStart === active.start && source.selectionEnd === active.end
  }

  function add() {
    view.closeTools()
    if (!synced() || source.selectionStart === source.selectionEnd) clear()
    if (!ranges.length) {
      const { selectionStart: start, selectionEnd: end } = source
      whole = start === end
      const first = whole ? wordAt(source.value, start) : { start, end }
      if (!first) return
      ranges = [first]
      if (whole) {
        view.select(first)
        return
      }
    }
    const next = selectNext(source.value, ranges, whole)
    if (!next) return
    ranges.push(next)
    view.select(next)
    view.show(ranges)
  }

  // Browsers record each disjoint insertion as its own native undo step.
  // Group successive keystrokes while the same set of carets is active.
  function replay(redo) {
    if (!batch || batch.undone !== redo || source.readOnly ||
        source.value !== (redo ? batch.before : batch.after)) return false
    const target = redo ? batch.after : batch.before
    clear()
    applying = true
    try {
      for (let i = 0; i < batch.steps; i++) {
        if (!document.execCommand(redo ? 'redo' : 'undo') || source.value === target) break
      }
    } finally {
      applying = false
    }
    if (source.value === target) {
      batch.undone = !redo
      view.select(redo ? batch.end : batch.start)
    } else batch = undefined
    return true
  }

  function apply(text, targets = ranges, original = source.value) {
    const edit = planEdit(original, targets, text)
    // After IME composition the native control already contains the primary edit.
    edit.end += source.value.length - original.length
    const active = edit.cursors.at(-1)
    const continuing = batch?.carets === ranges && !batch.undone && batch.after === original
    const hasComposition = original !== source.value
    let native
    applying = true
    try {
      native = replaceRange(source, edit.start, edit.end, edit.text, active.start)
    } finally {
      applying = false
    }
    const start = ranges.at(-1)
    ranges = edit.cursors.length > 1 ? edit.cursors : []
    if (native && !hasComposition) {
      if (!continuing) batch = { before: original, start, steps: 0, undone: false }
      batch.steps++
      batch.after = source.value
      batch.end = active
      batch.carets = ranges
    } else batch = undefined
    view.show(ranges)
    view.select(active)
  }

  source.addEventListener('pointerdown', clear)
  source.addEventListener('blur', clear)
  source.addEventListener('keydown', event => {
    if (event.isComposing || event.defaultPrevented || composition) return
    const modifier = event.ctrlKey || event.metaKey
    const key = event.key.toLowerCase()
    if (modifier && !event.altKey && (key === 'z' || key === 'y') && replay(key === 'y' || event.shiftKey)) {
      event.preventDefault()
      return
    }
    if (modifier && !event.altKey && !event.shiftKey && key === 'd') {
      event.preventDefault()
      if (!source.readOnly) add()
      return
    }
    if (event.key === 'Escape' && ranges.length) {
      event.preventDefault()
      clear()
    } else if (/^(Arrow|Home|End|Page)/.test(event.key) ||
        (modifier && !['Control', 'Meta', 'Shift', 'c', 'v', 'x'].includes(event.key))) {
      clear()
    }
  })
  document.addEventListener('selectionchange', () => {
    if (ranges.length && !applying && !composition && !synced()) clear()
  })
  source.addEventListener('input', event => {
    if (!applying) batch = undefined
    if (!applying && !composition && !event.isComposing) clear()
  })
  source.addEventListener('beforeinput', event => {
    if (applying || composition || event.isComposing || source.readOnly || ranges.length < 2) return
    if (!synced() || !event.cancelable) return clear()
    const type = event.inputType
    if (type === 'insertText' || type === 'insertLineBreak') {
      event.preventDefault()
      apply(type === 'insertLineBreak' ? '\n' : event.data ?? '')
    } else if (type === 'deleteContentBackward' || type === 'deleteContentForward') {
      event.preventDefault()
      const text = source.value
      const backward = type === 'deleteContentBackward'
      const targets = ranges.map(({ start, end }) => {
        if (start === end) {
          if (backward && start > 0) start -= text.codePointAt(start - 2) > 0xffff ? 2 : 1
          if (!backward && end < text.length) end += text.codePointAt(end) > 0xffff ? 2 : 1
        }
        return { start, end }
      })
      if (targets.some(r => r.start !== r.end)) apply('', targets)
    } else clear()
  })
  source.addEventListener('paste', event => {
    if (ranges.length < 2 || !synced() || source.readOnly || !event.clipboardData) return
    const text = event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n')
    event.preventDefault()
    if (text) apply(text)
  })
  for (const type of ['cut', 'copy']) {
    source.addEventListener(type, event => {
      if (ranges.length < 2 || !synced() || !event.clipboardData || source.selectionStart === source.selectionEnd) return
      event.preventDefault()
      const parts = ranges.toSorted((a, b) => a.start - b.start).map(r => source.value.slice(r.start, r.end))
      event.clipboardData.setData('text/plain', parts.join('\n'))
      if (type === 'cut' && !source.readOnly) apply('')
    })
  }
  source.addEventListener('compositionstart', () => {
    if (ranges.length > 1 && synced()) composition = source.value
  })
  source.addEventListener('compositionend', () => {
    if (composition === undefined) return
    const original = composition
    composition = undefined
    const { start, end } = ranges.at(-1)
    if (source.value === original) return
    const inserted = source.value.slice(start, end + source.value.length - original.length)
    if (source.value !== original.slice(0, start) + inserted + original.slice(end)) return clear()
    apply(inserted, ranges, original)
  })
  return { clear, reset() { clear(); batch = undefined } }
}
