'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { Brain, sleep } = require('../src/brain')
const { State } = require('../src/state')

/** A brain with a 5 ms heartbeat. `ready` says which jobs want to run, `ran` records what did. */
function setUp (jobs) {
  const state = new State()
  const halted = []
  const brain = new Brain({ context: { state }, jobs, halt: () => halted.push(brain.current.job.name), tick: 5, settle: 20 })
  return { state, brain, halted }
}
const until = async (check, limit = 1000) => {
  const start = Date.now()
  while (!check()) {
    if (Date.now() - start > limit) assert.fail('waited too long')
    await sleep(2)
  }
}

test('runs one job at a time, most urgent first', async () => {
  const ran = []
  let running = 0
  const job = (name, times) => ({
    name,
    label: name,
    ready: () => times > 0,
    async run () { times--; assert.equal(++running, 1); await sleep(8); running--; ran.push(name) }
  })
  const { brain } = setUp([job('eat', 2), job('farm', 1), job('roam', 1)])
  brain.start()
  await until(() => ran.length === 4)
  await brain.stop()
  assert.deepEqual(ran, ['eat', 'eat', 'farm', 'roam'])
})

test('something more urgent interrupts, and the first job resumes afterwards', async () => {
  let hungry = false
  const ran = []
  const eat = { name: 'eat', label: 'Eating', ready: () => hungry, async run () { hungry = false; ran.push('eat') } }
  const roam = { name: 'roam', label: 'Walking', ready: () => true, run: () => { ran.push('roam'); return new Promise(() => {}) } }
  const { brain, halted } = setUp([eat, roam])
  brain.start()
  await until(() => ran.length === 1)
  hungry = true
  await until(() => ran.length === 3)
  await brain.stop()
  assert.deepEqual(ran, ['roam', 'eat', 'roam'])
  assert.deepEqual(halted, ['roam', 'roam'])
})

test('switching a task off, or pausing, stops it at once', async () => {
  let started = 0
  const fish = { name: 'fish', label: 'Fishing', task: 'fish', ready: () => true, run: () => { started++; return new Promise(() => {}) } }
  const { brain, state } = setUp([fish])
  brain.start()
  await sleep(30)
  assert.equal(started, 0, 'fishing is off at first')
  state.setTask('fish', true)
  await until(() => started === 1)
  state.setTask('fish', false)
  await until(() => !brain.current)
  state.setTask('fish', true)
  await until(() => started === 2)
  state.set({ paused: true })
  await until(() => !brain.current && state.data.job === 'Paused')
  await sleep(40)
  assert.equal(started, 2)
  await brain.stop()
})

test('a job that fails rests before it tries again, so others get a turn', async () => {
  let tries = 0
  let walks = 0
  const broken = { name: 'mine', label: 'Mining', ready: () => true, restAfterFailure: 10_000, async run () { tries++; throw new Error('no path') } }
  const roam = { name: 'roam', label: 'Walking', ready: () => true, async run () { walks++ } }
  const { brain, state } = setUp([broken, roam])
  brain.start()
  await until(() => walks > 3)
  await brain.stop()
  assert.equal(tries, 1)
  assert.match(state.events[0].message, /Mining did not work: no path/)
})

test('a job that hangs is given up after its time limit', async () => {
  const stuck = { name: 'stuck', label: 'Stuck', limit: 20, restAfterFailure: 10_000, ready: () => true, run: () => new Promise(() => {}) }
  const { brain, state, halted } = setUp([stuck])
  brain.start()
  await until(() => state.events.length === 1)
  await brain.stop()
  assert.match(state.events[0].message, /took too long/)
  assert.deepEqual(halted, ['stuck'])
})

test('nothing runs after stop', async () => {
  let runs = 0
  const { brain } = setUp([{ name: 'roam', label: 'Walking', ready: () => true, async run () { runs++ } }])
  brain.start()
  await until(() => runs > 2)
  await brain.stop()
  const before = runs
  await sleep(50)
  assert.equal(runs, before)
})
