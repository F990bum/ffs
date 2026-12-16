import { FFSError, run, utf8Size } from './interpreter.mjs?v=0.2.2'
import { formatValue } from './numbers.mjs'

// Only bounded previews cross the worker boundary, even for multi-megabyte strings.
export const consoleLimit = 100000

export function diagnostic(error) {
  if (!(error instanceof FFSError)) throw error
  const { name, message, phase, line, column } = error
  return { name, message, phase, line, column }
}

function preview({ name, line, depth, type, data }) {
  let text
  if (data === undefined) text = '미초기화'
  else if (type === 'string') {
    const start = data.slice(0, 160).replace(/[\uD800-\uDBFF]$/, '')
    text = JSON.stringify(start) + (start.length < data.length ? '…' : '')
  } else text = formatValue({ type, data })
  return { name, line, depth, type, text }
}

export function inputLines(text) {
  // A trailing newline ends the last answer. Two newlines include one empty answer.
  return text ? text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n') : []
}

export async function runSession(code, stdin, { signal, send, read }) {
  const answers = inputLines(stdin)
  let index = 0
  let buffer = ''
  let truncated = false
  let variables = []

  function trim() {
    if (buffer.length <= consoleLimit) return
    truncated = true
    buffer = buffer.slice(-consoleLimit).replace(/^[\uDC00-\uDFFF]/, '')
  }

  function write(text) {
    buffer += text
    if (buffer.length > consoleLimit * 2) trim()
  }

  function flush(type, extra) {
    trim()
    send({ type, text: buffer, truncated, variables: variables.map(preview), ...extra })
    buffer = ''
    truncated = false
    variables = []
  }

  try {
    await run(code, {
      signal,
      write,
      onVariables(items, reason) {
        variables = items
        if (reason === 'running') flush('running')
      },
      onFinish(items) { variables = items },
      async read(prompt, budget, check) {
        write(prompt)
        let line
        if (index < answers.length) {
          line = answers[index++]
          variables = []
        } else {
          flush('input', { budget })
          line = await read()
          signal.throwIfAborted()
        }
        if (line !== null) {
          check(utf8Size(line, budget))
          write(line + '\n')
        }
        return line
      },
    })
    flush('done')
  } catch (error) {
    if (signal.aborted) flush('stopped')
    else flush('error', { error: diagnostic(error) })
  }
}
