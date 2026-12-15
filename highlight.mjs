const keywords = new Set(['rule', 'make', 'type', 'set', 'to', 'undefined'])
const builtins = new Set(['print', 'ask', 'typeof', 'valueof', 'setclass'])
const types = new Set(['int', 'float', 'string'])
const ruleWords = new Set(['memorylimit', 'overflow', 'promote', 'error', 'wrap', 'B', 'KiB', 'MiB'])

const tokens = /(?<comment>#[^\n]*)|(?<string>"(?:\\[^\n]?|[^"\\\n])*"?)|(?<number>[0-9]+(?:\.[0-9]+)?)|(?<call>[\p{L}_][\p{L}\p{Nd}_]*)(?=[ \t]*\()|(?<word>[\p{L}_][\p{L}\p{Nd}_]*)|(?<opening>\()|(?<closing>\))|(?<newline>\n)|[^\n]/gu

export function* highlight(text) {
  let depth = 0
  let inRule = false
  for (const { 0: token, groups } of text.matchAll(tokens)) {
    let kind
    if (groups.newline) {
      depth = 0
      inRule = false
    } else if (groups.comment) {
      kind = 'comment'
    } else if (groups.string) {
      kind = 'string'
    } else if (groups.number) {
      kind = 'number'
    } else if (groups.word || groups.call) {
      if (token === 'rule') inRule = true
      if (keywords.has(token)) kind = 'keyword'
      else if (groups.call || builtins.has(token)) kind = 'function'
      else if (types.has(token) || (inRule && ruleWords.has(token))) kind = 'type'
      else kind = 'variable'
    } else if (groups.opening) {
      kind = 'bracket-' + depth++ % 3
    } else if (groups.closing) {
      kind = depth ? 'bracket-' + --depth % 3 : 'unmatched'
    }
    yield { token, kind }
  }
}
