#!/usr/bin/env node
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { decodeSource } from './parser.mjs?v=0.2.7'
import { compile, FFSError, run, utf8Size } from './interpreter.mjs?v=0.2.7'

async function write(text) {
  if (!process.stdout.write(text)) await once(process.stdout, 'drain')
}

async function main(args) {
  const usage = '사용법  node ffs.mjs [--check] 파일.ffs'
  if (args.length === 1 && ['-h', '--help'].includes(args[0])) {
    console.log(usage + '\n--check  코드를 실행하지 않고 문법과 자료형만 검사합니다.')
    return 0
  }
  const checkOnly = args[0] === '--check'
  if (checkOnly) args.shift()
  if (args.length !== 1 || args[0].startsWith('--')) {
    console.error(usage)
    return 2
  }

  const [filename] = args
  let bytes
  try {
    bytes = await readFile(filename)
  } catch (error) {
    console.error(filename + ' · 파일을 열 수 없습니다. ' + error.message)
    return 2
  }

  let code
  let reader
  let pending = ''
  try {
    code = decodeSource(bytes)
    if (checkOnly) {
      compile(code)
      return 0
    }
    await run(code, {
      write,
      async read(prompt, remaining, check) {
        reader ??= process.stdin.setEncoding('utf8')[Symbol.asyncIterator]()
        const pieces = []
        let size = 0
        while (true) {
          const end = pending.indexOf('\n')
          if (end >= 0) {
            const part = pending.slice(0, end).replace(/\r$/, '')
            check(size + utf8Size(part, remaining - size))
            pending = pending.slice(end + 1)
            return pieces.join('') + part
          }
          const part = pending.endsWith('\r') ? pending.slice(0, -1) : pending
          if (part) {
            size += utf8Size(part, remaining - size)
            check(size)
            pieces.push(part)
            pending = pending.slice(part.length)
          }
          const chunk = await reader.next()
          if (chunk.done) return size || pending ? pieces.join('') + pending : null
          pending += chunk.value
        }
      },
    })
    return 0
  } catch (error) {
    if (!(error instanceof FFSError)) throw error
    console.error(filename + ':' + error.line + ':' + error.column + ' · ' + error.name + ' · ' + error.message)
    if (code) console.error(code.split(/\r?\n/)[error.line - 1] ?? '')
    return 1
  } finally {
    if (reader) process.stdin.pause()
  }
}

process.exitCode = await main(process.argv.slice(2))
