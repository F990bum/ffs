import { decodeSource, FFSError } from './parser.mjs'
import { source, replaceCode } from './code-view.mjs'

const examples = {
  order: [
    '# 감자튀김 주문 계산기',
    'make price set 1500',
    'make count type int set ask("주문 수량: ")',
    'make money type int set ask("받은 금액: ")',
    '',
    'make total set price * count',
    'make change set money - total',
    '',
    'print("-" * 20)',
    'print(f"합계: {total}원")',
    'if change >= 0 {',
    '    print(f"거스름돈: {change}원")',
    '} else {',
    '    print(f"부족한 금액: {-change}원")',
    '}',
    'print("최대 구매 수량:", money // price)',
  ],
  loop: [
    'make n set 0',
    'repeat n < 10 {',
    '    set n to n + 1',
    '    if n % 2 == 0 { continue }',
    '    if n > 5 { break }',
    '    print(f"홀수: {n}")',
    '}',
  ],
  branch: [
    'make ready type bool set ask("영업 중인가요? (1 또는 0) ")',
    'if ready and bool(ask("재고가 있나요? (1 또는 0) ")) {',
    '    print("주문 가능")',
    '} elif ready {',
    '    print("재료 소진")',
    '} else {',
    '    print("영업 종료")',
    '}',
  ],
  format: [
    'make price set 1500',
    'make count set 1',
    'rep (3 times) {',
    '    print(f"감자튀김 {count}개 = {price * count}원")',
    '    set count count + 1',
    '}',
    'print(f"중괄호 그대로 쓰기: {{price}}")',
  ],
  types: [
    'make 감자_수량2 type int',
    'print(typeof((감자_수량2)))',
    'set 감자_수량2 to 3',
    'print("감자" * 감자_수량2)',
    'set 감자_수량2 "007"',
    'settype(감자_수량2, int)',
    'print(감자_수량2 + 1, typeof(감자_수량2))',
  ],
  overflow: [
    'rule overflow promote',
    'print(2147483647 + 1)',
    'print(typeof(2147483647 + 1))',
    'print(-7 // 3, -7 % 3)',
  ],
  blank: [],
}

const sampleInputs = { order: '3\n10000', branch: '1\n0' }
const recentKey = 'ffs.v02.drafts'
const saved = document.querySelector('#saved')
const filename = document.querySelector('#filename')
const fileInput = document.querySelector('#file-input')
const openButton = document.querySelector('#open-file')
const recent = document.querySelector('#recent')
const picker = document.querySelector('#examples')
const notice = document.querySelector('#notice')
const dialog = document.querySelector('#share-dialog')
const shareUrl = document.querySelector('#share-url')
const copyUrl = document.querySelector('#copy-url')
let drafts = []
let activeId
let currentExample
let saveTimer
let noticeTimer
let dirty = false
let revision = 0

export function notify(message) {
  clearTimeout(noticeTimer)
  notice.textContent = message
  notice.hidden = false
  noticeTimer = setTimeout(() => { notice.hidden = true }, 2300)
}

export function sampleInput() {
  if (sampleInputs[currentExample] && source.value === examples[currentExample].join('\n')) {
    return sampleInputs[currentExample]
  }
}

function showDrafts() {
  recent.replaceChildren()
  for (const draft of drafts) {
    const label = draft.code.trim().split('\n', 1)[0].slice(0, 34) || '빈 코드'
    const time = new Date(draft.updated).toLocaleString('ko-KR', {
      month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
    })
    recent.append(new Option(time + ' · ' + label, draft.id))
  }
  recent.hidden = !drafts.length
}

function storedDrafts() {
  const entries = JSON.parse(localStorage.getItem(recentKey) ?? '[]')
  if (!Array.isArray(entries)) return []
  return entries.filter(draft => draft && typeof draft.id === 'string' &&
    typeof draft.code === 'string' && Number.isFinite(draft.updated)).slice(0, 3)
}

function saveDraft() {
  clearTimeout(saveTimer)
  if (!dirty) return
  activeId ??= 'draft-' + (crypto.randomUUID?.() ?? Date.now())
  const draft = { id: activeId, code: source.value, filename: filename.textContent, updated: Date.now() }
  try {
    // Read again before writing so another tab's recent programs are retained.
    drafts = [draft, ...storedDrafts().filter(entry => entry.id !== activeId)].slice(0, 3)
    localStorage.setItem(recentKey, JSON.stringify(drafts))
    saved.textContent = '이 브라우저에 저장됨'
  } catch {
    drafts = [draft, ...drafts.filter(entry => entry.id !== activeId)].slice(0, 3)
    saved.textContent = '임시 저장 중 · 파일로 다운로드하세요'
  }
  dirty = false
  showDrafts()
}

