const W = 15;
const H = 13;
const GAME_SECONDS = 180;
const BOMB_TIME = 2.1;
const FLAME_TIME = 0.42;
const MAX_PLAYERS = 4;
const SPAWNS = [
  { x: 1, y: 1 },
  { x: W - 2, y: H - 2 },
  { x: W - 2, y: 1 },
  { x: 1, y: H - 2 },
];
const SKINS = ["p1", "p2", "p3", "p4"];
const CONTROL_STORAGE_KEY = "blast-grid-controls";
const CONTROL_ACTIONS = ["up", "down", "left", "right", "bomb"];
const DEFAULT_CONTROLS = {
  p1: {
    up: ["KeyW"],
    down: ["KeyS"],
    left: ["KeyA"],
    right: ["KeyD"],
    bomb: ["Space"],
  },
  p2: {
    up: ["ArrowUp"],
    down: ["ArrowDown"],
    left: ["ArrowLeft"],
    right: ["ArrowRight"],
    bomb: ["Enter"],
  },
  p3: {
    up: ["KeyI"],
    down: ["KeyK"],
    left: ["KeyJ"],
    right: ["KeyL"],
    bomb: ["KeyU"],
  },
  p4: {
    up: ["Numpad8"],
    down: ["Numpad5"],
    left: ["Numpad4"],
    right: ["Numpad6"],
    bomb: ["Numpad0"],
  },
};

const els = {
  board: document.querySelector("#board"),
  tiles: document.querySelector("#tiles"),
  flames: document.querySelector("#flames"),
  entities: document.querySelector("#entities"),
  time: document.querySelector("#time"),
  score: document.querySelector("#score"),
  lives: document.querySelector("#lives"),
  fps: document.querySelector("#fps"),
  mode: document.querySelector("#mode"),
  room: document.querySelector("#room"),
  status: document.querySelector("#status"),
  pauseMenu: document.querySelector("#pauseMenu"),
  start: document.querySelector("#start"),
  save: document.querySelector("#save"),
  load: document.querySelector("#load"),
  pause: document.querySelector("#pause"),
  join: document.querySelector("#join"),
  continue: document.querySelector("#continue"),
  restart: document.querySelector("#restart"),
  resetControls: document.querySelector("#resetControls"),
  bindButtons: [...document.querySelectorAll(".bind-grid button[data-action]")],
};

const tileNodes = [];
const entityNodes = new Map();
const flameNodes = new Map();
const pressed = new Set();
const remoteInputs = new Map();
const peerSlots = new Map();

let socket = null;
let clientId = "";
let lastTime = 0;
let fpsClock = 0;
let fpsFrames = 0;
let state = null;
let lastSnapshot = 0;
let controls = loadControls();
let bindingTarget = null;

function boot() {
  buildTiles();
  hydrateBindingButtons();
  bindEvents();
  renderControlBindings();
  startGame("solo");
  requestAnimationFrame(loop);
}

function bindEvents() {
  document.addEventListener("keydown", (event) => {
    if (bindingTarget) {
      captureBinding(event);
      return;
    }
    pressed.add(event.code);
    if (isGameplayKey(event.code)) {
      event.preventDefault();
    }
    if (event.code === "KeyP" || event.code === "Escape") {
      togglePause();
    }
  });

  document.addEventListener("keyup", (event) => {
    pressed.delete(event.code);
  });

  els.start.addEventListener("click", () => {
    startGame(els.mode.value);
    if (els.mode.value === "host" || els.mode.value === "join") connectOnline();
  });
  els.restart.addEventListener("click", () => startGame(state?.mode || els.mode.value));
  els.pause.addEventListener("click", togglePause);
  els.continue.addEventListener("click", () => setPaused(false));
  els.save.addEventListener("click", saveGame);
  els.load.addEventListener("click", loadGame);
  els.join.addEventListener("click", connectOnline);
  els.resetControls.addEventListener("click", resetControls);
  for (const button of els.bindButtons) {
    button.addEventListener("click", () => startBinding(button.dataset.player, button.dataset.action));
  }
}

function hydrateBindingButtons() {
  for (const button of els.bindButtons) {
    const group = button.closest("[data-player]");
    button.dataset.player = group?.dataset.player || "p1";
  }
}

