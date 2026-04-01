'use strict'

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

/**
 * Does one job at a time. Jobs are listed from most to least urgent. Each one is
 *   { name, label, task?, limit?, rest?, ready(context) → target or falsy, run(context, target, signal) }
 * While a job runs, anything more urgent interrupts it. stop() ends the loop, so nothing survives a disconnect.
 */
class Brain {
  constructor ({ context, jobs, halt = () => {}, tick = 1000, settle = 5000 }) {
    this.context = { ...context, brain: this }
    this.state = context.state
    this.jobs = jobs
    this.halt = halt
    this.tick = tick
    this.settle = settle
    this.orders = []
    this.restUntil = new Map()
    this.running = false
    this.current = null
  }

  start () {
    if (this.running) return
    this.running = true
    this.finished = this.loop()
  }

  async stop () {
    this.running = false
    this.interrupt('stopped')
    this.wake?.()
    await this.finished
  }

  /** Adds a one-off order such as "come here". The "order" job carries them out. */
  order (order) {
    this.orders.push(order)
  }

  interrupt (reason) {
    this.current?.controller.abort(new Error(reason))
  }

  /** The most urgent job that is ready. With `before`, only looks at jobs more urgent than that one. */
  pick (before) {
    for (const job of this.jobs) {
      if (job === before) return null
      if (job.task && !this.state.data.tasks[job.task]) continue
      if ((this.restUntil.get(job) ?? 0) > Date.now()) continue
      const target = job.ready(this.context)
      if (target) return { job, target }
    }
    return null
  }

  async loop () {
    while (this.running) {
      try {
        const next = this.state.data.paused ? null : this.pick()
        if (next) await this.run(next)
        else this.state.set({ job: this.state.data.paused ? 'Paused' : 'Looking around' })
      } catch (error) {
        this.state.log(`Something went wrong: ${error.message}`, 'bad')
      }
      if (this.running) await new Promise(resolve => { this.wake = resolve; setTimeout(resolve, this.tick) })
    }
  }

  async run ({ job, target }) {
    const controller = new AbortController()
    const { signal } = controller
    this.current = { job, controller }
    this.state.set({ job: job.label })

    const watch = setInterval(() => {
      const { paused, tasks } = this.state.data
      if (paused) return this.interrupt('paused')
      if (job.task && !tasks[job.task]) return this.interrupt('switched off')
      const urgent = this.pick(job)
      if (urgent) this.interrupt(`${urgent.job.label} is more urgent`)
    }, this.tick)
    const limit = setTimeout(() => {
      controller.abort(Object.assign(new Error('it took too long'), { failed: true }))
    }, job.limit ?? 60_000)

    let rest = job.rest ?? 0
    const work = (async () => job.run(this.context, target, signal))()
    try {
      await Promise.race([work, new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      })])
    } catch (error) {
      // An interrupted job may try again at once. One that failed waits, so it cannot loop on the same problem.
      if (!signal.aborted || error.failed) {
        rest = Math.max(rest, job.restAfterFailure ?? 20_000)
        this.state.log(`${job.label} did not work: ${error.message}`, 'warn')
      }
    } finally {
      clearInterval(watch)
      clearTimeout(limit)
      if (signal.aborted) {
        this.halt()
        await Promise.race([work.catch(() => {}), sleep(this.settle)])
      }
      this.restUntil.set(job, Date.now() + rest)
      this.current = null
    }
  }
}

module.exports = { Brain, sleep }