function openProgram(code, label, example, id, file) {
  revision++
  activeId = id
  currentExample = example
  filename.textContent = typeof file === 'string' && file.endsWith('.ffs')
    ? file : example && example !== 'blank' ? example + '.ffs' : 'main.ffs'
  filename.title = filename.textContent
  saved.textContent = label
  picker.value = ''
  replaceCode(code)
}

function openLink() {
  if (!location.hash.startsWith('#code=')) return false
  try {
    const sharedCode = decodeURIComponent(location.hash.slice(6))
    openProgram(sharedCode, '공유받은 코드')
    return true
  } catch {
    notify('코드 링크를 읽지 못했습니다.')
    return false
  }
}

function openExample(key) {
  const option = picker.querySelector('option[value="' + key + '"]')
  openProgram(examples[key].join('\n'), option.textContent, key)
}

function clearLink() {
  if (location.hash.startsWith('#code=')) history.replaceState(null, '', location.pathname + location.search)
}

function download() {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([source.value], { type: 'text/plain;charset=utf-8' }))
  link.download = filename.textContent
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

export function setupPrograms(onChange) {
  try {
    drafts = storedDrafts()
  } catch {
    drafts = []
  }
  showDrafts()
  if (!openLink()) {
    if (drafts.length) openProgram(drafts[0].code, '최근 코드 복원됨', undefined, drafts[0].id, drafts[0].filename)
    else openExample('order')
  }
  onChange()

  source.addEventListener('input', () => {
    revision++
    clearLink()
    dirty = true
    saved.textContent = '저장 중…'
    clearTimeout(saveTimer)
    saveTimer = setTimeout(saveDraft, 400)
  })
  async function openFile(file) {
    if (!file || source.readOnly) return
    if (!/\.(ffs|txt)$/i.test(file.name)) {
      notify('.ffs 또는 .txt 파일을 선택하세요.')
      return
    }
    const requested = ++revision
    let code
    try {
      code = decodeSource(new Uint8Array(await file.arrayBuffer()))
    } catch (error) {
      notify(error instanceof FFSError ? error.line + '행 ' + error.column + '열 · SyntaxError · ' + error.message :
        '파일을 읽지 못했습니다. UTF-8 인코딩을 확인하세요.')
      return
    }
    if (revision !== requested || source.readOnly) return
    saveDraft()
    clearLink()
    openProgram(code, '로컬 파일', undefined, undefined, file.name.replace(/\.(txt|ffs)$/i, '.ffs'))
    onChange()
    source.focus()
  }

  openButton.addEventListener('click', () => fileInput.click())
  fileInput.addEventListener('change', () => {
    openFile(fileInput.files[0])
    fileInput.value = ''
  })
  const editor = source.parentElement
  editor.addEventListener('dragover', event => {
    if (event.dataTransfer.types.includes('Files')) event.preventDefault()
  })
  editor.addEventListener('drop', event => {
    if (!event.dataTransfer.files.length) return
    event.preventDefault()
    openFile(event.dataTransfer.files[0])
  })
  window.addEventListener('pagehide', saveDraft)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) saveDraft()
  })
  picker.addEventListener('change', () => {
    const key = picker.value
    const selected = drafts.find(entry => entry.id === key)
    saveDraft()
    const draft = drafts.find(entry => entry.id === key) ?? selected
    clearLink()
    if (draft) openProgram(draft.code, '최근 코드 복원됨', undefined, draft.id, draft.filename)
    else if (Object.hasOwn(examples, key)) openExample(key)
    onChange()
    source.focus()
  })
  window.addEventListener('hashchange', () => {
    saveDraft()
    if (openLink()) onChange()
  })
}

document.querySelector('#share').addEventListener('click', () => {
  const url = new URL(location.href)
  url.hash = 'code=' + encodeURIComponent(source.value)
  if (url.href.length > 64000) {
    notify('링크로 보내기엔 코드가 깁니다. .ffs 파일로 다운로드하세요.')
    return
  }
  shareUrl.value = url.href
  copyUrl.textContent = '링크 복사'
  dialog.showModal()
  shareUrl.select()
})
copyUrl.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(shareUrl.value)
    dialog.close()
    notify('코드 링크를 복사했습니다.')
  } catch {
    shareUrl.focus()
    shareUrl.select()
    copyUrl.textContent = '선택된 링크를 직접 복사하세요'
  }
})
document.querySelector('#download').addEventListener('click', download)
document.addEventListener('keydown', event => {
  if (event.isComposing || document.querySelector('dialog[open]') || !(event.ctrlKey || event.metaKey)) return
  const key = event.key.toLowerCase()
  if (key === 's' || (key === 'o' && !source.readOnly)) {
    event.preventDefault()
    if (key === 's') download()
    else openButton.click()
  }
})