function buildTiles() {
  const fragment = document.createDocumentFragment();
  for (let i = 0; i < W * H; i++) {
    const node = document.createElement("div");
    node.className = "tile";
    fragment.appendChild(node);
    tileNodes.push(node);
  }
  els.tiles.appendChild(fragment);
}

function startGame(mode = "solo", restored = null) {
  if (mode === "join" && !restored) {
    state = emptyJoinState();
    render();
    setStatus("Connected players use WASD and Space.");
    return;
  }

  state = restored || {
    mode,
    running: true,
    paused: false,
    winner: "",
    elapsed: 0,
    score: 0,
    timeLeft: GAME_SECONDS,
    map: makeMap(),
    bombs: [],
    flames: [],
    players: makePlayers(mode),
    bots: makeBots(mode),
    nextId: 1,
  };
  els.mode.value = state.mode;
  remoteInputs.clear();
  peerSlots.clear();
  setPaused(false);
  render(true);
  setStatus(statusForMode(state.mode));
}

function emptyJoinState() {
  return {
    mode: "join",
    running: false,
    paused: false,
    winner: "",
    elapsed: 0,
    score: 0,
    timeLeft: GAME_SECONDS,
    map: makeMap(),
    bombs: [],
    flames: [],
    players: [],
    bots: [],
    nextId: 1,
  };
}

function statusForMode(mode) {
  if (mode === "duo") return "Local Duo: P1 WASD + Space, P2 arrows + Enter.";
  if (mode === "host") return "Online host: up to 4 total players; empty slots are bots.";
  if (mode === "join") return "Online join: connect and use WASD + Space.";
  return "Solo: move with WASD, place bombs with Space.";
}

function makeMap() {
  const map = [];
  for (let y = 0; y < H; y++) {
    const row = [];
    for (let x = 0; x < W; x++) {
      const hardWall = x === 0 || y === 0 || x === W - 1 || y === H - 1 || (x % 2 === 0 && y % 2 === 0);
      const nearSpawn = isNearSpawn(x, y);
      row.push(hardWall ? "wall" : (!nearSpawn && Math.random() < 0.42 ? "block" : "floor"));
    }
    map.push(row);
  }
  return map;
}

function isNearSpawn(x, y) {
  return (x <= 2 && y <= 2) || (x >= W - 3 && y >= H - 3) || (x <= 2 && y >= H - 3) || (x >= W - 3 && y <= 2);
}

function makePlayers(mode) {
  const players = [makePlayer("p1", 0, false)];
  if (mode === "duo") {
    players.push(makePlayer("p2", 1, false));
  }
  return players;
}

function makePlayer(id, slot, remote) {
  const spawn = SPAWNS[slot] || SPAWNS[0];
  return {
    id,
    slot,
    skin: SKINS[slot] || "p1",
    x: spawn.x,
    y: spawn.y,
    spawnX: spawn.x,
    spawnY: spawn.y,
    lives: 3,
    bombs: 1,
    range: 2,
    speed: 4.5,
    cooldown: 0,
    invulnerable: 0,
    remote,
    dead: false,
  };
}

function makeBots(mode) {
  const occupied = new Set(mode === "duo" ? [0, 1] : [0]);
  const bots = [];
  for (let slot = 0; slot < MAX_PLAYERS; slot++) {
    if (!occupied.has(slot)) bots.push(makeSlotBot(slot));
  }
  if (mode !== "host") {
    bots.push(makeArenaBot("bot-extra-1", W - 4, 3, 4));
    bots.push(makeArenaBot("bot-extra-2", 3, H - 4, 5));
  }
  return bots;
}

function makeSlotBot(slot) {
  const spawn = SPAWNS[slot] || SPAWNS[0];
  return makeArenaBot(`slot-bot-${slot}`, spawn.x, spawn.y, slot, slot);
}

function makeArenaBot(id, x, y, index, slot = -1) {
  return {
    id,
    slot,
    x,
    y,
    speed: 2.1 + index * 0.12,
    dirX: 0,
    dirY: 0,
    rethink: 0.1 + index * 0.2,
    dead: false,
  };
}

