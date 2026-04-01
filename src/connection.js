'use strict'

const mineflayer = require('mineflayer')
const { pathfinder } = require('mineflayer-pathfinder')
const pvp = require('mineflayer-pvp').plugin
const { Brain } = require('./brain')
const { jobs, movements, halt } = require('./jobs')
const { runCommand } = require('./commands')

const DELAYS = { retry: 15_000, longest: 300_000, duplicate: 180_000, settled: 60_000, login: 2_000, tick: 1_000, connect: 60_000 }

/** The readable text of a kick message, which can be a string, JSON or a tagged value depending on the version. */
function plainText (reason) {
  if (reason == null) return ''
  if (typeof reason === 'string') {
    try { return /^[[{"]/.test(reason) ? plainText(JSON.parse(reason)) : reason } catch { return reason }
  }
  if (Array.isArray(reason)) return reason.map(plainText).join('')
  if (typeof reason !== 'object') return String(reason)
  if ('type' in reason && 'value' in reason) return plainText(reason.value)
  return ['text', 'translate', 'with', 'extra', 'value'].map(key => plainText(reason[key])).filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()
}

/** Decides what to do after a kick. A ban or a missing whitelist entry is the server's decision, so the bot stays away. */
function kickAdvice (text) {
  const reason = text.toLowerCase()
  if (/\bbanned\b/.test(reason)) return { stop: 'The server has banned this account. Speak to its owner before starting the bot again.' }
  if (/white-?list/.test(reason)) return { stop: 'This account is not on the server\'s whitelist. Add it, then start the bot again.' }
  if (/duplicate_login|another location/.test(reason)) return { wait: 'duplicate' }
  return {}
}

/** Keeps one bot connected, and gives it a brain for as long as the connection lasts. */
class Connection {
  constructor ({ config, state, createBot = mineflayer.createBot, delays = {}, jobList = jobs }) {
    Object.assign(this, { config, state, createBot, jobList })
    this.delays = { ...DELAYS, ...delays }
    this.failures = 0
    this.active = false
    this.timers = new Set()
  }

  start () {
    this.active = true
    this.connect()
  }

  async stop () {
    this.active = false
    for (const timer of this.timers) clearTimeout(timer)
    this.timers.clear()
    const { bot, brain } = this
    await brain?.stop()
    bot?.end('stopped')
    this.state.set({ status: 'stopped', job: 'Stopped' })
  }

  later (ms, action) {
    const timer = setTimeout(() => { this.timers.delete(timer); action() }, ms)
    this.timers.add(timer)
    return timer
  }

  connect () {
    const { config, state } = this
    state.set({ status: 'connecting', job: 'Connecting', server: `${config.host}:${config.port}`, username: config.username })
    state.log(`Connecting to ${config.host}:${config.port}`)

    let over = false
    let advice = {}
    const timers = []
    const bot = this.createBot({
      host: config.host,
      port: config.port,
      username: config.username,
      auth: config.auth,
      version: config.version,
      logErrors: false,
      hideErrors: true
    })
    this.bot = bot
    this.brain = null

    // Runs once per connection, whichever of "error" and "end" comes first. A failed ping only sends "error".
    const finish = message => {
      if (over) return
      over = true
      for (const timer of timers) { clearTimeout(timer); this.timers.delete(timer) }
      this.brain?.stop()
      this.brain = null
      state.set({ status: 'offline', job: 'Not connected', health: 0, food: 0, inventory: [], position: null })
      if (message) state.log(message, 'bad')
      if (!this.active) return
      if (advice.stop) {
        this.active = false
        state.set({ status: 'stopped', job: 'Stopped' })
        state.log(advice.stop, 'bad')
        return
      }
      const { retry, longest, duplicate } = this.delays
      const wait = advice.wait === 'duplicate' ? duplicate : Math.min(retry * 2 ** this.failures, longest) * (1 + Math.random() * 0.3)
      this.failures++
      state.set({ status: 'waiting', job: 'Waiting to reconnect' })
      state.log(`Trying again in ${Math.round(wait / 1000)} seconds`)
      this.later(wait, () => this.connect())
    }

    timers.push(this.later(this.delays.connect, () => { finish('The server did not answer in time.'); bot.end() }))
    bot.on('error', error => {
      const joined = state.data.status === 'online'
      state.log(`Connection problem: ${error.code === 'ECONNREFUSED' ? 'the server is not accepting connections' : error.message}`, 'warn')
      if (!joined) finish()
    })
    bot.on('kicked', reason => {
      const text = plainText(reason)
      advice = kickAdvice(text)
      state.log(`Kicked: ${text || 'no reason given'}`, 'bad')
    })
    bot.on('end', () => finish('Disconnected.'))

    bot.once('inject_allowed', () => {
      bot.loadPlugin(pathfinder)
      bot.loadPlugin(pvp)
    })
    bot.once('spawn', () => {
      if (over) return
      clearTimeout(timers[0])
      state.set({ status: 'online', job: 'Joined', username: bot.username })
      state.log(`Joined as ${bot.username}`, 'good')
      timers.push(this.later(this.delays.settled, () => { this.failures = 0 }))
      this.report(bot)
      const begin = () => {
        state.home ??= bot.entity.position.clone()
        const context = { bot, state, moves: movements(bot) }
        this.brain = new Brain({ context, jobs: this.jobList, halt: () => halt(bot), tick: this.delays.tick })
        this.brain.start()
      }
      // Login plugins only accept the password once the player is in the world
      if (config.loginPassword) timers.push(this.later(this.delays.login, () => bot.chat(`/login ${config.loginPassword}`)))
      timers.push(this.later(config.loginPassword ? this.delays.login * 2 : 0, begin))
    })
    bot.on('chat', (username, message) => {
      state.chat(username, message)
      if (!config.owners.includes(username) || !this.brain) return
      const reply = runCommand({ bot, brain: this.brain, state }, username, message)
      if (reply) bot.chat(reply)
    })
  }

  /** Copies the bot's condition into the state for the dashboard. */
  report (bot) {
    const { state } = this
    const condition = () => state.set({ health: Math.round(bot.health), food: bot.food })
    const inventory = () => state.set({ inventory: bot.inventory.items().map(({ name, count }) => ({ name, count })) })
    bot.on('health', condition)
    bot.on('experience', () => state.set({ level: bot.experience.level }))
    bot.inventory.on('updateSlot', inventory)
    let last = 0
    bot.on('physicsTick', () => {
      if (Date.now() - last < 1000) return
      last = Date.now()
      const { x, y, z } = bot.entity.position
      state.set({ position: { x: Math.round(x), y: Math.round(y), z: Math.round(z) } })
    })
    condition()
    inventory()
  }
}

module.exports = { Connection, plainText, kickAdvice }
