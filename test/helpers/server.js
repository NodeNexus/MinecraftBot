'use strict'

// A tiny Minecraft server for the tests: one flat field, one player at a time.
// It speaks the real protocol, so the bot joins it exactly as it joins a normal server.

const { once } = require('node:events')
const mc = require('minecraft-protocol')
const { Vec3 } = require('vec3')
const { State } = require('../../src/state')
const { Connection } = require('../../src/connection')

const VERSION = '1.21.11'
const registry = require('prismarine-registry')(VERSION)
const Chunk = require('prismarine-chunk')(VERSION)
const Item = require('prismarine-item')(registry)

const block = (name, properties) => {
  const { minStateId, maxStateId, defaultState } = registry.blocksByName[name]
  if (!properties) return defaultState
  const Block = require('prismarine-block')(registry)
  for (let id = minStateId; id <= maxStateId; id++) {
    const found = Block.fromStateId(id, 0).getProperties()
    if (Object.entries(properties).every(([key, value]) => String(found[key]) === String(value))) return id
  }
  throw new Error(`${name} has no such state`)
}

/** `blocks` is a list of [x, y, z, name, properties]. The ground is at y = 63 and the bot starts at 8.5, 64, 8.5. */
async function startServer (t, { blocks = [], items = {}, health = 20, food = 20, time = 1000 } = {}) {
  const server = mc.createServer({ 'online-mode': false, version: VERSION, host: '127.0.0.1', port: 0, 'max-players': 5 })
  await once(server, 'listening')
  const field = new Map(blocks.map(([x, y, z, name, properties]) => [`${x},${y},${z}`, block(name, properties)]))
  const world = {
    port: server.socketServer.address().port,
    server,
    clients: [],
    joins: 0,
    said: [],
    dug: [],
    placed: [],
    attacked: [],
    send (name, packet) { for (const client of world.clients) client.write(name, packet) },
    say (username, message) {
      world.send('profileless_chat', {
        message: { type: 'compound', name: '', value: { text: { type: 'string', value: message } } },
        type: { chatType: 0 },
        name: { type: 'compound', name: '', value: { text: { type: 'string', value: username } } }
      })
    },
    spawn (id, name, x, z) {
      world.send('spawn_entity', {
        entityId: id, objectUUID: `00000000-0000-4000-8000-${String(id).padStart(12, '0')}`, type: registry.entitiesByName[name].internalId,
        x, y: 64, z, velocity: { x: 0, y: 0, z: 0 }, pitch: 0, yaw: 0, headPitch: 0, objectData: 0
      })
    }
  }

  const chunk = cx => cz => {
    const made = new Chunk({ minY: -64, worldHeight: 384 })
    for (let x = 0; x < 16; x++) {
      for (let z = 0; z < 16; z++) {
        made.setBlockStateId(new Vec3(x, 63, z), block('grass_block'))
        for (let y = 60; y < 63; y++) made.setBlockStateId(new Vec3(x, y, z), block('stone'))
      }
    }
    for (const [key, state] of field) {
      const [x, y, z] = key.split(',').map(Number)
      if (Math.floor(x / 16) === cx && Math.floor(z / 16) === cz) made.setBlockStateId(new Vec3(x & 15, y, z & 15), state)
    }
    const light = made.dumpLight()
    return { x: cx, z: cz, heightmaps: [], chunkData: made.dump(), blockEntities: [], ...light }
  }

  server.on('playerJoin', client => {
    world.joins++
    world.clients = [client]
    client.on('error', () => {})
    client.write('login', { ...registry.loginPacket, entityId: 1 })
    client.write('update_time', { age: 0n, time: BigInt(time), tickDayTime: true })
    for (const cx of [-1, 0, 1]) for (const cz of [-1, 0, 1]) client.write('map_chunk', chunk(cx)(cz))
    client.write('position', { teleportId: 1, x: 8.5, y: 64, z: 8.5, dx: 0, dy: 0, dz: 0, yaw: 0, pitch: 0, flags: 0 })
    const slots = Array.from({ length: 46 }, () => Item.toNotch(null))
    Object.entries(items).forEach(([name, count], index) => { slots[36 + index] = Item.toNotch(new Item(registry.itemsByName[name].id, count)) })
    client.write('window_items', { windowId: 0, stateId: 1, items: slots, carriedItem: Item.toNotch(null) })
    client.write('update_health', { health, food, foodSaturation: 5 })

    client.on('chat_message', ({ message }) => world.said.push(message))
    client.on('chat_command', ({ command }) => world.said.push(`/${command}`))
    client.on('chat_command_signed', ({ command }) => world.said.push(`/${command}`))
    client.on('block_dig', ({ status, location, sequence }) => {
      if (status === 2) {
        world.dug.push(`${location.x},${location.y},${location.z}`)
        client.write('block_change', { location, type: 0 })
      }
      client.write('acknowledge_player_digging', { sequenceId: sequence })
    })
    client.on('block_place', ({ location, direction, sequence }) => {
      const at = new Vec3(location.x, location.y, location.z).plus([[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]].map(side => new Vec3(...side))[direction])
      world.placed.push(`${at.x},${at.y},${at.z}`)
      client.write('acknowledge_player_digging', { sequenceId: sequence })
      client.write('block_change', { location: at, type: block(world.placing ?? 'oak_planks') })
    })
    const hit = target => {
      world.attacked.push(target)
      if (world.attacked.filter(id => id === target).length < 2) return
      client.write('entity_status', { entityId: target, entityStatus: 3 })
      client.write('entity_destroy', { entityIds: [target] })
    }
    client.on('use_entity', ({ target, mouse }) => { if (mouse === 1) hit(target) })
    client.on('attack', ({ target, entityId }) => hit(target ?? entityId))
  })

  t.after(() => { for (const client of world.clients) client.end('test over'); server.close() })
  return world
}

/** Connects a bot to the test server with short waiting times. */
function startBot (t, port, { tasks = {}, delays = {}, ...config } = {}) {
  const state = new State()
  for (const name of Object.keys(state.data.tasks)) state.data.tasks[name] = Boolean(tasks[name])
  const connection = new Connection({
    config: { host: '127.0.0.1', port, version: VERSION, username: 'HelperBot', auth: 'offline', loginPassword: '', owners: ['Asha'], ...config },
    state,
    delays: { retry: 60, longest: 200, duplicate: 400, settled: 60_000, login: 20, tick: 50, ...delays }
  })
  t.after(() => connection.stop())
  connection.start()
  return { state, connection }
}

async function until (what, check, limit = 15_000) {
  const start = Date.now()
  while (!check()) {
    if (Date.now() - start > limit) throw new Error(`Waited too long: ${what}`)
    await new Promise(resolve => setTimeout(resolve, 20))
  }
}

module.exports = { startServer, startBot, until, VERSION }