function loop(now) {
  const dt = Math.min(0.05, Math.max(0, (now - lastTime) / 1000 || 0));
  lastTime = now;

  if (state?.mode === "join") {
    sendJoinInput();
  } else if (state?.running && !state.paused) {
    update(dt);
  }

  updateFps(dt);
  render();
  requestAnimationFrame(loop);
}

function update(dt) {
  state.elapsed += dt;
  state.timeLeft = Math.max(0, GAME_SECONDS - state.elapsed);
  if (state.timeLeft <= 0) {
    endGame("Time is up.");
  }

  updatePlayers(dt);
  updateBots(dt);
  updateBombs(dt);
  updateFlames(dt);
  maybeBroadcastState();
}

function updatePlayers(dt) {
  for (const player of state.players) {
    if (player.dead) continue;
    player.cooldown = Math.max(0, player.cooldown - dt);
    player.invulnerable = Math.max(0, player.invulnerable - dt);
    const input = inputForPlayer(player);
    moveActor(player, input.x, input.y, player.speed, dt);
    if (input.bomb) placeBomb(player);
    pickupPower(player);
  }
}

function inputForPlayer(player) {
  if (player.remote) {
    const remote = remoteInputs.get(player.id);
    return remote || { x: 0, y: 0, bomb: false };
  }
  return keysToVector(controlCodes(player.skin || player.id || "p1"));
}

function keysToVector(bindings) {
  let x = 0;
  let y = 0;
  if (bindings.left.some((code) => pressed.has(code))) x -= 1;
  if (bindings.right.some((code) => pressed.has(code))) x += 1;
  if (bindings.up.some((code) => pressed.has(code))) y -= 1;
  if (bindings.down.some((code) => pressed.has(code))) y += 1;
  if (x && y) {
    x *= 0.7071;
    y *= 0.7071;
  }
  return { x, y, bomb: bindings.bomb.some((code) => pressed.has(code)) };
}

function moveActor(actor, dirX, dirY, speed, dt) {
  if (!dirX && !dirY) return;
  const nextX = actor.x + dirX * speed * dt;
  const nextY = actor.y + dirY * speed * dt;
  if (canStand(nextX, actor.y, actor.id)) actor.x = nextX;
  if (canStand(actor.x, nextY, actor.id)) actor.y = nextY;
}

function canStand(x, y, actorId = "") {
  const radius = 0.31;
  const centerX = x + 0.5;
  const centerY = y + 0.5;
  const checks = [
    [centerX - radius, centerY - radius],
    [centerX + radius, centerY - radius],
    [centerX - radius, centerY + radius],
    [centerX + radius, centerY + radius],
  ];

  return checks.every(([cx, cy]) => {
    const gx = Math.floor(cx);
    const gy = Math.floor(cy);
    if (!inBounds(gx, gy)) return false;
    const tile = state.map[gy][gx];
    if (tile === "wall" || tile === "block") return false;
    return !state.bombs.some((bomb) => bomb.owner !== actorId && bomb.x === gx && bomb.y === gy);
  });
}

function placeBomb(player) {
  if (player.cooldown > 0) return;
  const x = Math.round(player.x);
  const y = Math.round(player.y);
  const active = state.bombs.filter((bomb) => bomb.owner === player.id).length;
  if (active >= player.bombs || state.bombs.some((bomb) => bomb.x === x && bomb.y === y)) return;
  state.bombs.push({ id: `bomb-${state.nextId++}`, owner: player.id, x, y, range: player.range, timer: BOMB_TIME });
  player.cooldown = 0.34;
}

function pickupPower(player) {
  const x = Math.round(player.x);
  const y = Math.round(player.y);
  if (state.map[y]?.[x] !== "power") return;
  state.map[y][x] = "floor";
  if (Math.random() < 0.5) player.range += 1;
  else player.bombs += 1;
  state.score += 75;
}

function updateBots(dt) {
  const livingPlayers = state.players.filter((player) => !player.dead);
  for (const bot of state.bots) {
    if (bot.dead) continue;
    bot.rethink -= dt;
    if (bot.rethink <= 0 || !canStand(bot.x + bot.dirX * 0.36, bot.y + bot.dirY * 0.36, bot.id)) {
      chooseBotDirection(bot, livingPlayers);
    }
    moveActor(bot, bot.dirX, bot.dirY, bot.speed, dt);
    if (isOnFlame(bot.x, bot.y)) killBot(bot);
  }
}

