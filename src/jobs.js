'use strict'

const { Vec3 } = require('vec3')
const { goals, Movements } = require('mineflayer-pathfinder')
const { sleep } = require('./brain')
const { betterArmour, bestFood, bestWeapon, surplus, nextCraft } = require('./items')

// Only monsters a sword can deal with. Neutral mobs (endermen, piglins), golems, animals and anything that flies
// or is far too strong are left alone. Creepers are avoided instead, see "escape".
const FIGHTS = new Set(['zombie', 'zombie_villager', 'husk', 'drowned', 'skeleton', 'stray', 'bogged', 'parched',
  'wither_skeleton', 'spider', 'cave_spider', 'silverfish', 'endermite', 'slime', 'magma_cube', 'witch', 'pillager',
  'vindicator', 'hoglin', 'zoglin', 'piglin_brute'])

const CROPS = {
  wheat: { ripe: 7, seed: 'wheat_seeds' },
  carrots: { ripe: 7, seed: 'carrot' },
  potatoes: { ripe: 7, seed: 'potato' },
  beetroots: { ripe: 3, seed: 'beetroot_seeds' }
}
const SIDES = [new Vec3(0, 1, 0), new Vec3(1, 0, 0), new Vec3(-1, 0, 0), new Vec3(0, 0, 1), new Vec3(0, 0, -1), new Vec3(0, -1, 0)]
const isAir = block => !block || block.name.endsWith('air')
const isNight = bot => bot.time.timeOfDay >= 12541 && bot.time.timeOfDay <= 23458
const distance = (bot, thing) => bot.entity.position.distanceTo(thing.position)
const has = (bot, name) => bot.inventory.items().find(item => item.name === name)

/** Walking never breaks or places blocks, so the bot does not tunnel through someone's house. */
function movements (bot) {
  const gentle = new Movements(bot)
  gentle.canDig = false
  gentle.allow1by1towers = false
  gentle.scafoldingBlocks = []
  const digging = new Movements(bot)
  return { gentle, digging }
}

/** Stops whatever the body is doing. Called when a job is interrupted. */
function halt (bot) {
  try { bot.pvp?.forceStop() } catch {}
  try { bot.pathfinder?.setGoal(null) } catch {}
  try { if (bot.targetDigBlock) bot.stopDigging() } catch {}
  try { if (bot.isSleeping) bot.wake().catch(() => {}) } catch {}
}

async function walk ({ bot, moves }, goal, signal, { dig = false } = {}) {
  signal.throwIfAborted()
  bot.pathfinder.setMovements(dig ? moves.digging : moves.gentle)
  await bot.pathfinder.goto(goal)
  signal.throwIfAborted()
}

/** Walks to a block, breaks it with the best tool and picks up what drops. */
async function breakBlock (context, block, signal, options) {
  const { bot } = context
  const { x, y, z } = block.position
  // Crops are not solid, so looking for a line of sight to one never succeeds. Standing next to it is enough.
  const goal = block.boundingBox === 'block' ? new goals.GoalLookAtBlock(block.position, bot.world, { reach: 4 }) : new goals.GoalNear(x, y, z, 2)
  await walk(context, goal, signal, options)
  const tool = bot.pathfinder.bestHarvestTool(block)
  if (tool) await bot.equip(tool, 'hand')
  signal.throwIfAborted()
  await bot.dig(block)
  await sleep(400)
  signal.throwIfAborted()
  const drops = Object.values(bot.entities).filter(entity => entity.name === 'item' && entity.position.distanceTo(block.position) < 3)
  for (const drop of drops) {
    // A drop can roll somewhere unreachable or be picked up on the way. Neither is a reason to give up on the job.
    await walk(context, new goals.GoalNear(drop.position.x, drop.position.y, drop.position.z, 1), signal, options)
      .catch(() => signal.throwIfAborted())
  }
}

/** True if the block has an open side, so it only goes for ore a player could see as well. */
const exposed = (bot, block) => SIDES.some(side => isAir(bot.blockAt(block.position.plus(side))))

function nearestBlock (bot, matching, { range = 16, count = 24, accept = () => true }) {
  for (const position of bot.findBlocks({ matching, maxDistance: range, count })) {
    const block = bot.blockAt(position)
    if (block && accept(block)) return block
  }
  return null
}

function hostileNearby ({ bot, state }) {
  const guarded = state.data.followTarget && bot.players[state.data.followTarget]?.entity
  const range = entity => Math.min(distance(bot, entity), guarded ? guarded.position.distanceTo(entity.position) + 4 : Infinity)
  return Object.values(bot.entities)
    .filter(entity => FIGHTS.has(entity.name) && range(entity) < 10)
    .sort((a, b) => distance(bot, a) - distance(bot, b))[0]
}

