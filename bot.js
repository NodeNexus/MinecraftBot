'use strict'

const { readConfig, ConfigError } = require('./src/config')
const { State } = require('./src/state')
const { Connection } = require('./src/connection')
const { createDashboard } = require('./src/dashboard')

try { process.loadEnvFile() } catch { /* no .env file: use the environment as it is */ }

let config
try {
  config = readConfig()
} catch (error) {
  if (!(error instanceof ConfigError)) throw error
  console.error(`The settings need attention:\n${error.problems.map(problem => `  - ${problem}`).join('\n')}\nSee .env.example.`)
  process.exit(1)
}

const state = new State()
state.on('log', ({ message }) => console.log(`${new Date().toLocaleTimeString()}  ${message}`))
state.on('chat', ({ username, message }) => console.log(`${new Date().toLocaleTimeString()}  <${username}> ${message}`))
if (!config.owners.length) state.log('MC_OWNERS is empty, so nobody can give orders in chat.', 'warn')

const connection = new Connection({ config, state })
const dashboard = createDashboard({ config, state, connection })
dashboard.on('error', error => {
  console.error(`The dashboard could not start: ${error.message}`)
  process.exit(1)
})
dashboard.listen(config.dashboard.port, config.dashboard.host, () => {
  state.log(`Dashboard: http://${config.dashboard.host}:${config.dashboard.port}`)
  connection.start()
})

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    await connection.stop()
    process.exit(0)
  })
}
