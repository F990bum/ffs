import { compile } from './interpreter.mjs?v=0.2.5'
import { diagnostic, runSession } from './session.mjs?v=0.2.5'

const controller = new AbortController()
let answer

self.onmessage = async ({ data }) => {
  try {
    switch (data.type) {
      case 'check': {
        let error
        try {
          compile(data.code)
        } catch (problem) {
          error = diagnostic(problem)
        }
        self.postMessage({ type: 'checked', error })
        break
      }
      case 'run':
        await runSession(data.code, data.stdin, {
          signal: controller.signal,
          send: message => self.postMessage(message),
          read: () => new Promise(resolve => { answer = resolve }),
        })
        break
      case 'answer':
        answer?.(data.line)
        answer = undefined
        break
      case 'stop':
        controller.abort()
        answer?.(null)
        answer = undefined
        break
    }
  } catch (error) {
    console.error(error)
    self.postMessage({ type: 'failed' })
  }
}
