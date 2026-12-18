import { scanLine, types, builtins } from './lexer.mjs'
import { wordAt } from './search.mjs'
import { replaceRange } from './editor.mjs'

function context(text) {
  const scopes = [new Set()]
  let loop = false
  let rules = true
  let firstKind
  let statement
  const lines = text.split('\n')
  for (const [i, line] of lines.entries()) {
    firstKind = undefined
    statement = []
    const { tokens } = scanLine(line)
    for (const { kind, value } of tokens) {
      if (kind === 'space' || kind === 'comment') continue
      if (kind === '{') {
        scopes.push(new Set())
        if (!loop && ['rep', 'repeat'].includes(statement[0])) loop = scopes.length
        firstKind = undefined
        statement = []
      } else if (kind === '}') {
        if (loop === scopes.length) loop = false
        if (scopes.length > 1) scopes.pop()
        firstKind = '}'
        statement = ['}']
      } else {
        if (!statement.length) {
          firstKind = kind
          if (kind !== 'rule') rules = false
        }
        if (i < lines.length - 1 && statement.length === 1) {
          const explicit = ['make', 'set'].includes(firstKind) && kind === 'identifier'
          const implicit = firstKind === 'identifier' && kind === 'is'
          if (explicit || implicit) scopes.at(-1).add(explicit ? value : statement[0])
        }
        statement.push(value)
      }
    }
  }
  return { scopes, firstKind, statement, loop, rules }
}

