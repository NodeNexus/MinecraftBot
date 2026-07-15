// A pretend bot behind the real dashboard. It answers orders with the words of src/commands.js and picks
// jobs in the order of src/jobs.js, but its world is a handful of numbers.
(() => {
  const TOGGLES = { '!mine': 'mine', '!farm': 'farm', '!fish': 'fish', '!fight': 'fight', '!roam': 'roam', '!tunnel': 'tunnel', '!sleep': 'sleep' };
  const HELP = `Orders: !follow [player], !unfollow, !come, !home, !sethome, !shelter, !craft, !stop, !go, !inv, !pos. Switches: ${Object.keys(TOGGLES).join(', ')}`;
  const now = Date.now();
  const state = {
    status: 'online', username: 'HelperBot', server: 'demo, nothing is connected', job: 'Joined', paused: false,
    position: { x: 118, y: 64, z: -42 }, health: 17, food: 16, level: 7, followTarget: null,
    tasks: { eat: true, fight: true, sleep: true, armour: true, craft: true, farm: true, mine: true, roam: true, fish: false, tunnel: false },
    inventory: [['iron_sword', 1], ['stone_pickaxe', 1], ['iron_pickaxe', 1], ['fishing_rod', 1], ['bread', 6], ['wheat_seeds', 12], ['oak_log', 9], ['cobblestone', 64], ['coal', 5], ['torch', 30]].map(([name, count]) => ({ name, count })),
    stats: { mobsDefeated: 3, blocksMined: 41, cropsHarvested: 26, itemsCrafted: 5, fishCaught: 0 },
  };
  const chat = [{ time: now - 95000, username: 'Asha', message: '!pos' }, { time: now - 94000, username: 'HelperBot', message: 'I am at 118, 64, -42' }];
  const log = [{ time: now - 180000, message: 'Connecting to demo:25565', kind: 'info' }, { time: now - 178000, message: 'Joined as HelperBot', kind: 'good' }];

  let source = null, orders = [], home = { ...state.position }, danger = 0, night = 0, turn = 0;
  const emit = (event, data) => source?.dispatchEvent(new MessageEvent(event, { data: JSON.stringify(data) }));
  const changed = () => emit('state', state);
  const say = (username, message) => { const entry = { time: Date.now(), username, message }; chat.push(entry); emit('chat', entry); };
  const note = (message, kind = 'info') => { const entry = { time: Date.now(), message, kind }; log.push(entry); emit('log', entry); };
  const count = (name) => state.inventory.find((item) => item.name === name)?.count ?? 0;
  const add = (name, amount) => {
    const item = state.inventory.find((other) => other.name === name);
    if (item) item.count += amount; else state.inventory.push({ name, count: amount });
    state.inventory = state.inventory.filter((other) => other.count > 0);
  };
  const near = (value, reach) => value + Math.round((Math.random() * 2 - 1) * reach);
  const move = (reach) => { state.position = { x: near(state.position.x, reach), y: 64, z: near(state.position.z, reach) }; };

  // Most urgent first
  const JOBS = [
    { label: 'Eating', task: 'eat', ready: () => state.food <= 14 && count('bread'), run() { add('bread', -1); state.food = Math.min(20, state.food + 5); state.health = Math.min(20, state.health + 2); } },
    { label: 'Fighting', task: 'fight', ready: () => danger > 0, run() { danger = 0; state.health = Math.max(7, state.health - 2); state.stats.mobsDefeated++; state.level += Math.random() < 0.3 ? 1 : 0; } },
    { label: 'Following an order', ready: () => orders.length, run() { orders.shift().run(); } },
    { label: 'Sleeping', task: 'sleep', ready: () => night > 24, run() { night = 0; } },
    { label: 'Following', ready: () => state.followTarget, run() { move(4); } },
    { label: 'Crafting', task: 'craft', ready: () => count('oak_log') > 14, run() { add('oak_log', -8); add('torch', 8); state.stats.itemsCrafted++; note('Crafted torch', 'good'); } },
    { label: 'Fishing', task: 'fish', ready: () => turn % 3 === 0, run() { add('cod', 1); state.stats.fishCaught++; } },
    { label: 'Farming', task: 'farm', ready: () => turn % 3 !== 2, run() { move(2); add('wheat', 1); if (count('wheat') >= 3) { add('wheat', -3); add('bread', 1); } state.stats.cropsHarvested++; } },
    { label: 'Mining ore', task: 'mine', ready: () => turn % 2 === 0, run() { move(3); add('coal', 1); state.stats.blocksMined++; } },
    { label: 'Chopping wood', task: 'mine', ready: () => true, run() { move(3); add('oak_log', 2); state.stats.blocksMined += 2; } },
    { label: 'Tunnelling for diamonds', task: 'tunnel', ready: () => count('iron_pickaxe'), run() { state.position = { x: near(state.position.x, 4), y: -54, z: near(state.position.z, 4) }; add('cobblestone', 4); if (Math.random() < 0.12) { add('diamond', 1); } state.stats.blocksMined += 4; } },
    { label: 'Looking for things to do', task: 'roam', ready: () => true, run() { move(12); } },
  ];

  let busy = null;
  function step() {
    if (state.paused) { state.job = 'Paused'; busy = null; return changed(); }
    if (busy) { busy.run(); busy = null; }
    turn++; night++;
    if (Math.random() < 0.14) danger = 1;
    if (turn % 4 === 0) state.food = Math.max(6, state.food - 1);
    else if (state.food >= 18) state.health = Math.min(20, state.health + 1);
    busy = JOBS.find((job) => (!job.task || state.tasks[job.task]) && job.ready()) ?? null;
    state.job = busy === JOBS[2] ? orders[0].label : busy?.label ?? 'Looking around';
    changed();
  }

  const ORDERS = {
    home: () => ({ label: 'Going home', run() { state.position = { ...home }; } }),
    craft: () => ({ label: 'Crafting', run() { if (count('oak_log') < 2) return note('Crafting did not work: I need more wood', 'warn'); add('oak_log', -2); add('crafting_table', 1); state.stats.itemsCrafted++; note('Crafted crafting table', 'good'); } }),
    shelter: () => ({ label: 'Building a shelter', run() { if (count('cobblestone') < 20) return note('Building a shelter did not work: I need 20 blocks', 'warn'); add('cobblestone', -20); note('The shelter is finished', 'good'); } }),
    come: () => ({ label: 'Coming over', run() { state.position = { x: 121, y: 64, z: -40 }; } }),
  };
  const now2 = (reply) => { busy = null; setTimeout(step, 300); return reply; };
  function command(username, message) {
    const [word, argument] = message.trim().split(/\s+/), key = word.toLowerCase(), task = TOGGLES[key];
    if (task) { state.tasks[task] = !state.tasks[task]; return now2(`${task} is ${state.tasks[task] ? 'on' : 'off'}`); }
    switch (key) {
      case '!follow': state.followTarget = argument ?? username; state.paused = false; return now2(`Following ${state.followTarget}`);
      case '!unfollow': state.followTarget = null; return now2('No longer following');
      case '!come': orders.push(ORDERS.come()); return now2('On my way');
      case '!home': orders.push(ORDERS.home()); return now2('Going home');
      case '!sethome': home = { ...state.position }; return 'This is home now';
      case '!shelter': orders.push(ORDERS.shelter()); return now2('Building a shelter around me');
      case '!craft': orders.push(ORDERS.craft()); return now2('Seeing what I can make');
      case '!stop': orders = []; state.paused = true; state.followTarget = null; return now2('Stopped. Say !go to carry on.');
      case '!go': state.paused = false; return now2('Carrying on');
      case '!inv': return `I have ${state.inventory.slice(0, 8).map((item) => `${item.count} ${item.name.replaceAll('_', ' ')}`).join(', ')}`;
      case '!pos': return `I am at ${state.position.x}, ${state.position.y}, ${state.position.z}`;
      case '!help': return HELP;
      default: return null;
    }
  }

  const ACTIONS = {
    '/api/task': ({ task, on }) => { state.tasks[task] = Boolean(on); now2(); },
    '/api/pause': ({ paused }) => { state.paused = Boolean(paused); now2(); },
    '/api/order': ({ name }) => { orders.push(ORDERS[name]()); now2(); },
    '/api/follow': ({ player }) => { if (player && !/^\w{1,16}$/.test(player)) return 'That is not a player name.'; state.followTarget = player || null; now2(); },
    '/api/chat': ({ message }) => {
      const text = String(message ?? '').trim().slice(0, 256);
      if (!text) return 'Write a message first.';
      // On a real server the owner writes orders in the game. Here the box of the dashboard does both.
      if (text.startsWith('!')) { say('Asha', text); const reply = command('Asha', text); if (reply) setTimeout(() => say(state.username, reply), 500); } else say(state.username, text);
    },
  };

  window.EventSource = class extends EventTarget {
    constructor() {
      super();
      source = this;
      setTimeout(() => { emit('hello', { state, chat, log }); step(); setInterval(step, 3500); }, 60);
    }
  };
  window.fetch = async (route, { body }) => {
    const problem = ACTIONS[route](JSON.parse(body));
    changed();
    return { ok: !problem, status: problem ? 400 : 200, json: async () => (problem ? { error: problem } : { ok: true }) };
  };
})();
