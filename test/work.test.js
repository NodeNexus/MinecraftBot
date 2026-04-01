'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { Vec3 } = require('vec3')
const { startServer, startBot, until } = require('./helpers/server')
const { shelterPlan } = require('../src/jobs')

test('fights a zombie, but leaves an iron golem and a cow alone', { timeout: 30_000 }, async t => {
  const world = await startServer(t, { items: { iron_sword: 1 } })
  const { state, connection } = startBot(t, world.port, { tasks: { fight: true } })
  await until('joining', () => connection.brain)
  world.spawn(50, 'iron_golem', 10.5, 8.5)
  world.spawn(51, 'cow', 8.5, 10.5)
  world.spawn(52, 'zombie', 12.5, 12.5)
  await until('the zombie to fall', () => state.data.stats.mobsDefeated === 1, 20_000)
  assert.deepEqual([...new Set(world.attacked)], [52])
  assert.equal(connection.bot.heldItem.name, 'iron_sword')
})

test('harvests ripe wheat and replants it, but leaves young wheat', { timeout: 30_000 }, async t => {
  const field = [[8, 63, 11, 'farmland'], [8, 64, 11, 'wheat', { age: 7 }], [10, 63, 8, 'farmland'], [10, 64, 8, 'wheat', { age: 3 }]]
  const world = await startServer(t, { blocks: field, items: { wheat_seeds: 5 } })
  world.placing = 'wheat'
  const { state } = startBot(t, world.port, { tasks: { farm: true } })
  await until('replanting', () => world.placed.length > 0, 20_000)
  assert.deepEqual(world.dug, ['8,64,11'])
  assert.deepEqual(world.placed, ['8,64,11'])
  assert.equal(state.data.stats.cropsHarvested, 1)
})

test('cuts a wild tree, but not a log cabin', { timeout: 30_000 }, async t => {
  const cabin = [64, 65, 66].map(y => [6, y, 8, 'spruce_log'])
  const leaves = [[12, 66, 13], [12, 66, 11], [13, 66, 12], [11, 66, 12], [12, 67, 12]].map(at => [...at, 'oak_leaves', { persistent: false }])
  const world = await startServer(t, { blocks: [...cabin, [12, 64, 12, 'oak_log'], [12, 65, 12, 'oak_log'], ...leaves] })
  startBot(t, world.port, { tasks: { mine: true } })
  await until('both logs', () => world.dug.length === 2, 25_000)
  assert.deepEqual(world.dug.sort(), ['12,64,12', '12,65,12'])
})

test('mines ore only with a tool that can harvest it', { timeout: 30_000 }, async t => {
  const blocks = [[8, 64, 12, 'diamond_ore'], [12, 64, 8, 'coal_ore']]
  const world = await startServer(t, { blocks, items: { stone_pickaxe: 1 } })
  const { state } = startBot(t, world.port, { tasks: { mine: true } })
  await until('the coal', () => state.data.stats.blocksMined === 1, 20_000)
  await new Promise(resolve => setTimeout(resolve, 300))
  assert.deepEqual(world.dug, ['12,64,8'])
})

test('stop and go: does nothing while stopped', { timeout: 30_000 }, async t => {
  const world = await startServer(t, { blocks: [[8, 64, 12, 'coal_ore']], items: { iron_pickaxe: 1 } })
  const { connection, state } = startBot(t, world.port)
  await until('joining', () => connection.brain)
  world.say('Asha', '!stop')
  await until('the reply', () => world.said.length === 1)
  world.say('Asha', '!mine')
  await until('the second reply', () => world.said.length === 2)
  await new Promise(resolve => setTimeout(resolve, 500))
  assert.deepEqual(world.dug, [])
  world.say('Asha', '!go')
  await until('mining', () => state.data.stats.blocksMined === 1, 20_000)
})

test('shelter: every block has something finished to be placed against', () => {
  const feet = new Vec3(0, 64, 0)
  const solid = new Set()
  for (let x = -2; x <= 2; x++) for (let z = -2; z <= 2; z++) solid.add(`${x},63,${z}`)
  const plan = shelterPlan(feet)
  for (const { at, face } of plan) {
    const against = at.minus(face)
    assert.ok(solid.has(`${against.x},${against.y},${against.z}`), `${at} hangs in the air`)
    assert.ok(!at.equals(feet) && !at.equals(feet.offset(0, 1, 0)), 'the bot is not walled into a block')
    solid.add(`${at.x},${at.y},${at.z}`)
  }
  assert.equal(new Set(plan.map(({ at }) => String(at))).size, 25)
})
