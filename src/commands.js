'use strict'

const { orders } = require('./jobs')

const TOGGLES = { '!mine': 'mine', '!farm': 'farm', '!fish': 'fish', '!fight': 'fight', '!roam': 'roam', '!tunnel': 'tunnel', '!sleep': 'sleep' }
const HELP = 'Orders: !follow [player], !unfollow, !come, !home, !sethome, !shelter, !craft, !stop, !go, !inv, !pos. ' +
  `Switches: ${Object.keys(TOGGLES).join(', ')}`

/** Carries out a chat order and returns the reply, or null if the message is not an order. */
function runCommand ({ bot, brain, state }, username, message) {
  const [command, argument] = message.trim().split(/\s+/)
  const task = TOGGLES[command?.toLowerCase()]
  if (task) {
    state.setTask(task, !state.data.tasks[task])
    return `${task} is ${state.data.tasks[task] ? 'on' : 'off'}`
  }

  switch (command?.toLowerCase()) {
    case '!follow':
      state.set({ followTarget: argument ?? username, paused: false })
      return `Following ${state.data.followTarget}`
    case '!unfollow':
      state.set({ followTarget: null })
      brain.interrupt('told to stop following')
      return 'No longer following'
    case '!come': {
      const player = bot.players[username]?.entity
      if (!player) return 'I cannot see you. Come closer and ask again.'
      brain.order(orders.come(player.position.clone()))
      return 'On my way'
    }
    case '!home':
      brain.order(orders.home())
      return 'Going home'
    case '!sethome':
      state.home = bot.entity.position.clone()
      return 'This is home now'
    case '!shelter':
      brain.order(orders.shelter())
      return 'Building a shelter around me'
    case '!craft':
      brain.order(orders.craft())
      return 'Seeing what I can make'
    case '!stop':
      brain.orders = []
      state.set({ paused: true, followTarget: null })
      brain.interrupt('told to stop')
      return 'Stopped. Say !go to carry on.'
    case '!go':
      state.set({ paused: false })
      return 'Carrying on'
    case '!inv': {
      const items = bot.inventory.items().slice(0, 8).map(item => `${item.count} ${item.name.replaceAll('_', ' ')}`)
      return items.length ? `I have ${items.join(', ')}` : 'My inventory is empty'
    }
    case '!pos': {
      const { x, y, z } = bot.entity.position
      return `I am at ${Math.round(x)}, ${Math.round(y)}, ${Math.round(z)}`
    }
    case '!help':
      return HELP
    default:
      return null
  }
}

module.exports = { runCommand, TOGGLES }
