'use strict'

const { EventEmitter } = require('node:events')

const DEFAULT_TASKS = {
  eat: true,
  fight: true,
  sleep: true,
  armour: true,
  craft: true,
  farm: true,
  mine: true,
  roam: true,
  fish: false,
  tunnel: false
}

/** Everything the dashboard shows. Emits "change", "chat" and "log". */
class State extends EventEmitter {
  constructor () {
    super()
    this.data = {
      status: 'offline',
      username: '',
      server: '',
      job: 'Not connected',
      paused: false,
      position: null,
      health: 0,
      food: 0,
      level: 0,
      tasks: { ...DEFAULT_TASKS },
      followTarget: null,
      inventory: [],
      stats: { mobsDefeated: 0, blocksMined: 0, cropsHarvested: 0, itemsCrafted: 0, fishCaught: 0 }
    }
    this.chatLog = []
    this.events = []
  }

  set (patch) {
    Object.assign(this.data, patch)
    this.emit('change')
  }

  setTask (name, on) {
    if (!Object.hasOwn(this.data.tasks, name)) return false
    this.data.tasks[name] = Boolean(on)
    this.emit('change')
    return true
  }

  count (name, amount = 1) {
    this.data.stats[name] += amount
    this.emit('change')
  }

  chat (username, message) {
    const entry = { time: Date.now(), username, message }
    this.chatLog.push(entry)
    if (this.chatLog.length > 60) this.chatLog.shift()
    this.emit('chat', entry)
  }

  log (message, kind = 'info') {
    const entry = { time: Date.now(), message, kind }
    this.events.push(entry)
    if (this.events.length > 60) this.events.shift()
    this.emit('log', entry)
  }
}

module.exports = { State, DEFAULT_TASKS }