function chooseBotDirection(bot, players) {
  const target = nearest(bot, players);
  const options = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [0, 0],
  ].filter(([x, y]) => canStand(bot.x + x * 0.5, bot.y + y * 0.5, bot.id));

  options.sort((a, b) => {
    if (!target) return Math.random() - 0.5;
    const da = distance(bot.x + a[0], bot.y + a[1], target.x, target.y);
    const db = distance(bot.x + b[0], bot.y + b[1], target.x, target.y);
    return da - db;
  });

  const pick = Math.random() < 0.68 ? options[0] : options[Math.floor(Math.random() * options.length)];
  bot.dirX = pick?.[0] || 0;
  bot.dirY = pick?.[1] || 0;
  bot.rethink = 0.45 + Math.random() * 0.9;
}

function nearest(actor, candidates) {
  let best = null;
  let bestDistance = Infinity;
  for (const candidate of candidates) {
    const d = distance(actor.x, actor.y, candidate.x, candidate.y);
    if (d < bestDistance) {
      best = candidate;
      bestDistance = d;
    }
  }
  return best;
}

function distance(ax, ay, bx, by) {
  return Math.abs(ax - bx) + Math.abs(ay - by);
}

function updateBombs(dt) {
  for (const bomb of state.bombs) {
    bomb.timer -= dt;
    if (isFlameTile(bomb.x, bomb.y)) bomb.timer = Math.min(bomb.timer, 0.04);
  }

  const exploding = state.bombs.filter((bomb) => bomb.timer <= 0);
  if (!exploding.length) return;
  state.bombs = state.bombs.filter((bomb) => bomb.timer > 0);
  for (const bomb of exploding) explodeBomb(bomb);
}

function explodeBomb(bomb) {
  const tiles = [{ x: bomb.x, y: bomb.y }];
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    for (let step = 1; step <= bomb.range; step++) {
      const x = bomb.x + dx * step;
      const y = bomb.y + dy * step;
      if (!inBounds(x, y) || state.map[y][x] === "wall") break;
      tiles.push({ x, y });
      if (state.map[y][x] === "block") {
        state.map[y][x] = Math.random() < 0.34 ? "power" : "floor";
        state.score += 25;
        break;
      }
    }
  }

  for (const tile of tiles) {
    state.flames.push({ id: `flame-${state.nextId++}`, x: tile.x, y: tile.y, timer: FLAME_TIME });
  }
  damageOnFlames();
}

function updateFlames(dt) {
  for (const flame of state.flames) flame.timer -= dt;
  state.flames = state.flames.filter((flame) => flame.timer > 0);
  damageOnFlames();
}

function damageOnFlames() {
  for (const player of state.players) {
    if (player.dead || player.invulnerable > 0) continue;
    if (isOnFlame(player.x, player.y)) hitPlayer(player);
  }
  for (const bot of state.bots) {
    if (!bot.dead && isOnFlame(bot.x, bot.y)) killBot(bot);
  }
}

function hitPlayer(player) {
  player.lives -= 1;
  player.invulnerable = 1.2;
  if (player.lives <= 0) {
    player.dead = true;
    if (state.players.every((candidate) => candidate.dead)) endGame("All players are out.");
    return;
  }
  player.x = player.spawnX;
  player.y = player.spawnY;
}

function killBot(bot) {
  bot.dead = true;
  state.score += 150;
  if (state.bots.every((candidate) => candidate.dead)) endGame("Arena cleared.");
}

function isOnFlame(x, y) {
  return isFlameTile(Math.round(x), Math.round(y));
}

function isFlameTile(x, y) {
  return state.flames.some((flame) => flame.x === x && flame.y === y);
}

function inBounds(x, y) {
  return x >= 0 && y >= 0 && x < W && y < H;
}

function endGame(message) {
  state.running = false;
  state.winner = message;
  setStatus(`${message} Press Start to play again.`);
}

function togglePause() {
  if (!state || !state.running || state.mode === "join") return;
  setPaused(!state.paused);
}

