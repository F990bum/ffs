import { identifier } from './unicode16.mjs?v=0.2.7'

export const types = ['int', 'float', 'bool', 'string']
export const builtins = new Set(['print', 'ask', 'valueof', 'typeof', 'settype'])
const keywords = new Set([
  'rule', 'make', 'is', 'type', 'set', 'to', 'undefined', 'true', 'false',
  'if', 'then', 'run', 'else', 'elif', 'repeat', 'rep', 'times', 'break', 'continue', 'and', 'or',
  ...builtins, ...types,
])

const lexeme = /[ \t]+|[0-9]+(?:\.[0-9]+)?|\*\*|\/\/|>=|<=|==|!=|&&|\|\||[{}()<>+\-*/%,]/uy
const stringBody = /"(?:[^"\\]|\\.)*"/uy
const formatText = /(?:[^{}"\\]|\\.|\{\{|\}\})+/uy

// Keep partial tokens so the editor can color an unfinished line. The parser
// checks errors and decodes escapes only when compiling a program.
export function scanLine(source, line = 1) {
  const tokens = []
  let mode = 'code'
  let cursor = 0
  let column = 1
  function emit(kind, value) {
    tokens.push({ kind, value, line, column })
    cursor += value.length
    for (const char of value) column++
  }
  function match(pattern) {
    pattern.lastIndex = cursor
    return pattern.exec(source)?.[0]
  }

  while (cursor < source.length) {
    const ch = source[cursor]
    if (mode === 'format') {
      const text = match(formatText)
      if (text) emit('format-text', text)
      else if (ch === '"') {
        emit('format-end', ch)
        mode = 'code'
      } else if (ch === '{') {
        emit('insert-open', ch)
        mode = 'expression'
      } else {
        emit('invalid', ch)
      }
    } else if (mode === 'expression' && ch === '}') {
      emit('insert-close', ch)
      mode = 'format'
    } else if (mode === 'expression' && ch === '#') {
      emit('invalid', ch)
    } else if (ch === '#') {
      emit('comment', source.slice(cursor))
      mode = 'comment'
    } else if (source.startsWith('f"', cursor)) {
      if (mode === 'expression') {
        emit('nested-format', 'f"')
      } else {
        emit('format-start', 'f"')
        mode = 'format'
      }
    } else if (ch === '"') {
      const text = match(stringBody)
      if (text) emit('literal-string', text)
      else {
        emit('unclosed-string', source.slice(cursor))
        mode = 'string'
      }
    } else {
      const name = match(identifier)
      const value = name ?? match(lexeme)
      if (!value) {
        emit('invalid', String.fromCodePoint(source.codePointAt(cursor)))
        continue
      }
      let kind = value
      if (/^[ \t]/.test(value)) kind = 'space'
      else if (/^[0-9]/.test(value)) kind = value.includes('.') ? 'decimal' : 'integer'
      else if (name && !keywords.has(value)) kind = 'identifier'
      emit(kind, value)
    }
  }
  return { tokens, mode, column }
}
