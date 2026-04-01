'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { readConfig } = require('../src/config')
const { plainText, kickAdvice } = require('../src/connection')

test('settings: sensible defaults with only a server address', () => {
  const config = readConfig({ MC_HOST: 'play.example.com', MC_OWNERS: ' Asha, Ravi ,' })
  assert.equal(config.port, 25565)
  assert.equal(config.version, false)
  assert.deepEqual(config.owners, ['Asha', 'Ravi'])
  assert.deepEqual(config.dashboard, { host: '127.0.0.1', port: 3000, password: '' })
})

test('settings: reports every problem at once', () => {
  assert.throws(() => readConfig({ MC_PORT: '99999', MC_USERNAME: 'a b', DASHBOARD_HOST: '0.0.0.0' }), error => {
    assert.deepEqual(error.problems.map(problem => problem.split(' ')[0]), ['MC_HOST', 'MC_USERNAME', 'DASHBOARD_PASSWORD', 'MC_PORT'])
    return true
  })
})

test('kicks: reads every message format', () => {
  assert.equal(plainText('{"text":"Server ","extra":[{"text":"closed"}]}'), 'Server closed')
  assert.equal(plainText({ type: 'compound', value: { translate: { type: 'string', value: 'multiplayer.disconnect.banned' } } }), 'multiplayer.disconnect.banned')
  assert.equal(plainText(undefined), '')
})

test('kicks: stays away after a ban or a whitelist refusal, waits after a duplicate login', () => {
  assert.match(kickAdvice('You are banned from this server').stop, /banned/)
  assert.match(kickAdvice('multiplayer.disconnect.not_whitelisted').stop, /whitelist/)
  assert.match(kickAdvice('You are not white-listed on this server!').stop, /whitelist/)
  assert.deepEqual(kickAdvice('multiplayer.disconnect.duplicate_login'), { wait: 'duplicate' })
  assert.deepEqual(kickAdvice('Server closed'), {})
})
