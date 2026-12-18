// Reuse the idle checker for the next run. A busy or cancelled worker never
// participates in another document's checks or sends output into its console.
let idle
let checking

function createWorker() {
  return new Worker(new URL('./worker.mjs?v=0.2.7', import.meta.url), { type: 'module' })
}

export function cancelCheck() {
  checking?.terminate()
  checking = undefined
}

export function checkCode(code, showError) {
  cancelCheck()
  const worker = idle ?? createWorker()
  idle = undefined
  checking = worker
  worker.onmessage = ({ data }) => {
    if (worker !== checking) return
    checking = undefined
    if (data.type !== 'checked') {
      worker.terminate()
      return
    }
    idle = worker
    if (data.error) showError(data.error)
  }
  worker.onerror = () => {
    worker.terminate()
    if (checking === worker) checking = undefined
  }
  worker.postMessage({ type: 'check', code })
}

export function startRun(code, stdin, receive) {
  cancelCheck()
  const worker = idle ?? createWorker()
  idle = undefined
  let stopped
  let closed = false

  function close() {
    closed = true
    clearTimeout(stopped)
    worker.terminate()
  }

  function deliver(data) {
    if (closed) return
    if (!['running', 'input'].includes(data.type)) close()
    if (!stopped || closed) receive(data)
  }

  worker.onmessage = ({ data }) => deliver(data)
  worker.onerror = worker.onmessageerror = () => deliver({ type: 'failed' })
  worker.postMessage({ type: 'run', code, stdin })
  return {
    close,
    answer: line => worker.postMessage({ type: 'answer', line }),
    stop() {
      if (stopped || closed) return
      // Give the interpreter time to send its last variables and output.
      // A long synchronous expression can still be stopped immediately after this grace period.
      stopped = setTimeout(() => deliver({ type: 'stopped' }), 250)
      worker.postMessage({ type: 'stop' })
    },
  }
}
