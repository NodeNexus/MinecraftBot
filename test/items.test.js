'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { betterArmour, bestFood, bestWeapon, surplus, nextCraft } = require('../src/items')

const stack = (name, count = 1) => ({ name, count })
const foods = require('prismarine-registry')('1.21.11').foodsByName

test('armour: puts on the best piece and leaves better armour alone', () => {
  const items = [stack('iron_chestplate'), stack('diamond_chestplate'), stack('leather_boots')]
  assert.deepEqual(betterArmour(items, []), { item: stack('diamond_chestplate'), dest: 'torso' })
  const worn = []
  worn[6] = stack('netherite_chestplate')
  worn[8] = stack('iron_boots')
  assert.equal(betterArmour(items, worn), null)
})

test('food: picks the most filling safe food', () => {
  assert.equal(bestFood([stack('bread'), stack('cooked_beef'), stack('rotten_flesh')], foods).name, 'cooked_beef')
  assert.equal(bestFood([stack('rotten_flesh'), stack('golden_apple'), stack('stone')], foods), null)
})

test('weapon: best sword first, then an axe', () => {
  assert.equal(bestWeapon([stack('stone_sword'), stack('diamond_axe'), stack('iron_sword')]).name, 'iron_sword')
  assert.equal(bestWeapon([stack('diamond_axe'), stack('dirt')]).name, 'diamond_axe')
  assert.equal(bestWeapon([stack('iron_pickaxe')]), null)
})

test('spare blocks: keeps two stacks and counts all of them together', () => {
  assert.equal(surplus([stack('dirt', 64), stack('dirt', 64)]), null)
  assert.deepEqual(surplus([stack('dirt', 64), stack('dirt', 64), stack('dirt', 10)]), { name: 'dirt', count: 10 })
  assert.equal(surplus([stack('diamond', 64), stack('diamond', 64), stack('diamond', 64)]), null)
})

test('crafting: goes from logs to a pickaxe one step at a time', () => {
  assert.equal(nextCraft([stack('oak_log', 4)], false), 'oak_planks')
  assert.equal(nextCraft([stack('oak_planks', 12)], false), 'stick')
  assert.equal(nextCraft([stack('oak_planks', 10), stack('stick', 4)], false), 'crafting_table')
  assert.equal(nextCraft([stack('oak_planks', 6), stack('stick', 4)], true), 'wooden_pickaxe')
})

test('crafting: upgrades to the best material it can pay for, and does not downgrade', () => {
  const items = [stack('wooden_pickaxe'), stack('cobblestone', 20), stack('iron_ingot', 3), stack('stick', 9)]
  assert.equal(nextCraft(items, true), 'iron_pickaxe')
  const equipped = [stack('diamond_pickaxe'), stack('diamond_sword'), stack('diamond_axe'), stack('iron_ingot', 9), stack('stick', 9)]
  assert.equal(nextCraft(equipped, true), null)
})

test('crafting: torches, a furnace and bread once the tools are done', () => {
  const tools = [stack('iron_pickaxe'), stack('iron_sword'), stack('iron_axe')]
  assert.equal(nextCraft([...tools, stack('coal', 2), stack('stick', 2)], false), 'torch')
  assert.equal(nextCraft([...tools, stack('cobblestone', 16)], true), 'furnace')
  assert.equal(nextCraft([...tools, stack('wheat', 3)], true), 'bread')
  assert.equal(nextCraft([...tools, stack('wheat', 3)], false), null)
})

test('crafting: every name it can answer with exists in the game', () => {
  const { itemsByName } = require('prismarine-registry')('1.21.11')
  for (const wood of ['oak_log', 'cherry_log', 'crimson_stem', 'stripped_spruce_log', 'pale_oak_log']) {
    assert.ok(itemsByName[nextCraft([stack(wood, 4)], false)], wood)
  }
})