const jobs = [
  {
    name: 'escape',
    label: 'Backing away',
    limit: 8_000,
    rest: 1_000,
    restAfterFailure: 3_000,
    ready ({ bot }) {
      return Object.values(bot.entities).find(entity =>
        (entity.name === 'creeper' && distance(bot, entity) < 6) ||
        (FIGHTS.has(entity.name) && bot.health <= 6 && distance(bot, entity) < 8))
    },
    run: (context, threat, signal) => walk(context, new goals.GoalInvert(new goals.GoalFollow(threat, 12)), signal)
  },
  {
    name: 'eat',
    label: 'Eating',
    task: 'eat',
    limit: 6_000,
    ready ({ bot }) {
      const hungry = bot.food <= 14 || (bot.health <= 14 && bot.food < 20)
      return hungry && bestFood(bot.inventory.items(), bot.registry.foodsByName)
    },
    async run ({ bot }, food, signal) {
      await bot.equip(food, 'hand')
      signal.throwIfAborted()
      await bot.consume()
    }
  },
  {
    name: 'fight',
    label: 'Fighting',
    task: 'fight',
    limit: 30_000,
    restAfterFailure: 5_000,
    ready: hostileNearby,
    async run ({ bot, state, moves }, target, signal) {
      const weapon = bestWeapon(bot.inventory.items())
      if (weapon) await bot.equip(weapon, 'hand')
      signal.throwIfAborted()
      const listeners = {}
      try {
        await new Promise((resolve, reject) => {
          listeners.entityDead = entity => { if (entity === target) { state.count('mobsDefeated'); resolve() } }
          listeners.entityGone = entity => { if (entity === target) resolve() }
          listeners.physicsTick = () => { if (distance(bot, target) > 24) resolve() }
          for (const [name, listener] of Object.entries(listeners)) bot.on(name, listener)
          signal.addEventListener('abort', () => reject(signal.reason), { once: true })
          bot.pvp.movements = moves.gentle
          bot.pvp.attack(target).catch(reject)
        })
      } finally {
        for (const [name, listener] of Object.entries(listeners)) bot.removeListener(name, listener)
        bot.pvp.forceStop()
      }
    }
  },
  {
    name: 'order',
    label: 'Following an order',
    limit: 120_000,
    ready: ({ brain }) => brain.orders[0],
    async run (context, order, signal) {
      context.state.set({ job: order.label })
      try {
        await order.run(context, signal)
      } catch (error) {
        context.bot.chat(`I could not finish that: ${error.message}`)
      } finally {
        context.brain.orders = context.brain.orders.filter(other => other !== order)
      }
    }
  },
  {
    name: 'sleep',
    label: 'Sleeping',
    task: 'sleep',
    limit: 660_000,
    restAfterFailure: 60_000,
    ready: ({ bot }) => isNight(bot) && !bot.isSleeping &&
      bot.findBlock({ matching: block => bot.isABed(block), maxDistance: 24 }),
    async run (context, bed, signal) {
      const { bot } = context
      await walk(context, new goals.GoalNear(bed.position.x, bed.position.y, bed.position.z, 2), signal)
      await bot.sleep(bed)
      if (bot.isSleeping) await new Promise(resolve => bot.once('wake', resolve))
    }
  },
  {
    name: 'follow',
    label: 'Following',
    limit: 60_000,
    restAfterFailure: 3_000,
    ready ({ bot, state }) {
      const player = bot.players[state.data.followTarget]?.entity
      return player && distance(bot, player) > 4 && player
    },
    async run ({ bot, moves }, player, signal) {
      bot.pathfinder.setMovements(moves.gentle)
      bot.pathfinder.setGoal(new goals.GoalFollow(player, 2), true)
      while (player.isValid && distance(bot, player) > 3) {
        await sleep(250)
        signal.throwIfAborted()
      }
      bot.pathfinder.setGoal(null)
    }
  },
  {
    name: 'armour',
    label: 'Putting on armour',
    task: 'armour',
    limit: 6_000,
    ready: ({ bot }) => betterArmour(bot.inventory.items(), bot.inventory.slots),
    run: ({ bot }, { item, dest }) => bot.equip(item, dest)
  },
  {
    name: 'craft',
    label: 'Crafting',
    task: 'craft',
    rest: 5_000,
    restAfterFailure: 60_000,
    ready (context) {
      const table = findTable(context.bot)
      return nextCraft(context.bot.inventory.items(), Boolean(table))
    },
    run: craft
  },
  {
    name: 'tidy',
    label: 'Dropping spare blocks',
    limit: 10_000,
    rest: 30_000,
    ready: ({ bot }) => surplus(bot.inventory.items()),
    run: ({ bot }, { name, count }) => bot.toss(bot.registry.itemsByName[name].id, null, count)
  },
  {
    name: 'fish',
    label: 'Fishing',
    task: 'fish',
    rest: 1_000,
    limit: 90_000,
    ready ({ bot, state }) {
      if (state.data.followTarget || !has(bot, 'fishing_rod')) return null
      return nearestBlock(bot, block => block.name === 'water', {
        range: 6, accept: block => isAir(bot.blockAt(block.position.offset(0, 1, 0)))
      })
    },
    async run ({ bot, state }, water, signal) {
      await bot.equip(has(bot, 'fishing_rod'), 'hand')
      await bot.lookAt(water.position.offset(0.5, 1, 0.5), true)
      signal.throwIfAborted()
      // Reel in if something interrupts the wait
      signal.addEventListener('abort', () => { if (bot.heldItem?.name === 'fishing_rod') bot.activateItem() }, { once: true })
      await bot.fish()
      state.count('fishCaught')
    }
  },
  {
    name: 'farm',
    label: 'Farming',
    task: 'farm',
    ready ({ bot, state }) {
      if (state.data.followTarget) return null
      const ripe = bot.findBlock({
        matching: block => CROPS[block.name] && Number(block.getProperties().age) === CROPS[block.name].ripe, maxDistance: 16
      })
      if (ripe) return { crop: ripe }
      const seed = Object.values(CROPS).map(crop => has(bot, crop.seed)).find(Boolean)
      const soil = seed && nearestBlock(bot, block => block.name === 'farmland', {
        accept: block => isAir(bot.blockAt(block.position.offset(0, 1, 0)))
      })
      return soil && { soil, seed: seed.name }
    },
    async run (context, { crop, soil, seed }, signal) {
      if (crop) {
        await breakBlock(context, crop, signal)
        context.state.count('cropsHarvested')
        soil = context.bot.blockAt(crop.position.offset(0, -1, 0))
        seed = CROPS[crop.name].seed
      }
      await plant(context, soil, seed, signal)
    }
  },
  {
    name: 'ore',
    label: 'Mining ore',
    task: 'mine',
    ready ({ bot, state }) {
      if (state.data.followTarget) return null
      return nearestBlock(bot, block => block.name.endsWith('_ore'), {
        range: 12, accept: block => exposed(bot, block) && block.canHarvest(bot.pathfinder.bestHarvestTool(block)?.type ?? null)
      })
    },
    async run (context, block, signal) {
      await breakBlock(context, block, signal, { dig: true })
      context.state.count('blocksMined')
    }
  },
  {
    name: 'chop',
    label: 'Chopping wood',
    task: 'mine',
    ready ({ bot, state }) {
      if (state.data.followTarget) return null
      return nearestBlock(bot, block => /_log$/.test(block.name) && !block.name.startsWith('stripped_'), { accept: block => wildTree(bot, block) })
    },
    async run (context, block, signal) {
      await breakBlock(context, block, signal)
      context.state.count('blocksMined')
    }
  },
  {
    name: 'tunnel',
    label: 'Tunnelling for diamonds',
    task: 'tunnel',
    limit: 180_000,
    ready ({ bot, state }) {
      if (state.data.followTarget || bot.game.minY > -60) return null
      return ['iron_pickaxe', 'diamond_pickaxe', 'netherite_pickaxe'].some(name => has(bot, name))
    },
    async run (context, _, signal) {
      const { bot } = context
      const level = -54
      if (bot.entity.position.y > level + 2) return walk(context, new goals.GoalY(level), signal, { dig: true })
      // Diamonds uncovered along the way are picked up by the ore job, which is more urgent than this one
      context.heading ??= Math.floor(Math.random() * 4)
      const [dx, dz] = [[1, 0], [0, 1], [-1, 0], [0, -1]][context.heading]
      const { x, y, z } = bot.entity.position
      try {
        await walk(context, new goals.GoalNear(x + dx * 8, y, z + dz * 8, 1), signal, { dig: true })
      } catch (error) {
        context.heading = (context.heading + 1) % 4 // lava or bedrock ahead: turn
        throw error
      }
    }
  },
  {
    name: 'roam',
    label: 'Looking for things to do',
    task: 'roam',
    limit: 45_000,
    rest: 30_000,
    ready: ({ state }) => !state.data.followTarget,
    run (context, _, signal) {
      const home = context.state.home ?? context.bot.entity.position
      const angle = Math.random() * Math.PI * 2
      const reach = 8 + Math.random() * 24
      return walk(context, new goals.GoalNearXZ(home.x + Math.cos(angle) * reach, home.z + Math.sin(angle) * reach, 2), signal)
    }
  }
]

