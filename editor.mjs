// Keep edits in the textarea's native undo history where supported.
function replaceRange(editor, from, to, text, start, end = start) {
  const direction = editor.selectionDirection
  editor.setSelectionRange(from, to)
  const command = text ? 'insertText' : 'delete'
  if (!document.execCommand?.(command, false, text)) {
    editor.setRangeText(text, from, to)
    editor.dispatchEvent(new Event('input', { bubbles: true }))
  }
  editor.setSelectionRange(start, end, direction)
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

function contextBefore(text, caret) {
  let inString = false
  let escaped = false
  let depth = 0
  for (let i = lineStart(text, caret); i < caret; i++) {
    const char = text[i]
    if (escaped) escaped = false
    else if (inString && char === '\\') escaped = true
    else if (char === '"') inString = !inString
    else if (!inString && char === '#') return { inComment: true }
    else if (!inString && char === '(') depth++
    else if (!inString && char === ')' && depth > 0) depth--
  }
  return { inString, escaped, depth }
}

function handlePair(event) {
  if (!event.cancelable || event.isComposing) return
  const editor = event.currentTarget
  const { value, selectionStart: start, selectionEnd: end } = editor
  const backspace = event.inputType === 'deleteContentBackward'
  const key = event.data
  if (backspace) {
    if (start !== end || !start || !['()', '""'].includes(value.slice(start - 1, start + 1))) return
    const beforePair = contextBefore(value, start - 1)
    if (beforePair.inComment || beforePair.inString) return
    event.preventDefault()
    replaceRange(editor, start - 1, start + 1, '', start - 1)
    return
  }

  if (event.inputType !== 'insertText' || !['(', ')', '"'].includes(key)) return
  const context = contextBefore(value, start)
  if (context.inComment || context.escaped) return
  const closing = context.inString ? '"' : ')'
  if (start === end && key === closing && value[start] === key && (context.inString || context.depth)) {
    event.preventDefault()
    editor.setSelectionRange(start + 1, start + 1)
    return
  }
  if (context.inString || key === ')') return
  event.preventDefault()
  const pair = key + value.slice(start, end) + (key === '(' ? ')' : '"')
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
    if (event.isComposing || event.defaultPrevented) return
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