function setPaused(paused) {
  if (!state) return;
  state.paused = paused;
  els.pauseMenu.classList.toggle("hidden", !paused);
  els.pause.textContent = paused ? "Continue" : "Pause";
  if (paused) setStatus("Paused.");
  else setStatus(statusForMode(state.mode));
}

function render(forceTiles = false) {
  if (!state) return;
  renderHud();
  renderTiles(forceTiles);
  renderFlames();
  renderEntities();
}

function renderHud() {
  const firstAlive = state.players.find((player) => !player.dead) || state.players[0];
  els.time.textContent = formatTime(state.timeLeft);
  els.score.textContent = String(state.score || 0);
  els.lives.textContent = firstAlive ? String(firstAlive.lives) : "0";
}

function renderTiles(force = false) {
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const node = tileNodes[y * W + x];
      const tile = state.map[y][x];
      const className = `tile ${tile === "floor" ? "" : tile}`.trim();
      if (force || node.className !== className) node.className = className;
    }
  }
}

function renderEntities() {
  const liveIds = new Set();
  for (const bomb of state.bombs) {
    const node = entityNode(bomb.id, "entity bomb");
    placeNode(node, bomb.x, bomb.y);
    liveIds.add(bomb.id);
  }
  for (const player of state.players) {
    if (player.dead) continue;
    const cls = `entity player ${player.skin || "p1"} ${player.remote ? "remote" : ""}`;
    const node = entityNode(player.id, cls);
    node.style.opacity = player.invulnerable > 0 ? "0.58" : "1";
    placeNode(node, player.x, player.y);
    liveIds.add(player.id);
  }
  for (const bot of state.bots) {
    if (bot.dead) continue;
    const node = entityNode(bot.id, "entity bot");
    placeNode(node, bot.x, bot.y);
    liveIds.add(bot.id);
  }
  pruneNodes(entityNodes, liveIds);
}

function renderFlames() {
  const liveIds = new Set();
  for (const flame of state.flames) {
    const node = flameNode(flame.id);
    placeNode(node, flame.x, flame.y);
    liveIds.add(flame.id);
  }
  pruneNodes(flameNodes, liveIds);
}

function entityNode(id, className) {
  let node = entityNodes.get(id);
  if (!node) {
    node = document.createElement("div");
    els.entities.appendChild(node);
    entityNodes.set(id, node);
  }
  if (node.className !== className) node.className = className;
  return node;
}

function flameNode(id) {
  let node = flameNodes.get(id);
  if (!node) {
    node = document.createElement("div");
    node.className = "flame";
    els.flames.appendChild(node);
    flameNodes.set(id, node);
  }
  return node;
}

function placeNode(node, x, y) {
  const tile = els.board.clientWidth / W;
  node.style.transform = `translate3d(${x * tile}px, ${y * tile}px, 0)`;
}

function pruneNodes(nodes, liveIds) {
  for (const [id, node] of nodes) {
    if (!liveIds.has(id)) {
      node.remove();
      nodes.delete(id);
    }
  }
}

function formatTime(value) {
  const total = Math.ceil(Math.max(0, value));
  const minutes = String(Math.floor(total / 60)).padStart(2, "0");
  const seconds = String(total % 60).padStart(2, "0");
  return `${minutes}:${seconds}`;
}

function updateFps(dt) {
  fpsFrames += 1;
  fpsClock += dt;
  if (fpsClock >= 0.5) {
    els.fps.textContent = String(Math.round(fpsFrames / fpsClock));
    fpsClock = 0;
    fpsFrames = 0;
  }
}

async function saveGame() {
  if (!state || state.mode === "join") {
    setStatus("Only the host or local game can be saved.");
    return;
  }
  const snapshot = createSnapshot();
  localStorage.setItem("blast-grid-save", JSON.stringify(snapshot));
  try {
    const response = await fetch("/api/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(snapshot),
    });
    setStatus(response.ok ? "Saved to browser and server." : "Saved to browser only.");
  } catch {
    setStatus("Saved to browser only.");
  }
}