/** Logs next to leaves that grew there. Leaves placed by a player are marked persistent, and cabins have none. */
function wildTree (bot, log) {
  return bot.findBlocks({
    point: log.position,
    matching: block => block.name.endsWith('_leaves') && String(block.getProperties().persistent) !== 'true',
    maxDistance: 5,
    count: 4
  }).length >= 4
}

async function plant (context, soil, seedName, signal) {
  const { bot } = context
  const seed = has(bot, seedName)
  if (!seed || soil?.name !== 'farmland' || !isAir(bot.blockAt(soil.position.offset(0, 1, 0)))) return
  await walk(context, new goals.GoalNear(soil.position.x, soil.position.y + 1, soil.position.z, 2), signal)
  await bot.equip(seed, 'hand')
  signal.throwIfAborted()
  await bot.placeBlock(soil, new Vec3(0, 1, 0))
}

const findTable = bot => bot.findBlock({ matching: bot.registry.blocksByName.crafting_table.id, maxDistance: 16 })

async function craft (context, name, signal) {
  const { bot, state } = context
  const id = bot.registry.itemsByName[name].id
  let table = null
  let recipe = bot.recipesFor(id, null, 1, null)[0]
  if (!recipe) {
    table = findTable(bot) ?? await placeTable(context, signal)
    if (!table) throw new Error('there is no room for a crafting table here')
    await walk(context, new goals.GoalNear(table.position.x, table.position.y, table.position.z, 2), signal)
    recipe = bot.recipesFor(id, null, 1, table)[0]
  }
  if (!recipe) throw new Error(`the ingredients for ${name.replaceAll('_', ' ')} are missing`)
  await bot.craft(recipe, 1, table)
  state.count('itemsCrafted')
  state.log(`Crafted ${name.replaceAll('_', ' ')}`, 'good')
}

