import { scanLine } from './lexer.mjs'

// Keep edits in the textarea's native undo history where supported.
export function replaceRange(editor, from, to, text, start, end = start) {
  const direction = editor.selectionDirection
  editor.setSelectionRange(from, to)
  const command = text ? 'insertText' : 'delete'
  const native = document.execCommand?.(command, false, text)
  if (!native) {
    editor.setRangeText(text, from, to)
    editor.dispatchEvent(new Event('input', { bubbles: true }))
  }
  editor.setSelectionRange(start, end, direction)
  return native
}

function lineStart(text, position) {
  return position ? text.lastIndexOf('\n', position - 1) + 1 : 0
}

function lineEnd(text, position) {
  const newline = text.indexOf('\n', position)
  return newline < 0 ? text.length : newline
}

function selectedLines(editor) {
  const { value, selectionStart: start, selectionEnd: end } = editor
  // A selection ending at column zero excludes that last line.
  const from = lineStart(value, start)
  const to = lineEnd(value, Math.max(start, end - 1))
  return { value, start, end, from, to, block: value.slice(from, to) }
}

const pairs = new Map([['(', ')'], ['{', '}'], ['"', '"']])

function contextBefore(text, caret) {
  const prefix = text.slice(lineStart(text, caret), caret)
  const { tokens, mode } = scanLine(prefix)
  let depth = 0
  for (const token of tokens) {
    if (token.kind === '(') depth++
    if (token.kind === ')' && depth > 0) depth--
  }
  const escaped = (prefix.match(/\\+$/)?.[0].length ?? 0) % 2 === 1
  return { prefix, mode, depth, escaped, last: tokens.at(-1)?.kind }
}

function indentBlock(event, editor, start, end) {
  const { value } = editor
  const { prefix, mode, last } = contextBefore(value, start)
  if (mode !== 'code' && mode !== 'comment') return
  const indent = prefix.match(/^[ \t]*/)[0]
  const opening = last === '{'
  if (!indent && !opening) return
  const nextLine = '\n' + indent + (opening ? '    ' : '')
  const suffix = opening && value[end] === '}' ? '\n' + indent : ''
  event.preventDefault()
  replaceRange(editor, start, end, nextLine + suffix, start + nextLine.length)
}

function handlePair(event) {
  if (event.defaultPrevented || !event.cancelable || event.isComposing || event.currentTarget.readOnly) return
  const editor = event.currentTarget
  const { value, selectionStart: start, selectionEnd: end } = editor
  const key = event.data
  if (event.inputType === 'insertLineBreak') return indentBlock(event, editor, start, end)
  if (event.inputType === 'deleteContentBackward') {
    const left = value[start - 1]
    if (start !== end || !pairs.has(left) || pairs.get(left) !== value[start]) return
    const { mode } = contextBefore(value, start - 1)
    if (mode === 'comment' || mode === 'string' || (mode === 'format' && left !== '{')) return
    event.preventDefault()
    replaceRange(editor, start - 1, start + 1, '', start - 1)
    return
  }

  if (event.inputType !== 'insertText' || !['(', ')', '"', '{', '}'].includes(key)) return
  const { mode, depth, escaped } = contextBefore(value, start)
  if (mode === 'comment' || escaped) return
  const inText = mode === 'string' || mode === 'format'
  const closing = (key === '"' && inText) || (key === ')' && !inText && depth > 0) ||
    (key === '}' && mode !== 'string')
  if (start === end && closing && value[start] === key) {
    event.preventDefault()
    editor.setSelectionRange(start + 1, start + 1)
    return
  }
  if (!pairs.has(key) || (inText && !(mode === 'format' && key === '{'))) return
  event.preventDefault()
  const pair = key + value.slice(start, end) + pairs.get(key)
  replaceRange(editor, start, end, pair, start + 1, end + 1)
}

function toggleComments(editor) {
  const { start, end, from, to, block } = selectedLines(editor)
  const lines = block.split('\n')
  const uncomment = lines.every(line => /^[ \t]*#/.test(line))
  let newStart = start
  let newEnd = end
  let offset = from
  const edited = lines.map(line => {
    const indent = line.match(/^[ \t]*/)[0].length
    const marker = line[indent + 1] === ' ' ? '# ' : '#'
    const position = offset + indent
    const delta = uncomment ? -marker.length : 2
    if (start >= position) newStart += Math.max(delta, position - start)
    if (end >= position) newEnd += Math.max(delta, position - end)
    offset += line.length + 1
    const content = uncomment ? line.slice(indent + marker.length) : '# ' + line.slice(indent)
    return line.slice(0, indent) + content
  })
  replaceRange(editor, from, to, edited.join('\n'), newStart, newEnd)
}

function shiftLines(editor, up, copy) {
  const { value, start, end, from, to, block } = selectedLines(editor)
  if (copy) {
    const offset = up ? 0 : block.length + 1
    const position = up ? from : to
    const duplicate = up ? block + '\n' : '\n' + block
    replaceRange(editor, position, position, duplicate, start + offset, end + offset)
    return
  }
  if (up) {
    if (from === 0) return
    const before = lineStart(value, from - 1)
    const previous = value.slice(before, from - 1)
    const offset = from - before
    replaceRange(editor, before, to, block + '\n' + previous, start - offset, end - offset)
  } else {
    if (to === value.length) return
    const after = lineEnd(value, to + 1)
    const next = value.slice(to + 1, after)
    const offset = after - to
    replaceRange(editor, from, after, next + '\n' + block, start + offset, end + offset)
  }
}

export function enableEditorShortcuts(editor) {
  editor.addEventListener('beforeinput', handlePair)
  editor.addEventListener('keydown', event => {
    if (event.isComposing || event.defaultPrevented || editor.readOnly) return
    const modifier = event.ctrlKey || event.metaKey
    if (event.altKey && !modifier && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault()
      shiftLines(editor, event.key === 'ArrowUp', event.shiftKey)
    } else if (modifier && !event.altKey && event.key === '/') {
      event.preventDefault()
      toggleComments(editor)
    }
  })
}
