# MinecraftBot

A helper for your own Minecraft server. It farms, mines, fishes and fights, and listens to you in the chat or on a web page.

**[Try it in your browser](https://nodenexus.github.io/MinecraftBot/)**

[![MinecraftBot, shown in its browser demo](https://nodenexus.github.io/MinecraftBot/preview.png)](https://nodenexus.github.io/MinecraftBot/)

## What it does

- Does one job at a time and picks the most urgent: first staying alive, then your orders, then farming, mining or fishing.
- Eats, sleeps at night, wears better armour and crafts the tools it needs.
- Follows and protects a player, comes when called, and remembers its home.
- Has a dashboard with health, inventory, chat and a switch for every job.
- Reconnects after a restart of the server, but stops when it was banned or is not on the whitelist.

## Run it

You need Node.js 22 or newer and permission of the server owner. Many public servers do not allow bots.

1. Get the code:
   ```bash
   git clone https://github.com/NodeNexus/MinecraftBot.git
   cd MinecraftBot
   npm install
   ```
2. Create a file `.env` with the address of your server and your own player name:
   ```
   MC_HOST=play.example.com
   MC_USERNAME=HelperBot
   MC_OWNERS=YourName
   ```
3. Start it with `npm start` and open the dashboard at <http://127.0.0.1:3000>.

## Commands

| Send | What happens |
|---|---|
| `!follow`, `!unfollow` | follow and protect you, or another player if you add a name; stop following |
| `!come`, `!home`, `!sethome` | come to you, walk home, remember this place as home |
| `!stop`, `!go` | pause and carry on |
| `!shelter`, `!craft` | build a small shelter, craft something useful |
| `!inv`, `!pos`, `!help` | say what it carries, where it is, what it can do |
| `!mine`, `!farm`, `!fish`, `!fight`, `!roam`, `!tunnel`, `!sleep` | switch this job on or off |

## Settings

In the file `.env` or as environment variables:

| Setting | Default | What it does |
|---|---|---|
| `MC_HOST` | required | Address of the server. |
| `MC_PORT`, `MC_VERSION` | 25565, automatic | Port and game version. |
| `MC_USERNAME`, `MC_AUTH` | HelperBot, offline | `microsoft` signs in with a real account. |
| `MC_LOGIN_PASSWORD` |  | For servers that ask for `/login`. |
| `MC_OWNERS` |  | Players whose commands it follows, separated by commas. |
| `DASHBOARD_HOST`, `DASHBOARD_PORT` | 127.0.0.1, 3000 | Where the dashboard listens. |
| `DASHBOARD_PASSWORD` |  | Required when other devices may open the dashboard. |

## Tested

34 tests. Ten of them let the bot play on a small Minecraft server on the same computer: it joins, walks, mines, plants, fights and follows orders.

```bash
npm test
```

## Good to know

- Eating, sleeping, fishing, tunnelling, crafting, armour and the shelter were not tried on a server since the rewrite.
- The password for `/login` is as safe as the file `.env`. Git ignores that file.

## Licence

[MIT](LICENSE)
