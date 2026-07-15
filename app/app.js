'use strict'

const $ = id => document.getElementById(id)

const TASKS = {
  eat: 'Eat when hungry', fight: 'Fight monsters', sleep: 'Sleep at night', armour: 'Wear better armour', craft: 'Craft tools',
  farm: 'Farm crops', mine: 'Mine ore and wood', fish: 'Fish', roam: 'Walk around home', tunnel: 'Tunnel for diamonds'
}
const STATS = { mobsDefeated: 'monsters beaten', blocksMined: 'blocks mined', cropsHarvested: 'crops harvested', itemsCrafted: 'items crafted', fishCaught: 'fish caught' }
const STATUS = { online: 'On the server', connecting: 'Connecting', waiting: 'Waiting to reconnect', offline: 'Not connected', stopped: 'Stopped' }

const SHAPES = {
  health: { path: 'M1 2h2v1h2V2h2v2h-1v1H5v1H4v1H4V6H3V5H2V4H1z', colour: '#d5291b' },
  food: { path: 'M3 1h3v1h1v3H6v1H4v1H3v1H1V6h1V5h1V4H2V2h1z', colour: '#a35a20' }
}

let state = null
let toastTimer

function toast (message) {
  $('toast').textContent = message
  $('toast').classList.add('show')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), 3500)
}

async function post (route, body) {
  try {
    const response = await fetch(route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const answer = await response.json()
    if (response.status === 401 && route !== '/login') location.reload()
    if (!response.ok) toast(answer.error)
    return { ok: response.ok, ...answer }
  } catch {
    toast('The dashboard is not answering. Is the bot still running?')
    return { ok: false }
  }
}

// Everything from the server is added as text, never as HTML: player names and chat can contain anything
function element (tag, text, className) {
  const node = document.createElement(tag)
  if (text != null) node.textContent = text
  if (className) node.className = className
  return node
}

function bar (id, value) {
  const { path, colour } = SHAPES[id]
  const ns = 'http://www.w3.org/2000/svg'
  $(id).replaceChildren(...Array.from({ length: 10 }, (_, index) => {
    const svg = document.createElementNS(ns, 'svg')
    svg.setAttribute('viewBox', '0 0 8 8')
    svg.setAttribute('shape-rendering', 'crispEdges')
    const shape = document.createElementNS(ns, 'path')
    shape.setAttribute('d', path)
    shape.setAttribute('fill', value > index * 2 ? colour : '#7d7d7d')
    shape.setAttribute('fill-opacity', value === index * 2 + 1 ? '.55' : '1')
    svg.append(shape)
    return svg
  }))
  $(id).setAttribute('aria-label', `${id === 'health' ? 'Health' : 'Food'} ${value} of 20`)
}

function render () {
  document.title = `${STATUS[state.status]} · MinecraftBot`
  $('username').textContent = state.username || 'MinecraftBot'
  $('lamp').className = `lamp ${state.status}`
  $('status').textContent = STATUS[state.status]
  $('server').textContent = state.server ? `(${state.server})` : ''
  $('job').textContent = state.job
  $('where').textContent = state.position ? `At ${state.position.x}, ${state.position.y}, ${state.position.z}` : 'Not in the world'
  $('level').textContent = state.level
  bar('health', state.health)
  bar('food', state.food)
  $('pause').textContent = state.paused ? 'Carry on' : 'Pause'

  for (const button of $('tasks').children) button.setAttribute('aria-pressed', state.tasks[button.dataset.task])
  $('follow-button').textContent = state.followTarget ? 'Stop' : 'Follow'
  $('player').disabled = Boolean(state.followTarget)
  if (state.followTarget) $('player').value = state.followTarget

  $('slots').replaceChildren(...Array.from({ length: 36 }, (_, index) => {
    const item = state.inventory[index]
    const slot = element('div', item?.name.replaceAll('_', ' '), 'slot')
    if (item) {
      slot.title = `${item.count} ${item.name.replaceAll('_', ' ')}`
      if (item.count > 1) slot.append(element('b', item.count))
    }
    return slot
  }))
  for (const node of $('stats').children) node.lastChild.textContent = state.stats[node.dataset.stat]
}

function add (list, entry, line) {
  const item = element('li', null, entry.kind)
  const time = element('time', new Date(entry.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))
  item.append(time, ...line)
  list.querySelector('.empty')?.remove()
  const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 40
  list.append(item)
  while (list.children.length > 80) list.firstChild.remove()
  if (atEnd) list.scrollTop = list.scrollHeight
}
const addChat = entry => add($('chat'), entry, [element('b', entry.username), ` ${entry.message}`])
const addLog = entry => add($('log'), entry, [entry.message])

function startDashboard () {
  $('tasks').append(...Object.entries(TASKS).map(([name, label]) => {
    const button = element('button', label, 'task')
    button.dataset.task = name
    button.onclick = () => post('/api/task', { task: name, on: !state.tasks[name] })
    return button
  }))
  $('stats').append(...Object.entries(STATS).map(([name, label]) => {
    const group = element('div')
    group.dataset.stat = name
    group.append(element('dt', label), element('dd', '0'))
    return group
  }))
  $('pause').onclick = () => post('/api/pause', { paused: !state.paused })
  for (const button of document.querySelectorAll('[data-order]')) {
    button.onclick = async () => { if ((await post('/api/order', { name: button.dataset.order })).ok) toast(`${button.textContent}: on it`) }
  }
  $('follow').onsubmit = event => {
    event.preventDefault()
    post('/api/follow', { player: state.followTarget ? null : $('player').value.trim() })
  }
  $('say').onsubmit = async event => {
    event.preventDefault()
    if ((await post('/api/chat', { message: $('message').value })).ok) $('message').value = ''
  }

  const events = new EventSource('/events')
  events.addEventListener('hello', event => {
    const { chat, log, ...rest } = JSON.parse(event.data)
    state = rest.state
    $('chat').replaceChildren(element('li', 'Nobody has said anything yet.', 'empty'))
    $('log').replaceChildren(element('li', 'Nothing yet.', 'empty'))
    chat.forEach(addChat)
    log.forEach(addLog)
    render()
  })
  events.addEventListener('state', event => { state = JSON.parse(event.data); render() })
  events.addEventListener('chat', event => addChat(JSON.parse(event.data)))
  events.addEventListener('log', event => addLog(JSON.parse(event.data)))
  events.onerror = () => {
    $('lamp').className = 'lamp offline'
    $('status').textContent = 'The dashboard lost contact with the bot program. Trying again'
  }
}

if ($('login')) {
  $('login').onsubmit = async event => {
    event.preventDefault()
    const answer = await post('/login', { password: $('password').value })
    if (answer.ok) location.reload()
    else $('problem').textContent = answer.error ?? ''
  }
} else {
  startDashboard()
}
