#!/usr/bin/env node
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { compile, FFSError, run } from './interpreter.mjs'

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
  let code
  try {
    code = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(filename))
  } catch (error) {
    console.error(filename + ' · ' + (error.code === 'ERR_ENCODING_INVALID_ENCODED_DATA'
      ? 'UTF-8 파일이 필요합니다.' : '파일을 열 수 없습니다. ' + error.message))
    return 2
  }

  let reader
  let lines
  try {
    if (checkOnly) {
      compile(code)
      return 0
    }
    await run(code, {
      write,
      async read(prompt) {
        if (prompt) await write(prompt)
        if (!reader) {
          reader = createInterface({ input: process.stdin, crlfDelay: Infinity, terminal: false })
          lines = reader[Symbol.asyncIterator]()
        }
        const { value, done } = await lines.next()
        return done ? null : value
      },
    })
    return 0
  } catch (error) {
    if (!(error instanceof FFSError)) throw error
    console.error(filename + ':' + error.line + ':' + error.column + ' · ' + error.name + ' · ' + error.message)
    console.error(code.split(/\r?\n/)[error.line - 1] ?? '')
    return 1
  } finally {
    reader?.close()
    if (reader) process.stdin.pause()
  }
}

process.exitCode = await main(process.argv.slice(2))
