'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { startServer, startBot, until, VERSION } = require('./helpers/server')

test('joins, signs in with the login plugin and obeys only its owner', async t => {
  const world = await startServer(t)
  const { state, connection } = startBot(t, world.port, { loginPassword: 'hunter2' })
  await until('the bot is in the world', () => connection.brain)
  await until('the login', () => world.said.includes('/login hunter2'))
  assert.equal(state.data.status, 'online')

  world.say('Stranger', '!pos')
  world.say('Asha', '!pos')
  await until('a reply', () => world.said.some(message => message.startsWith('I am at')))
  assert.deepEqual(world.said.slice(1), ['I am at 9, 64, 9'], 'one reply, to the owner only')
  assert.deepEqual(state.chatLog.map(entry => entry.username), ['Stranger', 'Asha'])
})

test('reconnects after a disconnect with a single brain, and the old one is stopped', async t => {
  const world = await startServer(t)
  const { connection } = startBot(t, world.port)
  const brains = []
  for (let round = 1; round <= 3; round++) {
    await until(`join ${round}`, () => world.joins === round && connection.brain)
    brains.push(connection.brain)
    if (round < 3) world.clients[0].end('Server closed')
    if (round < 3) await until('the disconnect', () => connection.brain !== brains[round - 1])
  }
  assert.deepEqual(brains.map(brain => brain.running), [false, false, true])
  assert.equal(new Set(brains).size, 3)
})

test('keeps trying while the server is down, and detects its version once it is up', async t => {
  const closed = await startServer(t)
  const { port } = closed
  await new Promise(resolve => closed.server.socketServer.close(resolve))
  const { state } = startBot(t, port, { version: false })
  await until('two failed attempts', () => state.events.filter(event => event.message.startsWith('Trying again')).length >= 2)
  assert.notEqual(state.data.status, 'online')

  const world = await startServer(t)
  const second = startBot(t, world.port, { version: false })
  await until('joining', () => second.connection.brain)
  assert.equal(second.connection.bot.version, VERSION)
})

test('stays away after a ban', async t => {
  const world = await startServer(t)
  const { state, connection } = startBot(t, world.port)
  await until('joining', () => connection.brain)
  world.clients[0].end('You are banned from this server')
  await until('the bot to stop', () => state.data.status === 'stopped')
  await new Promise(resolve => setTimeout(resolve, 600))
  assert.equal(world.joins, 1)
  assert.match(state.events.at(-1).message, /has banned this account/)
})
