import { applyTextStyle } from './code-view.mjs'

const compact = matchMedia('(max-width: 880px)')
const storageKey = 'ffs.view.v1'
const font = document.querySelector('#font-size')
const leading = document.querySelector('#leading')
const tracking = document.querySelector('#tracking')
const settings = [font, leading, tracking]
const clamp = (value, min, max) => Math.max(min, Math.min(max, value))

function restore() {
  try {
    const values = JSON.parse(localStorage.getItem(storageKey))
    if (values && typeof values === 'object' && !Array.isArray(values)) return values
  } catch {
    // The editor also works with browser storage disabled.
  }
  return {}
}

let preferences = restore()

function save() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(preferences))
  } catch {
    // Keep applying the user's preferences for the current session.
  }
}

function showValue(input, text) {
  input.nextElementSibling.value = text
  input.setAttribute('aria-valuetext', text)
}

function updateText() {
  for (const input of settings) {
    const value = preferences[input.id]
    const fallback = input === font && compact.matches ? 14 : input.defaultValue
    input.value = Number.isFinite(value) ? value : fallback
    showValue(input, input.value + (input === leading ? '%' : 'px'))
  }
  applyTextStyle(font.valueAsNumber, leading.valueAsNumber, tracking.valueAsNumber)
}

for (const input of settings) {
  input.addEventListener('input', () => {
    preferences[input.id] = input.valueAsNumber
    updateText()
  })
  input.addEventListener('change', save)
}

// Store ratios, not pixels. The two stacked panes on a phone have their own
// preferences, so switching orientations does not overwrite the desktop layout.
function splitter(name, desktop, mobile) {
  const handle = document.querySelector('#' + name + '-split')
  const container = handle.parentElement
  const slider = document.querySelector('#' + name + '-size')
  const label = slider.previousElementSibling
  let axis
  let key
  let space
  let min
  let max
  let size
  let drag

  function render() {
    const config = compact.matches ? mobile : desktop
    const { horizontal, first, second, initial, title } = config
    key = config.key
    axis = horizontal ? 'y' : 'x'
    const length = horizontal ? 'clientHeight' : 'clientWidth'
    space = container[length] - handle[length]
    if (space <= 0) return

    min = Math.ceil(100 * first / space)
    max = Math.floor(100 * (1 - second / space))
    const saved = preferences[key]
    size = clamp(Number.isFinite(saved) ? saved : initial, min, max)
    const percentage = Math.round(size)
    container.style.setProperty('--' + name + '-size', Math.round(space * size / 100) + 'px')
    label.textContent = title
    slider.min = min
    slider.max = max
    slider.value = percentage
    showValue(slider, percentage + '%')
    handle.setAttribute('aria-label', title)
    handle.setAttribute('aria-orientation', horizontal ? 'horizontal' : 'vertical')
    handle.setAttribute('aria-valuemin', min)
    handle.setAttribute('aria-valuemax', max)
    handle.setAttribute('aria-valuenow', percentage)
    handle.setAttribute('aria-valuetext', percentage + '%')
    handle.title = title + ' 조절 · 드래그 또는 방향키 · 두 번 클릭하면 초기화'
  }

  function change(value) {
    preferences[key] = clamp(value, min, max)
    render()
  }

  function reset() {
    delete preferences[key]
    render()
    save()
  }

  slider.addEventListener('input', () => change(slider.valueAsNumber))
  slider.addEventListener('change', save)
  handle.addEventListener('dblclick', reset)
  handle.addEventListener('keydown', event => {
    const [less, more] = axis === 'x' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown']
    if (![less, more, 'Home', 'End', 'Enter'].includes(event.key)) return
    event.preventDefault()
    if (event.key === 'Enter') return reset()
    const delta = event.shiftKey ? 10 : 2
    if (event.key === 'Home') change(min)
    else if (event.key === 'End') change(max)
    else change(size + (event.key === more ? delta : -delta))
    save()
  })

  const coordinate = event => axis === 'x' ? event.clientX : event.clientY
  handle.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary || drag) return
    handle.setPointerCapture(event.pointerId)
    drag = { pointer: event.pointerId, start: coordinate(event), size, key }
    handle.classList.add('dragging')
    document.body.style.setProperty('--drag-cursor', getComputedStyle(handle).cursor)
    document.body.classList.add('resizing')
  })
  handle.addEventListener('pointermove', event => {
    if (drag?.pointer !== event.pointerId || drag.key !== key) return
    change(drag.size + (coordinate(event) - drag.start) * 100 / space)
  })
  handle.addEventListener('lostpointercapture', event => {
    if (drag?.pointer !== event.pointerId) return
    drag = undefined
    handle.classList.remove('dragging')
    document.body.classList.remove('resizing')
    document.body.style.removeProperty('--drag-cursor')
    save()
  })

  new ResizeObserver(render).observe(container)
  return render
}

const editor = splitter('editor',
  { key: 'width', title: '편집기 너비', first: 350, second: 310, initial: 59 },
  { key: 'height', title: '편집기 높이', horizontal: true, first: 300, second: 390, initial: 46 },
)
const consolePane = splitter('console',
  { key: 'console', title: '콘솔 높이', horizontal: true, first: 205, second: 145, initial: 55 },
  { key: 'mobileConsole', title: '콘솔 높이', horizontal: true, first: 205, second: 145, initial: 51 },
)

function updateView() {
  updateText()
  editor()
  consolePane()
}

document.querySelector('#reset-view').addEventListener('click', () => {
  preferences = {}
  updateView()
  save()
})
compact.addEventListener('change', updateView)
updateView()
