'use strict'

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1'])

class ConfigError extends Error {
  constructor (problems) {
    super(problems.join('\n'))
    this.name = 'ConfigError'
    this.problems = problems
  }
}

/** Reads the settings from the environment and reports every problem at once. */
function readConfig (env = process.env) {
  const problems = []
  const text = (name, fallback = '') => String(env[name] ?? '').trim() || fallback
  const port = (name, fallback) => {
    const value = Number(text(name, String(fallback)))
    if (!Number.isInteger(value) || value < 1 || value > 65535) problems.push(`${name} must be a port number from 1 to 65535.`)
    return value
  }

  const host = text('MC_HOST')
  if (!host) problems.push('MC_HOST is missing. Set it to your server address, for example play.example.com.')

  const username = text('MC_USERNAME', 'HelperBot')
  const auth = text('MC_AUTH', 'offline').toLowerCase()
  if (!['offline', 'microsoft'].includes(auth)) problems.push('MC_AUTH must be "offline" or "microsoft".')
  if (auth === 'offline' && !/^\w{3,16}$/.test(username)) problems.push('MC_USERNAME must be 3 to 16 letters, digits or underscores.')

  const dashboardHost = text('DASHBOARD_HOST', '127.0.0.1')
  const dashboardPassword = text('DASHBOARD_PASSWORD')
  if (!LOOPBACK.has(dashboardHost) && !dashboardPassword) {
    problems.push('DASHBOARD_PASSWORD is missing. It is required when DASHBOARD_HOST lets other devices open the dashboard.')
  }

  const config = {
    host,
    port: port('MC_PORT', 25565),
    version: text('MC_VERSION') || false,
    username,
    auth,
    loginPassword: text('MC_LOGIN_PASSWORD'),
    owners: text('MC_OWNERS').split(',').map(name => name.trim()).filter(Boolean),
    dashboard: {
      host: dashboardHost,
      // Hosting services such as Render pass the port to use in PORT
      port: port(env.PORT ? 'PORT' : 'DASHBOARD_PORT', 3000),
      password: dashboardPassword
    }
  }
  if (problems.length) throw new ConfigError(problems)
  return config
}

module.exports = { readConfig, ConfigError, LOOPBACK }