async function loadGame() {
  let snapshot = null;
  try {
    const response = await fetch("/api/load");
    if (response.ok) snapshot = await response.json();
  } catch {
    snapshot = null;
  }
  if (!snapshot) {
    const local = localStorage.getItem("blast-grid-save");
    if (local) snapshot = JSON.parse(local);
  }
  if (!snapshot) {
    setStatus("No saved game found.");
    return;
  }
  startGame(snapshot.mode || "solo", sanitizeSnapshot(snapshot));
  setStatus("Save loaded.");
}

function createSnapshot() {
  return JSON.parse(JSON.stringify({
    ...state,
    paused: false,
    running: state.running,
    savedAt: new Date().toISOString(),
  }));
}

function sanitizeSnapshot(snapshot) {
  return {
    mode: snapshot.mode || "solo",
    running: snapshot.running !== false,
    paused: false,
    winner: snapshot.winner || "",
    elapsed: Number(snapshot.elapsed) || 0,
    score: Number(snapshot.score) || 0,
    timeLeft: Number(snapshot.timeLeft) || GAME_SECONDS,
    map: Array.isArray(snapshot.map) ? snapshot.map : makeMap(),
    bombs: Array.isArray(snapshot.bombs) ? snapshot.bombs : [],
    flames: Array.isArray(snapshot.flames) ? snapshot.flames : [],
    players: Array.isArray(snapshot.players) ? snapshot.players : makePlayers(snapshot.mode || "solo"),
    bots: Array.isArray(snapshot.bots) ? snapshot.bots : makeBots(snapshot.mode || "solo"),
    nextId: Number(snapshot.nextId) || 1,
  };
}

function connectOnline() {
  const mode = els.mode.value;
  if (mode !== "host" && mode !== "join") {
    setStatus("Choose Online Host or Online Join first.");
    return;
  }
  if (socket && socket.readyState === WebSocket.OPEN) {
    setStatus(`Already connected to room ${els.room.value}.`);
    return;
  }

  if (mode === "host" && (!state || state.mode !== "host")) startGame("host");
  if (mode === "join") startGame("join");

  const room = encodeURIComponent(els.room.value.trim() || "BOMB-01");
  const protocol = location.protocol === "https:" ? "wss" : "ws";
  socket = new WebSocket(`${protocol}://${location.host}/ws?room=${room}`);
  socket.addEventListener("open", () => setStatus(`Connected to room ${els.room.value}.`));
  socket.addEventListener("close", () => setStatus("Disconnected from online room."));
  socket.addEventListener("message", onSocketMessage);
}

function onSocketMessage(event) {
  const msg = JSON.parse(event.data);
  if (msg.type === "joined") {
    clientId = msg.client;
    if (msg.room) els.room.value = msg.room;
    return;
  }
  if (state.mode === "host" && msg.type === "input") {
    const player = ensureRemotePlayer(msg.client);
    if (!player) return;
    remoteInputs.set(player.id, normalizeInput(msg.data));
    return;
  }
  if (state.mode === "join" && msg.type === "state") {
    state = sanitizeSnapshot(msg.data);
    state.mode = "join";
  }
  if (state.mode === "host" && msg.type === "leave") {
    releaseRemotePlayer(msg.client);
  }
}

function ensureRemotePlayer(peerId) {
  const id = `net-${peerId}`;
  let player = state.players.find((item) => item.id === id);
  if (!player) {
    const slot = firstFreeOnlineSlot();
    if (slot === -1) {
      setStatus("Room is full. Maximum is 4 players.");
      return null;
    }
    peerSlots.set(peerId, slot);
    removeSlotBot(slot);
    player = makePlayer(id, slot, true);
    state.players.push(player);
    setStatus(`Remote player joined slot ${slot + 1}. Empty slots stay bots.`);
  }
  return player;
}

function firstFreeOnlineSlot() {
  const occupied = new Set(state.players.map((player) => player.slot));
  for (let slot = 1; slot < MAX_PLAYERS; slot++) {
    if (!occupied.has(slot)) return slot;
  }
  return -1;
}

function removeSlotBot(slot) {
  state.bots = state.bots.filter((bot) => bot.slot !== slot);
}

function releaseRemotePlayer(peerId) {
  const slot = peerSlots.get(peerId);
  if (slot === undefined) return;
  const id = `net-${peerId}`;
  state.players = state.players.filter((player) => player.id !== id);
  remoteInputs.delete(id);
  peerSlots.delete(peerId);
  if (!state.bots.some((bot) => bot.slot === slot)) {
    state.bots.push(makeSlotBot(slot));
  }
  setStatus(`Slot ${slot + 1} returned to bot control.`);
}

