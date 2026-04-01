'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const { once } = require('node:events')
const { State } = require('../src/state')
const { createDashboard } = require('../src/dashboard')

async function setUp (t, password = '') {
  const state = new State()
  const said = []
  const orders = []
  const connection = { bot: { chat: message => said.push(message) }, brain: { interrupt () {}, order: order => orders.push(order.label) } }
  const server = createDashboard({ config: { dashboard: { host: '127.0.0.1', port: 0, password } }, state, connection })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const { port } = server.address()

  // Node's fetch does not allow a custom Host or Origin, so this uses http directly
  const request = (method, path, { body, headers = {} } = {}) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, headers: { ...(body && { 'Content-Type': 'application/json' }), ...headers } }, res => {
      let text = ''
      res.on('data', chunk => { text += chunk })
      res.on('end', () => resolve({ status: res.statusCode, text, headers: res.headers }))
    })
    req.on('error', reject)
    req.end(body && JSON.stringify(body))
  })
  return { state, said, orders, port, request }
}

test('tasks, following, pausing, chat and orders', async t => {
  const { state, said, orders, request } = await setUp(t)
  assert.equal((await request('POST', '/api/task', { body: { task: 'fish', on: true } })).status, 200)
  assert.equal(state.data.tasks.fish, true)
  assert.equal((await request('POST', '/api/task', { body: { task: '__proto__', on: true } })).status, 400)
  assert.equal((await request('POST', '/api/follow', { body: { player: 'Asha' } })).status, 200)
  assert.equal(state.data.followTarget, 'Asha')
  assert.equal((await request('POST', '/api/follow', { body: { player: 'not a name' } })).status, 400)
  assert.equal((await request('POST', '/api/pause', { body: { paused: true } })).status, 200)
  assert.equal(state.data.paused, true)
  assert.equal((await request('POST', '/api/chat', { body: { message: 'hi' } })).status, 400, 'not on the server yet')
  state.set({ status: 'online' })
  assert.equal((await request('POST', '/api/chat', { body: { message: 'hello\n/op me' } })).status, 200)
  assert.deepEqual(said, ['hello /op me'], 'a line break cannot smuggle in a second message')
  assert.equal((await request('POST', '/api/order', { body: { name: 'shelter' } })).status, 200)
  assert.deepEqual(orders, ['Building a shelter'])
  assert.equal((await request('POST', '/api/order', { body: { name: 'come' } })).status, 400)
})

test('the page opens and nothing outside public/ is served', async t => {
  const { request } = await setUp(t)
  const page = await request('GET', '/')
  assert.equal(page.status, 200)
  assert.match(page.text, /Jobs it may do/)
  assert.match(page.headers['content-security-policy'], /default-src 'self'/)
  for (const path of ['/../package.json', '/.env', '/..%2fbot.js', '/public/app.js']) assert.equal((await request('GET', path)).status, 404, path)
})

test('other websites cannot give orders', async t => {
  const { state, request, port } = await setUp(t)
  const body = { task: 'fish', on: true }
  assert.equal((await request('POST', '/api/task', { body, headers: { Origin: 'https://evil.example' } })).status, 403)
  assert.equal((await request('POST', '/api/task', { body, headers: { Host: 'evil.example' } })).status, 403, 'DNS rebinding')
  assert.equal((await request('POST', '/api/task', { body, headers: { 'Content-Type': 'text/plain' } })).status, 415)
  assert.equal(state.data.tasks.fish, false)
  assert.equal((await request('POST', '/api/task', { body, headers: { Origin: `http://127.0.0.1:${port}`, Host: `127.0.0.1:${port}` } })).status, 200)
})

test('a password protects everything except the health check', async t => {
  const { request } = await setUp(t, 'correct horse')
  assert.match((await request('GET', '/')).text, /Dashboard password/)
  assert.equal((await request('GET', '/events')).status, 401)
  assert.equal((await request('POST', '/api/pause', { body: { paused: true } })).status, 401)
  assert.equal((await request('GET', '/healthz')).status, 200)
  assert.equal((await request('POST', '/login', { body: { password: 'wrong' } })).status, 401)

  const login = await request('POST', '/login', { body: { password: 'correct horse' } })
  const cookie = login.headers['set-cookie'][0]
  assert.match(cookie, /HttpOnly; SameSite=Strict/)
  const headers = { Cookie: cookie.split(';')[0] }
  assert.match((await request('GET', '/', { headers })).text, /Jobs it may do/)
  assert.equal((await request('POST', '/api/pause', { body: { paused: true }, headers })).status, 200)
})

test('guessing the password is slowed down', async t => {
  const { request } = await setUp(t, 'secret')
  for (let i = 0; i < 5; i++) assert.equal((await request('POST', '/login', { body: { password: String(i) } })).status, 401)
  assert.equal((await request('POST', '/login', { body: { password: 'secret' } })).status, 429)
})

test('live updates arrive', async t => {
  const { state, port } = await setUp(t)
  const response = await fetch(`http://127.0.0.1:${port}/events`)
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let text = ''
  const waitFor = async pattern => { while (!pattern.test(text)) text += (await reader.read()).value }
  await waitFor(/event: hello/)
  state.chat('Asha', '<img src=x onerror=alert(1)>')
  await waitFor(/event: chat\ndata: .*Asha/)
  state.set({ job: 'Farming' })
  await waitFor(/event: state\ndata: .*Farming/)
  await reader.cancel()
})
