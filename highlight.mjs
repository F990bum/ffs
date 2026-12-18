import { builtins, scanLine, types } from './lexer.mjs'

const ruleWords = new Set(['memorylimit', 'overflow', 'promote', 'error', 'wrap', 'B', 'KiB', 'MiB'])
const strings = new Set(['literal-string', 'unclosed-string', 'format-start', 'format-text', 'format-end'])
const control = new Set(['if', 'then', 'run', 'elif', 'else', 'repeat', 'rep', 'times', 'break', 'continue'])
const operators = new Set(['+', '-', '*', '/', '**', '//', '%', '==', '!=', '<', '>', '<=', '>=', '&&', '||', 'and', 'or'])

function color(part, inRule, call) {
  const { kind, value } = part
  if (strings.has(kind)) return 'string'
  if (kind === 'comment') return 'comment'
  if (kind === 'integer' || kind === 'decimal') return 'number'
  if (kind === 'true' || kind === 'false') return 'boolean'
  if (builtins.has(kind)) return 'function'
  if (types.includes(kind)) return call ? 'function' : 'type'
  if (kind === 'identifier') return inRule && ruleWords.has(value) ? 'type' : 'variable'
  if (kind === 'invalid' || kind === 'nested-format') return 'unmatched'
  if (control.has(kind)) return 'control'
  if (operators.has(kind)) return 'operator'
  if (kind !== 'space' && kind !== ',') return 'keyword'
}

export function* highlight(text) {
  let blocks = 0
  const declared = new Set()
  const lines = text.split('\n')
  for (const [index, line] of lines.entries()) {
    if (index) yield { token: '\n' }
    const { tokens } = scanLine(line)
    const first = tokens.find(part => part.kind !== 'space')?.kind
    let depth = 0
    let previous
    for (const [i, part] of tokens.entries()) {
      const { kind, value } = part
      let style
      if (kind === '{') {
        style = 'bracket-' + blocks++ % 3
      } else if (kind === '}') {
        style = blocks ? 'bracket-' + --blocks % 3 : 'unmatched'
      } else if (kind === '(' || kind === 'insert-open') {
        style = 'bracket-' + (blocks + depth++) % 3
      } else if (kind === ')' || kind === 'insert-close') {
        style = depth ? 'bracket-' + (blocks + --depth) % 3 : 'unmatched'
      } else {
        const next = tokens[i + 1]?.kind === 'space' ? tokens[i + 2] : tokens[i + 1]
        if (kind === 'identifier' && (previous === 'make' || previous === 'set' || next?.kind === 'is')) declared.add(value)
        // An isolated word being typed is plain text until it has a variable context.
        if (kind !== 'identifier' || first !== 'identifier' || declared.has(value)) {
          style = color(part, first === 'rule', next?.kind === '(')
        }
      }
      if (kind !== 'space') previous = kind
      yield { token: value, kind: style }
    }
  }
}