async function placeTable ({ bot }, signal) {
  const table = has(bot, 'crafting_table')
  const feet = bot.entity.position.floored()
  for (const side of [new Vec3(1, 0, 0), new Vec3(-1, 0, 0), new Vec3(0, 0, 1), new Vec3(0, 0, -1)]) {
    const floor = bot.blockAt(feet.plus(side).offset(0, -1, 0))
    if (!table || !isAir(bot.blockAt(feet.plus(side))) || floor?.boundingBox !== 'block') continue
    await bot.equip(table, 'hand')
    signal.throwIfAborted()
    await bot.placeBlock(floor, new Vec3(0, 1, 0))
    return bot.blockAt(feet.plus(side))
  }
  return null
}

/** The blocks of a small hut around `feet`, each with the finished block it is placed against. */
function shelterPlan (feet) {
  const ring = [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [-1, -1], [1, -1]]
  const plan = []
  for (const height of [0, 1, 2]) {
    for (const [x, z] of ring) plan.push({ at: feet.offset(x, height, z), face: new Vec3(0, 1, 0) })
  }
  plan.push({ at: feet.offset(0, 2, 0), face: new Vec3(-1, 0, 0) }) // the middle of the roof, held by its east side
  return plan
}

const BUILDING = /(_planks|^cobblestone|^cobbled_deepslate|^dirt)$/

async function buildShelter (context, signal) {
  const { bot } = context
  const plan = shelterPlan(bot.entity.position.floored()).filter(({ at }) => isAir(bot.blockAt(at)))
  const supply = bot.inventory.items().filter(item => BUILDING.test(item.name)).reduce((sum, item) => sum + item.count, 0)
  if (supply < plan.length) throw new Error(`I need ${plan.length} planks, cobblestone or dirt and have ${supply}`)
  for (const { at, face } of plan) {
    await bot.equip(bot.inventory.items().find(item => BUILDING.test(item.name)), 'hand')
    signal.throwIfAborted()
    await bot.placeBlock(bot.blockAt(at.minus(face)), face)
  }
}

/** One-off orders from chat or the dashboard. */
const orders = {
  come: position => ({
    label: 'Coming over',
    run: (context, signal) => walk(context, new goals.GoalNear(position.x, position.y, position.z, 2), signal)
  }),
  home: () => ({
    label: 'Going home',
    run (context, signal) {
      const { home } = context.state
      return walk(context, new goals.GoalNear(home.x, home.y, home.z, 2), signal)
    }
  }),
  craft: () => ({
    label: 'Crafting',
    async run (context, signal) {
      const name = nextCraft(context.bot.inventory.items(), Boolean(findTable(context.bot)))
      if (!name) throw new Error('there is nothing useful to craft from what I carry')
      await craft(context, name, signal)
    }
  }),
  shelter: () => ({ label: 'Building a shelter', run: buildShelter })
}

module.exports = { jobs, orders, movements, halt, shelterPlan, FIGHTS }
