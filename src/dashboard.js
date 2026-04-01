'use strict'

const http = require('node:http')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { LOOPBACK } = require('./config')
const { orders } = require('./jobs')

const PUBLIC = path.join(__dirname, '..', 'public')
const FILES = {
  '/app.css': ['app.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8']
}
const HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; frame-ancestors 'none'"
}
const DAY = 86_400_000

const digest = text => crypto.createHash('sha256').update(String(text)).digest()
const hostname = host => { try { return new URL(`http://${host}`).hostname.replace(/^\[|\]$/g, '') } catch { return '' } }

function createDashboard ({ config, state, connection }) {
  const { password, host } = config.dashboard
  const sessions = new Map()
  const streams = new Set()
  let failures = []

  const send = (res, status, body, type = 'application/json; charset=utf-8', extra = {}) => {
    res.writeHead(status, { ...HEADERS, 'Content-Type': type, 'Cache-Control': 'no-store', ...extra })
    res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body))
  }
  const page = name => fs.readFileSync(path.join(PUBLIC, name))

  const signedIn = req => {
    if (!password) return true
    const token = /(?:^|;\s*)session=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1]
    return Boolean(token) && (sessions.get(token) ?? 0) > Date.now()
  }

  /** Stops other websites from giving orders through the visitor's browser. */
  const trusted = req => {
    // Without a password only this computer may connect, and only under its own name (prevents DNS rebinding)
    if (!password && LOOPBACK.has(host) && !LOOPBACK.has(hostname(req.headers.host))) return false
    const { origin } = req.headers
    return !origin || origin.replace(/^https?:\/\//, '') === req.headers.host
  }

  const broadcast = (event, data) => {
    const message = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
    for (const stream of streams) stream.write(message)
  }
  // State changes arrive in bursts, so they are sent at most four times a second
  let pending = null
  state.on('change', () => {
    pending ??= setTimeout(() => { pending = null; broadcast('state', state.data) }, 250)
  })
  state.on('chat', entry => broadcast('chat', entry))
  state.on('log', entry => broadcast('log', entry))

  const actions = {
    '/api/task': ({ task, on }) => state.setTask(task, on) || 'There is no such task.',
    '/api/follow' ({ player }) {
      if (player && !/^\w{1,16}$/.test(player)) return 'That is not a player name.'
      state.set({ followTarget: player || null })
      if (!player) connection.brain?.interrupt('told to stop following')
      return true
    },
    '/api/pause' ({ paused }) {
      state.set({ paused: Boolean(paused) })
      return true
    },
    '/api/chat' ({ message }) {
      const text = String(message ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, 256)
      if (!text) return 'Write a message first.'
      if (state.data.status !== 'online') return 'The bot is not on the server.'
      connection.bot.chat(text)
      return true
    },
    '/api/order' ({ name }) {
      if (!['home', 'craft', 'shelter'].includes(name)) return 'There is no such order.'
      if (!connection.brain) return 'The bot is not on the server.'
      connection.brain.order(orders[name]())
      return true
    }
  }

  function signIn (req, res, body) {
    failures = failures.filter(time => time > Date.now() - 60_000)
    if (failures.length >= 5) return send(res, 429, { error: 'Too many tries. Wait a minute.' })
    if (!password || !crypto.timingSafeEqual(digest(body.password), digest(password))) {
      failures.push(Date.now())
      return send(res, 401, { error: 'That password is not right.' })
    }
    const token = crypto.randomBytes(32).toString('base64url')
    sessions.set(token, Date.now() + 7 * DAY)
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''
    return send(res, 200, { ok: true }, undefined, {
      'Set-Cookie': `session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${7 * DAY / 1000}${secure}`
    })
  }

  function readBody (req) {
    return new Promise((resolve, reject) => {
      let text = ''
      req.on('data', chunk => {
        text += chunk
        if (text.length > 4096) { reject(new Error('too long')); req.destroy() }
      })
      req.on('end', () => {
        try {
          const body = JSON.parse(text)
          body && typeof body === 'object' ? resolve(body) : reject(new Error('not an object'))
        } catch (error) { reject(error) }
      })
      req.on('error', reject)
    })
  }

  const server = http.createServer(async (req, res) => {
    const route = req.url.split('?')[0]
    if (route === '/healthz') return send(res, 200, { status: state.data.status })
    if (!trusted(req)) return send(res, 403, { error: 'Open the dashboard directly.' })

    if (req.method === 'POST') {
      if (!req.headers['content-type']?.startsWith('application/json')) return send(res, 415, { error: 'Send JSON.' })
      let body
      try { body = await readBody(req) } catch { return send(res, 400, { error: 'That is not valid JSON.' }) }
      if (route === '/login') return signIn(req, res, body)
      if (!signedIn(req)) return send(res, 401, { error: 'Sign in first.' })
      if (!Object.hasOwn(actions, route)) return send(res, 404, { error: 'Not found.' })
      const result = actions[route](body)
      return result === true ? send(res, 200, { ok: true }) : send(res, 400, { error: result })
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'Not allowed.' })
    if (Object.hasOwn(FILES, route)) return send(res, 200, page(FILES[route][0]), FILES[route][1])
    if (route === '/') return send(res, 200, page(signedIn(req) ? 'index.html' : 'login.html'), 'text/html; charset=utf-8')
    if (!signedIn(req)) return send(res, 401, { error: 'Sign in first.' })
    if (route === '/events') {
      res.writeHead(200, { ...HEADERS, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' })
      res.write(`event: hello\ndata: ${JSON.stringify({ state: state.data, chat: state.chatLog, log: state.events })}\n\n`)
      streams.add(res)
      req.on('close', () => streams.delete(res))
      return
    }
    return send(res, 404, { error: 'Not found.' })
  })
  const beat = setInterval(() => { for (const stream of streams) stream.write(': still here\n\n') }, 25_000)
  server.on('close', () => { clearInterval(beat); clearTimeout(pending) })
  return server
}

module.exports = { createDashboard }
