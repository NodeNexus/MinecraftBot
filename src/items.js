'use strict'

// Decisions about items. These functions only look at names and counts, so they are easy to test.

const ARMOUR = [
  { dest: 'head', slot: 5, pattern: /_helmet$/ },
  { dest: 'torso', slot: 6, pattern: /_chestplate$/ },
  { dest: 'legs', slot: 7, pattern: /_leggings$/ },
  { dest: 'feet', slot: 8, pattern: /_boots$/ }
]
const ARMOUR_TIERS = ['leather', 'golden', 'chainmail', 'copper', 'turtle', 'iron', 'diamond', 'netherite']
const TOOL_TIERS = ['wooden', 'golden', 'stone', 'copper', 'iron', 'diamond', 'netherite']

const tier = (name, tiers) => tiers.indexOf(String(name ?? '').split('_')[0])

/** The next piece of armour worth putting on, or null. `worn` is indexed by inventory slot. */
function betterArmour (items, worn) {
  for (const { dest, slot, pattern } of ARMOUR) {
    const best = items.filter(item => pattern.test(item.name))
      .sort((a, b) => tier(b.name, ARMOUR_TIERS) - tier(a.name, ARMOUR_TIERS))[0]
    if (best && tier(best.name, ARMOUR_TIERS) > tier(worn[slot]?.name, ARMOUR_TIERS)) return { item: best, dest }
  }
  return null
}

// These poison, teleport or are too valuable to eat for hunger
const NOT_FOOD = new Set(['rotten_flesh', 'spider_eye', 'poisonous_potato', 'pufferfish', 'chicken', 'suspicious_stew',
  'chorus_fruit', 'golden_apple', 'enchanted_golden_apple', 'golden_carrot'])

/** The most filling safe food in the inventory. `foods` is the registry's foodsByName. */
function bestFood (items, foods) {
  return items.filter(item => foods[item.name] && !NOT_FOOD.has(item.name))
    .sort((a, b) => foods[b.name].effectiveQuality - foods[a.name].effectiveQuality)[0] ?? null
}

/** The best sword, or the best axe if there is no sword. */
function bestWeapon (items) {
  const pick = kind => items.filter(item => item.name.endsWith(kind))
    .sort((a, b) => tier(b.name, TOOL_TIERS) - tier(a.name, TOOL_TIERS))[0]
  return pick('_sword') ?? pick('_axe') ?? null
}

const JUNK = ['dirt', 'cobblestone', 'cobbled_deepslate', 'gravel', 'sand', 'granite', 'diorite', 'andesite', 'tuff', 'netherrack']

/** Common blocks beyond two stacks, as { name, count }, or null. */
function surplus (items, keep = 128) {
  const counts = countItems(items)
  for (const name of JUNK) if ((counts[name] ?? 0) > keep) return { name, count: counts[name] - keep }
  return null
}

function countItems (items) {
  const counts = {}
  for (const item of items) counts[item.name] = (counts[item.name] ?? 0) + item.count
  return counts
}

const TOOLS = [{ kind: 'pickaxe', material: 3, sticks: 2 }, { kind: 'sword', material: 2, sticks: 1 }, { kind: 'axe', material: 3, sticks: 2 }]
const MATERIALS = [['diamond', 'diamond'], ['iron', 'iron_ingot'], ['stone', 'cobblestone'], ['wooden', 'planks']]

/**
 * What to craft next, or null. Better tools come first, then sticks, planks or a crafting table when they are
 * what a tool is waiting for, then torches, a furnace and bread.
 */
function nextCraft (items, hasTable) {
  const have = countItems(items)
  const matching = pattern => Object.keys(have).filter(name => pattern.test(name))
  const total = pattern => matching(pattern).reduce((sum, name) => sum + have[name], 0)
  const planks = total(/_planks$/)
  const logs = total(/_(log|stem)$/)
  const sticks = have.stick ?? 0
  const table = hasTable || (have.crafting_table ?? 0) > 0

  const planksFromLog = () => {
    const log = matching(/_(log|stem)$/)[0]
    return log ? log.replace(/^stripped_/, '').replace(/_(log|stem)$/, '_planks') : null
  }
  const plankKind = needed => matching(/_planks$/).find(name => have[name] >= needed)

  for (const { kind, material, sticks: needSticks } of TOOLS) {
    const owned = Math.max(-1, ...matching(new RegExp(`_${kind}$`)).map(name => tier(name, TOOL_TIERS)))
    for (const [prefix, source] of MATERIALS) {
      if (tier(prefix, TOOL_TIERS) <= owned) break
      const wooden = source === 'planks'
      // Wood also has to cover the sticks and, if there is none, the crafting table
      const available = wooden ? planks + logs * 4 : have[source] ?? 0
      const wood = (wooden ? material : 0) + (sticks < needSticks ? 2 : 0) + (table ? 0 : 4)
      if (available < material || planks + logs * 4 < wood) continue
      if (planks < wood) return planksFromLog()
      if (sticks < needSticks) return 'stick'
      if (!table) return plankKind(4) ? 'crafting_table' : planksFromLog()
      return `${prefix}_${kind}`
    }
  }
  if ((have.torch ?? 0) < 16 && ((have.coal ?? 0) > 0 || (have.charcoal ?? 0) > 0) && sticks > 0) return 'torch'
  if (table && !have.furnace && (have.cobblestone ?? 0) >= 16) return 'furnace'
  if (table && (have.wheat ?? 0) >= 3) return 'bread'
  return null
}

module.exports = { betterArmour, bestFood, bestWeapon, surplus, countItems, nextCraft }