export function suggestions(text, caret, manual = false) {
  const word = wordAt(text, caret)
  const start = word?.start ?? caret
  const end = word?.end ?? caret
  const prefix = text.slice(start, caret)
  if (!manual && (!prefix || end !== caret)) return []
  const before = text.slice(0, start)
  const { mode } = scanLine(before.slice(before.lastIndexOf('\n') + 1))
  if (mode !== 'code' && mode !== 'expression') return []
  const { scopes, firstKind, statement: s, loop, rules } = context(before)
  const first = s[0], last = s.at(-1)
  const options = new Map()
  function add(names, label) {
    for (const name of names) {
      if (!name.startsWith(prefix) || options.has(name)) continue
      const call = label === '함수'
      const parens = call && !/^[ \t]*\(/.test(text.slice(end))
      const insert = name + (parens ? '()' : '')
      if (!manual && insert === prefix) continue
      options.set(name, { name, label, start, end, insert, cursor: start + name.length + Number(parens) })
    }
  }
  const keywords = (...words) => add(words, '키워드')
  function variables() {
    for (let i = scopes.length - 1; i >= 0; i--) add(scopes[i], '변수')
  }
  if (!s.length) {
    keywords('make', 'set', 'if', 'repeat', 'rep')
    add(['print', 'settype'], '함수')
    if (rules) keywords('rule')
    if (loop) keywords('break', 'continue')
    keywords('elif', 'else')
    variables()
  } else if (firstKind === 'identifier' && s.length === 1) keywords('is')
  else if (last === '}') keywords('elif', 'else')
  else if (last === 'else') keywords('if')
  else if (last === 'then') keywords('run')
  else if (first === 'rule') {
    if (s.length === 1) keywords('overflow', 'memorylimit')
    if (s.length === 2 && last === 'overflow') keywords('promote', 'error', 'wrap')
    if (s.length === 3 && s[1] === 'memorylimit') keywords('B', 'KiB', 'MiB')
  } else if (last === 'type' || (first === 'settype' && last === ',')) {
    add(types, '자료형')
  } else if (first === 'make' && !s.includes('set')) {
    if (s.length === 2) keywords('set', 'type')
    if (s.length === 4) keywords('set')
  } else if ((first === 'set' && s.length === 1) ||
             (last === '(' && ['valueof', 'settype'].includes(s.at(-2)))) {
    variables()
  } else {
    if (first === 'set' && s.length === 2) keywords('to', 'type')
    if (first === 'set' && s[2] === 'type' && s.length === 4) keywords('to')
    if (['repeat', 'rep'].includes(first) && s.length > 1) keywords('times')
    if (s.includes('if') || s.includes('elif')) keywords('then')
    if (['make', 'set'].includes(first) && !s.includes('type') && s.length > 3) keywords('type')
    variables()
    add([...builtins].filter(name => !['print', 'settype'].includes(name)), '함수')
    add(types, '함수')
    add(['true', 'false'], '논리값')
    keywords('and', 'or')
  }
  return [...options.values()]
}

export function setupCompletion(source, rangeFor, multiple) {
  const list = document.getElementById('suggestions')
  let items = [], index = 0, caret, composing = false, applying = false
  function close() {
    items = []
    list.hidden = true
    source.removeAttribute('aria-activedescendant')
  }
  function select(i) {
    list.children[index].ariaSelected = 'false'
    index = (i + items.length) % items.length
    const row = list.children[index]
    row.ariaSelected = 'true'
    source.setAttribute('aria-activedescendant', row.id)
    if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop
    else if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight)
      list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight
  }
  function position() {
    if (!items.length) return
    const box = source.parentElement.getBoundingClientRect()
    const rect = rangeFor({ start: caret, end: caret }).getBoundingClientRect()
    const above = rect.top - box.top - 4
    const below = box.bottom - rect.bottom - 4
    const flip = below < Math.min(200, list.scrollHeight + 2) && above > below
    list.style.maxHeight = Math.min(200, flip ? above : below) + 'px'
    list.style.left = Math.max(0, Math.min(rect.left - box.left, box.width - list.offsetWidth)) + 'px'
    list.style.top = (flip ? above - list.offsetHeight : box.height - below) + 'px'
    select(index)
  }
  function show(manual = false) {
    close()
    caret = source.selectionStart
    if (source.readOnly || composing || multiple() || source.selectionEnd !== caret ||
        document.activeElement !== source) return
    items = suggestions(source.value, caret, manual)
    if (!items.length) return
    list.replaceChildren(...items.map(({ name, label }, i) => {
      const row = document.createElement('div')
      row.id = 'suggestion-' + i
      row.role = 'option'
      row.ariaSelected = 'false'
      const text = document.createElement('span')
      text.textContent = name + (label === '함수' ? '()' : '')
      const info = document.createElement('small')
      info.textContent = label
      row.append(text, info)
      row.addEventListener('click', () => accept(i))
      return row
    }))
    index = 0
    list.hidden = false
    list.scrollTop = 0
    position()
  }
  function accept(i) {
    if (!items[i] || source.readOnly || source.selectionStart !== caret || source.selectionEnd !== caret) return close()
    const { start, end, insert, cursor } = items[i]
    close()
    applying = true
    try { replaceRange(source, start, end, insert, cursor) }
    finally { applying = false }
  }
  list.addEventListener('mousedown', e => e.preventDefault())
  source.addEventListener('keydown', e => {
    if (e.isComposing || composing || e.keyCode === 229 || e.defaultPrevented) return
    if ((e.ctrlKey || e.metaKey) && e.key === ' ' && !e.altKey && !e.shiftKey) {
      e.preventDefault()
      show(true)
      return
    }
    if (!items.length || ['Control', 'Meta', 'Shift', 'Alt'].includes(e.key)) return
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return close()
    if (!['ArrowDown', 'ArrowUp', 'Escape', 'Enter', 'Tab'].includes(e.key)) return close()
    e.preventDefault()
    if (e.key === 'Escape') close()
    else if (e.key === 'Enter' || e.key === 'Tab') accept(index)
    else select(index + (e.key === 'ArrowDown' ? 1 : -1))
  })
  source.addEventListener('input', e => {
    if (!applying && !e.isComposing && ['insertText', 'deleteContentBackward', 'insertCompositionText'].includes(e.inputType)) show()
    else close()
  })
  source.addEventListener('compositionstart', () => { composing = true; close() })
  source.addEventListener('compositionend', () => { composing = false; show() })
  for (const event of ['blur', 'pointerdown', 'scroll']) source.addEventListener(event, close)
  document.addEventListener('selectionchange', () => {
    if (items.length && (source.selectionStart !== caret || source.selectionEnd !== caret)) close()
  })
  new ResizeObserver(position).observe(source)
  return close
}
