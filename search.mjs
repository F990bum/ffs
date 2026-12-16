// All offsets use UTF-16, just like the textarea and DOM Range.
const word = String.raw`[\p{L}\p{M}\p{N}_]`

export function wordAt(text, caret) {
  const start = caret ? text.lastIndexOf('\n', caret - 1) + 1 : 0
  const end = text.indexOf('\n', caret)
  const line = text.slice(start, end < 0 ? text.length : end)
  for (const match of line.matchAll(new RegExp(word + '+', 'gu'))) {
    const from = start + match.index
    const to = from + match[0].length
    if (from > caret) break
    if (to >= caret) return { start: from, end: to }
  }
}

function matcher(query, matchCase, whole) {
  const literal = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = whole ? '(?<!' + word + ')' + literal + '(?!' + word + ')' : literal
  return new RegExp(pattern, matchCase ? 'gu' : 'giu')
}

export function findMatches(text, query, matchCase = false, whole = false) {
  if (!query) return []
  const matches = []
  for (const hit of text.matchAll(matcher(query, matchCase, whole))) {
    matches.push({ start: hit.index, end: hit.index + hit[0].length })
  }
  return matches
}

// Append in selection order, wrapping once without selecting overlapping text.
export function selectNext(text, ranges, whole) {
  const first = ranges[0]
  const query = text.slice(first.start, first.end)
  const last = ranges.at(-1)
  if (!query) return
  const pattern = matcher(query, true, whole)
  pattern.lastIndex = last.end
  const hit = pattern.exec(text)
  if (hit && (last.start >= first.start || pattern.lastIndex <= first.start)) {
    return { start: hit.index, end: pattern.lastIndex }
  }
  if (last.start < first.start) return
  pattern.lastIndex = 0
  const wrap = pattern.exec(text)
  if (wrap && pattern.lastIndex <= first.start) return { start: wrap.index, end: pattern.lastIndex }
}

// Assemble one contiguous edit so a single undo restores every changed range.
export function planEdit(text, ranges, replacement) {
  const ordered = ranges.toSorted((a, b) => a.start - b.start)
  const start = ordered[0].start
  let end = start
  const chunks = []
  const cursors = []
  let primary = 0
  let delta = 0
  for (const range of ordered) {
    chunks.push(text.slice(end, range.start), replacement)
    end = range.end
    const caret = range.start + delta + replacement.length
    if (cursors.at(-1)?.end !== caret) cursors.push({ start: caret, end: caret })
    if (range === ranges.at(-1)) primary = cursors.length - 1
    delta += replacement.length - (end - range.start)
  }
  if (primary < cursors.length - 1) cursors.push(...cursors.splice(primary, 1))
  return { start, end, text: chunks.join(''), cursors }
}