function normalizeInput(input) {
  return {
    x: Math.max(-1, Math.min(1, Number(input?.x) || 0)),
    y: Math.max(-1, Math.min(1, Number(input?.y) || 0)),
    bomb: Boolean(input?.bomb),
  };
}

function sendJoinInput() {
  if (!socket || socket.readyState !== WebSocket.OPEN) return;
  const input = keysToVector(controlCodes(onlineControlProfile()));
  socket.send(JSON.stringify({ type: "input", data: input }));
}

function onlineControlProfile() {
  const assigned = state.players.find((player) => player.id === `net-${clientId}`);
  return assigned?.skin || "p1";
}

function maybeBroadcastState() {
  if (state.mode !== "host" || !socket || socket.readyState !== WebSocket.OPEN) return;
  const now = performance.now();
  if (now - lastSnapshot < 90) return;
  lastSnapshot = now;
  socket.send(JSON.stringify({ type: "state", data: createSnapshot() }));
}

function setStatus(text) {
  els.status.textContent = text;
}

function loadControls() {
  try {
    const saved = JSON.parse(localStorage.getItem(CONTROL_STORAGE_KEY));
    return sanitizeControls(saved);
  } catch {
    return sanitizeControls(null);
  }
}

function sanitizeControls(value) {
  const next = JSON.parse(JSON.stringify(DEFAULT_CONTROLS));
  for (const player of Object.keys(DEFAULT_CONTROLS)) {
    for (const action of CONTROL_ACTIONS) {
      const codes = value?.[player]?.[action];
      if (Array.isArray(codes) && codes.every((code) => typeof code === "string" && code.length > 0)) {
        next[player][action] = codes.slice(0, 2);
      }
    }
  }
  return next;
}

function saveControls() {
  localStorage.setItem(CONTROL_STORAGE_KEY, JSON.stringify(controls));
}

function controlCodes(player) {
  return controls[player] || controls.p1;
}

function startBinding(player, action) {
  bindingTarget = { player, action };
  for (const button of els.bindButtons) button.classList.remove("listening");
  const button = bindingButton(player, action);
  button?.classList.add("listening");
  if (button) button.textContent = "Press key";
  setStatus(`Press a key for ${player.toUpperCase()} ${action}.`);
}

function captureBinding(event) {
  event.preventDefault();
  const { player, action } = bindingTarget;
  controls[player][action] = [event.code];
  bindingTarget = null;
  pressed.clear();
  saveControls();
  renderControlBindings();
  setStatus("Controls updated.");
}

function resetControls() {
  controls = sanitizeControls(null);
  bindingTarget = null;
  pressed.clear();
  saveControls();
  renderControlBindings();
  setStatus("Controls reset.");
}

function renderControlBindings() {
  for (const button of els.bindButtons) {
    const player = button.dataset.player;
    const action = button.dataset.action;
    button.classList.remove("listening");
    button.textContent = keyLabel(controls[player][action][0]);
  }
}

function bindingButton(player, action) {
  return els.bindButtons.find((button) => button.dataset.player === player && button.dataset.action === action);
}

function keyLabel(code) {
  const labels = {
    Space: "Space",
    Enter: "Enter",
    ArrowUp: "Up",
    ArrowDown: "Down",
    ArrowLeft: "Left",
    ArrowRight: "Right",
    ShiftLeft: "L Shift",
    ShiftRight: "R Shift",
    ControlLeft: "L Ctrl",
    ControlRight: "R Ctrl",
    AltLeft: "L Alt",
    AltRight: "R Alt",
  };
  if (labels[code]) return labels[code];
  if (code.startsWith("Key")) return code.slice(3);
  if (code.startsWith("Digit")) return code.slice(5);
  return code.replace("Numpad", "Num ");
}

function isGameplayKey(code) {
  if (code === "KeyP" || code === "Escape") return true;
  return Object.keys(DEFAULT_CONTROLS).some((player) => CONTROL_ACTIONS.some((action) => controls[player][action].includes(code)));
}

boot();
