const W = 15;
const H = 13;
const GAME_SECONDS = 180;
const BOMB_TIME = 2.1;
const FLAME_TIME = 0.52;
const MAX_PLAYERS = 4;
const ACTOR_RADIUS = 0.39;
const ACTOR_GAP = 0.72;
const BOT_LOOKAHEAD = 8;
const COUNTDOWN_SECONDS = 3;
const SCORE_PAGE_SIZE = 5;
const VALID_TILES = new Set(["floor", "wall", "block", "power-range", "power-bomb"]);
const SPAWNS = [
  { x: 1, y: 1 },
  { x: W - 2, y: H - 2 },
  { x: W - 2, y: 1 },
  { x: 1, y: H - 2 },
];
const SPAWN_CLEAR_TILES = [
  [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 1, y: 2 }],
  [{ x: W - 2, y: H - 2 }, { x: W - 3, y: H - 2 }, { x: W - 2, y: H - 3 }],
  [{ x: W - 2, y: 1 }, { x: W - 3, y: 1 }, { x: W - 2, y: 2 }],
  [{ x: 1, y: H - 2 }, { x: 2, y: H - 2 }, { x: 1, y: H - 3 }],
];
const SKINS = ["p1", "p2", "p3", "p4"];
const TILE_MAPS = [
  {
    id: "classic",
    name: "Classic Garden",
    seed: 173,
    blockRate: 0.42,
    softPattern: (x, y) => (x + y) % 5 !== 0,
  },
  {
    id: "crossroads",
    name: "Crossroads",
    seed: 419,
    blockRate: 0.34,
    softPattern: (x, y) => x !== Math.floor(W / 2) && y !== Math.floor(H / 2),
  },
  {
    id: "fortress",
    name: "Stone Fortress",
    seed: 761,
    blockRate: 0.48,
    softPattern: (x, y) => !(x > 4 && x < W - 5 && y > 3 && y < H - 4) || (x + y) % 3 === 0,
  },
];
const STORY_LEVELS = [
  {
    mapId: "classic",
    title: "Chapter 1: The Locked Garden",
    intro: "The Blast Grid wakes under old vines. Break the first barricades and find the path through the garden.",
    complete: "The garden gate collapses behind you. Past the smoke, a crossroads marker points toward a louder arena.",
  },
  {
    mapId: "crossroads",
    title: "Chapter 2: The Burning Crossroads",
    intro: "Four roads meet under falling sparks. Rivals move faster here, and every lane can become a trap.",
    complete: "The crossroads fall silent. A stone fortress opens in the distance, waiting for the final fuse.",
  },
  {
    mapId: "fortress",
    title: "Chapter 3: The Stone Fortress",
    intro: "The final walls are heavier, but every crack remembers your explosions. Clear the fortress and end the story.",
    complete: "The fortress breaks. The Blast Grid belongs to the last bomber standing.",
  },
];
const STORY_DEFEAT = "The smoke clears without you. The grid remembers the attempt, but not as a victory.";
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
  mapSelect: document.querySelector("#mapSelect"),
  room: document.querySelector("#room"),
  status: document.querySelector("#status"),
  storyText: document.querySelector("#storyText"),
  scoreForm: document.querySelector("#scoreForm"),
  scoreName: document.querySelector("#scoreName"),
  submitScore: document.querySelector("#submitScore"),
  scorePercentile: document.querySelector("#scorePercentile"),
  scoreRows: document.querySelector("#scoreRows"),
  scorePage: document.querySelector("#scorePage"),
  scorePrev: document.querySelector("#scorePrev"),
  scoreNext: document.querySelector("#scoreNext"),
  startOverlay: document.querySelector("#startOverlay"),
  startOverlayTitle: document.querySelector("#startOverlayTitle"),
  startOverlayHint: document.querySelector("#startOverlayHint"),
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
let scores = [];
let scorePageIndex = 0;
let tilePx = 0;
const renderCache = {
  time: "",
  score: "",
  lives: "",
  boardClass: "",
  scoreRowsKey: "",
  scorePage: "",
};

function boot() {
  buildTiles();
  initTileMeasurement();
  hydrateBindingButtons();
  bindEvents();
  renderControlBindings();
  startGame("solo");
  loadScores();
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
  els.mapSelect.addEventListener("change", () => {
    if (!state || state.phase === "waiting" || state.phase === "ended") startGame(els.mode.value);
  });
  els.scoreForm.addEventListener("submit", submitScore);
  els.scorePrev.addEventListener("click", () => changeScorePage(-1));
  els.scoreNext.addEventListener("click", () => changeScorePage(1));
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
    node.dataset.col = String(i % W);
    node.dataset.row = String(Math.floor(i / W));
    fragment.appendChild(node);
    tileNodes.push(node);
  }
  els.tiles.appendChild(fragment);
}

function initTileMeasurement() {
  measureTile();
  if ("ResizeObserver" in window) {
    new ResizeObserver(measureTile).observe(els.board);
  } else {
    window.addEventListener("resize", measureTile);
  }
}

function measureTile() {
  tilePx = els.board.getBoundingClientRect().width / W;
}

function startGame(mode = "solo", restored = null) {
  const storyMode = mode === "story";
  const rawStoryLevel = Number(restored?.storyLevel) || 0;
  const storyLevel = Math.max(0, Math.min(STORY_LEVELS.length - 1, rawStoryLevel));
  const mapId = restored?.mapId || (storyMode ? STORY_LEVELS[storyLevel].mapId : els.mapSelect.value) || TILE_MAPS[0].id;
  if (mode === "join" && !restored) {
    state = emptyJoinState();
    els.mapSelect.disabled = false;
    render();
    setStatus("Connected players use WASD and Space.");
    return;
  }

  state = restored || {
    mode,
    running: true,
    paused: false,
    winner: "",
    phase: storyMode ? "story" : "waiting",
    countdown: COUNTDOWN_SECONDS,
    ready: {},
    readyLocks: {},
    mapId,
    storyLevel,
    storyStage: storyMode ? "intro" : "",
    storyLock: false,
    scoreSubmitted: false,
    elapsed: 0,
    score: 0,
    timeLeft: GAME_SECONDS,
    map: makeMap(mapId),
    bombs: [],
    flames: [],
    players: makePlayers(mode),
    bots: makeBots(mode),
    nextId: 1,
  };
  state.tileMap = createTileMapData(state.map, state.mapId);
  state.tilesDirty = true;
  els.mode.value = state.mode;
  els.mapSelect.value = state.mapId || TILE_MAPS[0].id;
  els.mapSelect.disabled = storyMode;
  els.scoreForm.classList.add("hidden");
  els.submitScore.disabled = false;
  els.scorePercentile.textContent = "";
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
    phase: "waiting",
    countdown: COUNTDOWN_SECONDS,
    ready: {},
    readyLocks: {},
    mapId: els.mapSelect.value || TILE_MAPS[0].id,
    storyLevel: 0,
    storyStage: "",
    storyLock: false,
    scoreSubmitted: false,
    elapsed: 0,
    score: 0,
    timeLeft: GAME_SECONDS,
    map: makeMap(els.mapSelect.value || TILE_MAPS[0].id),
    tileMap: null,
    tilesDirty: true,
    bombs: [],
    flames: [],
    players: [],
    bots: [],
    nextId: 1,
  };
}

function statusForMode(mode) {
  if (mode === "story") return "Story: read each chapter, press bomb action to continue.";
  if (mode === "duo") return "Local Duo: P1 WASD + Space, P2 arrows + Enter.";
  if (mode === "host") return "Online host: up to 4 total players; empty slots are bots.";
  if (mode === "join") return "Online join: connect and use WASD + Space.";
  return "Solo: move with WASD, place bombs with Space.";
}

function makeMap(mapId = TILE_MAPS[0].id) {
  const tileMap = tileMapById(mapId);
  const map = [];
  for (let y = 0; y < H; y++) {
    const row = [];
    for (let x = 0; x < W; x++) {
      const hardWall = !isSpawnSafeTile(x, y) && (x === 0 || y === 0 || x === W - 1 || y === H - 1 || (x % 2 === 0 && y % 2 === 0));
      const nearSpawn = isSpawnSafeTile(x, y);
      const softBlock = !nearSpawn && tileMap.softPattern(x, y) && seededNoise(tileMap.seed, x, y) < tileMap.blockRate;
      row.push(hardWall ? "wall" : (softBlock ? "block" : "floor"));
    }
    map.push(row);
  }
  return map;
}

function tileMapById(id) {
  return TILE_MAPS.find((tileMap) => tileMap.id === id) || TILE_MAPS[0];
}

function seededNoise(seed, x, y) {
  let value = seed + x * 374761393 + y * 668265263;
  value = (value ^ (value >>> 13)) * 1274126177;
  value = (value ^ (value >>> 16)) >>> 0;
  return value / 4294967295;
}

function createTileMapData(map, mapId = TILE_MAPS[0].id) {
  const definition = tileMapById(mapId);
  const rows = map.map((row) => row.slice());
  return {
    id: definition.id,
    name: definition.name,
    columns: W,
    rowCount: H,
    rows,
    size: W * H,
    tiles: rows.flat(),
    getTile(col, row) {
      return this.rows[row]?.[col] || "floor";
    },
  };
}

function syncTileMap() {
  state.tileMap = createTileMapData(state.map, state.mapId);
  state.tilesDirty = true;
}

function isSpawnSafeTile(x, y) {
  return SPAWN_CLEAR_TILES.some((tiles) => tiles.some((tile) => tile.x === x && tile.y === y));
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
    bombs: 1,
    range: 2,
    cooldown: 0,
    dirX: 0,
    dirY: 0,
    path: [],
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
  if (state.phase === "story") {
    updateStoryInterlude();
    maybeBroadcastState();
    return;
  }
  if (state.phase !== "play") {
    updateReadyPhase(dt);
    maybeBroadcastState();
    return;
  }

  state.elapsed += dt;
  state.timeLeft = Math.max(0, GAME_SECONDS - state.elapsed);
  if (state.timeLeft <= 0) {
    endGame("Time is up.", winnerByScore());
    return;
  }

  updatePlayers(dt);
  updateBots(dt);
  updateBombPassability();
  updateBombs(dt);
  updateFlames(dt);
  state.startFlash = Math.max(0, (state.startFlash || 0) - dt);
  checkWinner();
  maybeBroadcastState();
}

function updateStoryInterlude() {
  const player = state.players.find((item) => !item.remote) || state.players[0];
  if (!player) return;
  const input = inputForPlayer(player);
  if (input.bomb && !state.storyLock) {
    state.storyLock = true;
    beginStoryLevel();
  }
  if (!input.bomb) state.storyLock = false;
}

function updateReadyPhase(dt) {
  updateReadyInputs();
  if (state.phase === "waiting" && allPlayersReady()) {
    state.phase = "countdown";
    state.countdown = COUNTDOWN_SECONDS;
  }
  if (state.phase === "countdown") {
    state.countdown = Math.max(0, state.countdown - dt);
    if (state.countdown <= 0) {
      state.phase = "play";
      state.startFlash = 0.65;
      state.readyLocks = Object.fromEntries(state.players.map((player) => [player.id, true]));
    }
  }
}

function updateReadyInputs() {
  for (const player of state.players) {
    if (player.dead || state.ready?.[player.id]) continue;
    const input = inputForPlayer(player);
    if (input.bomb) state.ready[player.id] = true;
  }
}

function allPlayersReady() {
  const activePlayers = state.players.filter((player) => !player.dead);
  return activePlayers.length > 0 && activePlayers.every((player) => state.ready?.[player.id]);
}

function beginStoryLevel() {
  const level = STORY_LEVELS[state.storyLevel] || STORY_LEVELS[0];
  const keptPlayer = state.players[0];
  const keptScore = state.score || 0;
  state.mapId = level.mapId;
  state.map = makeMap(level.mapId);
  syncTileMap();
  state.bombs = [];
  state.flames = [];
  state.players = [makePlayer("p1", 0, false)];
  if (keptPlayer) {
    state.players[0].lives = keptPlayer.lives;
    state.players[0].bombs = keptPlayer.bombs;
    state.players[0].range = keptPlayer.range;
  }
  state.bots = makeBots("story");
  state.ready = {};
  state.readyLocks = {};
  state.phase = "waiting";
  state.countdown = COUNTDOWN_SECONDS;
  state.score = keptScore;
  state.elapsed = 0;
  state.timeLeft = GAME_SECONDS;
  state.storyStage = "level";
  els.mapSelect.value = state.mapId;
  render(true);
}

function updatePlayers(dt) {
  for (const player of state.players) {
    if (player.dead) continue;
    player.cooldown = Math.max(0, player.cooldown - dt);
    player.invulnerable = Math.max(0, player.invulnerable - dt);
    const input = inputForPlayer(player);
    moveActor(player, input.x, input.y, player.speed, dt);
    if (state.readyLocks?.[player.id] && !input.bomb) state.readyLocks[player.id] = false;
    if (input.bomb && !state.readyLocks?.[player.id]) placeBomb(player);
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
  const aligned = alignToGrid(actor.x, actor.y, dirX, dirY, speed, dt);
  actor.x = aligned.x;
  actor.y = aligned.y;
  const nextX = actor.x + dirX * speed * dt;
  const nextY = actor.y + dirY * speed * dt;
  if (canStand(nextX, actor.y, actor.id)) actor.x = nextX;
  if (canStand(actor.x, nextY, actor.id)) actor.y = nextY;
}

function alignToGrid(x, y, dirX, dirY, speed, dt) {
  const snap = speed * dt * 1.5;
  if (dirX && !dirY) y = approach(y, Math.round(y), snap);
  if (dirY && !dirX) x = approach(x, Math.round(x), snap);
  return { x, y };
}

function approach(value, target, amount) {
  if (Math.abs(value - target) <= amount) return target;
  return value + Math.sign(target - value) * amount;
}

function canStand(x, y, actorId = "") {
  const centerX = x + 0.5;
  const centerY = y + 0.5;
  const checks = [
    [centerX - ACTOR_RADIUS, centerY - ACTOR_RADIUS],
    [centerX + ACTOR_RADIUS, centerY - ACTOR_RADIUS],
    [centerX - ACTOR_RADIUS, centerY + ACTOR_RADIUS],
    [centerX + ACTOR_RADIUS, centerY + ACTOR_RADIUS],
  ];

  const openTiles = checks.every(([cx, cy]) => {
    const gx = Math.floor(cx);
    const gy = Math.floor(cy);
    if (!inBounds(gx, gy)) return false;
    const tile = state.map[gy][gx];
    if (tile === "wall" || tile === "block") return false;
    return !state.bombs.some((bomb) => blocksActorOnBomb(bomb, actorId, gx, gy));
  });
  return openTiles && !touchesActor(centerX, centerY, actorId);
}

function blocksActorOnBomb(bomb, actorId, x, y) {
  if (bomb.x !== x || bomb.y !== y) return false;
  if (bomb.passableFor?.includes(actorId)) return false;
  if (bomb.owner !== actorId) return true;
  const actor = allActors().find((item) => item.id === actorId);
  return !actor || Math.round(actor.x) !== bomb.x || Math.round(actor.y) !== bomb.y;
}

function touchesActor(centerX, centerY, actorId) {
  return allActors().some((actor) => {
    if (actor.dead || actor.id === actorId) return false;
    const dx = centerX - (actor.x + 0.5);
    const dy = centerY - (actor.y + 0.5);
    return Math.hypot(dx, dy) < ACTOR_GAP;
  });
}

function allActors() {
  return [...state.players, ...state.bots];
}

function placeBomb(player) {
  if (player.cooldown > 0) return;
  const x = Math.round(player.x);
  const y = Math.round(player.y);
  const active = state.bombs.filter((bomb) => bomb.owner === player.id).length;
  if (active >= player.bombs || state.bombs.some((bomb) => bomb.x === x && bomb.y === y)) return;
  state.bombs.push({ id: `bomb-${state.nextId++}`, owner: player.id, x, y, range: player.range, timer: BOMB_TIME, passableFor: [player.id] });
  player.cooldown = 0.34;
}

function updateBombPassability() {
  for (const bomb of state.bombs) {
    if (!Array.isArray(bomb.passableFor) || !bomb.passableFor.length) continue;
    bomb.passableFor = bomb.passableFor.filter((actorId) => {
      const actor = allActors().find((item) => item.id === actorId && !item.dead);
      return actor && actorOverlapsTile(actor, bomb.x, bomb.y);
    });
  }
}

function actorOverlapsTile(actor, tileX, tileY) {
  const centerX = actor.x + 0.5;
  const centerY = actor.y + 0.5;
  return centerX + ACTOR_RADIUS > tileX &&
    centerX - ACTOR_RADIUS < tileX + 1 &&
    centerY + ACTOR_RADIUS > tileY &&
    centerY - ACTOR_RADIUS < tileY + 1;
}

function pickupPower(player) {
  const x = Math.round(player.x);
  const y = Math.round(player.y);
  const power = state.map[y]?.[x];
  if (power !== "power-range" && power !== "power-bomb") return;
  state.map[y][x] = "floor";
  syncTileMap();
  if (power === "power-range") player.range += 1;
  else player.bombs += 1;
  state.score += 75;
}

function updateBots(dt) {
  for (const bot of state.bots) {
    if (bot.dead) continue;
    bot.cooldown = Math.max(0, bot.cooldown - dt);
    bot.rethink -= dt;
    if (bot.rethink <= 0 || !canStand(bot.x + bot.dirX * 0.36, bot.y + bot.dirY * 0.36, bot.id)) {
      chooseBotAction(bot);
    }
    moveActor(bot, bot.dirX, bot.dirY, bot.speed, dt);
    maybeBotBomb(bot);
    pickupPower(bot);
    if (isOnFlame(bot.x, bot.y)) killBot(bot);
  }
}

function chooseBotAction(bot) {
  const cell = actorCell(bot);
  const danger = dangerAt(cell.x, cell.y);
  const enemies = botEnemies(bot);
  let path = null;

  if (danger > 0) {
    path = findSafePath(bot);
  }
  if (!path && bot.path?.length) {
    path = trimPath(bot, bot.path);
  }
  if (!path) {
    const powerPath = findPathToPower(bot);
    const attackPath = findPathToAttackSpot(bot, enemies);
    const enemyPath = findPathToNearestEnemy(bot, enemies);
    path = attackPath || (powerPath && (!enemyPath || powerPath.length <= enemyPath.length + 2) ? powerPath : enemyPath);
  }
  if (!path) {
    path = findPathToBreakableWall(bot);
  }

  bot.path = path || [];
  setBotDirectionFromPath(bot, bot.path);
  bot.rethink = danger > 0 ? 0.08 : 0.22 + Math.random() * 0.28;
}

function maybeBotBomb(bot) {
  if (bot.cooldown > 0) return;
  const x = Math.round(bot.x);
  const y = Math.round(bot.y);
  if (dangerAt(x, y) > 0) return;
  const escape = findSafePath(bot, { x, y, range: bot.range, owner: bot.id, timer: BOMB_TIME });
  if (!escape) return;
  const target = nearest(bot, botEnemies(bot));
  const shouldAttack = target && canBombFromCellHit(bot, { x, y }, target);
  const shouldBreak = hasAdjacentBlock(x, y) && (!target || distance(x, y, Math.round(target.x), Math.round(target.y)) > 1);
  if (shouldAttack || shouldBreak) {
    placeBomb(bot);
    bot.path = escape;
    setBotDirectionFromPath(bot, bot.path);
    bot.rethink = 0.08;
  }
}

function botEnemies(bot) {
  return [
    ...state.players.filter((player) => !player.dead),
    ...state.bots.filter((other) => !other.dead && other.id !== bot.id),
  ];
}

function canBombFromCellHit(bot, cell, target) {
  const bx = cell.x;
  const by = cell.y;
  const tx = Math.round(target.x);
  const ty = Math.round(target.y);
  if (bx !== tx && by !== ty) return false;
  if (distance(bx, by, tx, ty) > bot.range) return false;
  const dx = Math.sign(tx - bx);
  const dy = Math.sign(ty - by);
  for (let step = 1; step <= distance(bx, by, tx, ty); step++) {
    const tile = state.map[by + dy * step]?.[bx + dx * step];
    if (tile === "wall" || tile === "block") return false;
  }
  return true;
}

function hasAdjacentBlock(x, y) {
  return [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => state.map[y + dy]?.[x + dx] === "block");
}

function isDangerTile(x, y) {
  return dangerAt(x, y) > 0;
}

function dangerAt(x, y, extraBomb = null) {
  if (isFlameTile(x, y)) return 100;
  const bombs = extraBomb ? [...state.bombs, extraBomb] : state.bombs;
  let danger = 0;
  for (const bomb of bombs) {
    if (!blastTiles(bomb).has(`${x},${y}`)) continue;
    danger = Math.max(danger, bomb.timer <= 0.7 ? 90 : 35);
  }
  return danger;
}

function blastTiles(bomb) {
  const tiles = new Set([`${bomb.x},${bomb.y}`]);
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    for (let step = 1; step <= bomb.range; step++) {
      const x = bomb.x + dx * step;
      const y = bomb.y + dy * step;
      if (!inBounds(x, y) || state.map[y][x] === "wall") break;
      tiles.add(`${x},${y}`);
      if (state.map[y][x] === "block") break;
    }
  }
  return tiles;
}

function actorCell(actor) {
  return { x: Math.round(actor.x), y: Math.round(actor.y) };
}

function setBotDirectionFromPath(bot, path) {
  const next = path?.[0];
  if (!next) {
    bot.dirX = 0;
    bot.dirY = 0;
    return;
  }
  const dx = next.x - bot.x;
  const dy = next.y - bot.y;
  bot.dirX = Math.abs(dx) > 0.08 ? Math.sign(dx) : 0;
  bot.dirY = !bot.dirX && Math.abs(dy) > 0.08 ? Math.sign(dy) : 0;
  if (Math.abs(next.x - bot.x) < 0.16 && Math.abs(next.y - bot.y) < 0.16) path.shift();
}

function trimPath(bot, path) {
  const next = path[0];
  if (!next || !canEnterCell(next.x, next.y, bot.id, actorCell(bot)) || isDangerTile(next.x, next.y)) return null;
  return path;
}

function findSafePath(bot, extraBomb = null) {
  return findPath(bot, (cell) => {
    if (cell.depth === 0) return false;
    return dangerAt(cell.x, cell.y, extraBomb) === 0;
  }, {
    extraBomb,
    maxDepth: extraBomb ? 6 : BOT_LOOKAHEAD,
    allowFutureDanger: true,
    score: (cell) => dangerAt(cell.x, cell.y, extraBomb) * 10 + cell.depth,
  });
}

function findPathToPower(bot) {
  return findPath(bot, (cell) => {
    const tile = state.map[cell.y]?.[cell.x];
    return tile === "power-range" || tile === "power-bomb";
  }, { maxDepth: 12, avoidDanger: true });
}

function findPathToNearestEnemy(bot, enemies) {
  if (!enemies.length) return null;
  return findPath(bot, (cell) => enemies.some((enemy) => distance(cell.x, cell.y, Math.round(enemy.x), Math.round(enemy.y)) <= 1), {
    maxDepth: 16,
    avoidDanger: true,
    score: (cell) => {
      const nearestEnemy = nearest(cell, enemies.map((enemy) => actorCell(enemy)));
      return nearestEnemy ? distance(cell.x, cell.y, nearestEnemy.x, nearestEnemy.y) : 0;
    },
  });
}

function findPathToAttackSpot(bot, enemies) {
  if (!enemies.length) return null;
  return findPath(bot, (cell) => {
    if (dangerAt(cell.x, cell.y) > 0) return false;
    if (!enemies.some((enemy) => canBombFromCellHit(bot, cell, enemy))) return false;
    return Boolean(findEscapePathFromCell(bot, cell));
  }, {
    maxDepth: 14,
    avoidDanger: true,
    score: (cell) => {
      const target = nearest(cell, enemies.map((enemy) => actorCell(enemy)));
      return target ? distance(cell.x, cell.y, target.x, target.y) : 0;
    },
  });
}

function findPathToBreakableWall(bot) {
  return findPath(bot, (cell) => hasAdjacentBlock(cell.x, cell.y) && Boolean(findEscapePathFromCell(bot, cell)), {
    maxDepth: 14,
    avoidDanger: true,
  });
}

function findEscapePathFromCell(bot, cell) {
  return findPath(bot, (candidate) => {
    if (candidate.depth === 0) return false;
    return dangerAt(candidate.x, candidate.y, { x: cell.x, y: cell.y, range: bot.range, owner: bot.id, timer: BOMB_TIME }) === 0;
  }, {
    start: cell,
    extraBomb: { x: cell.x, y: cell.y, range: bot.range, owner: bot.id, timer: BOMB_TIME },
    maxDepth: 6,
    allowFutureDanger: true,
  });
}

function findPath(bot, goal, options = {}) {
  const start = options.start || actorCell(bot);
  const queue = [{ ...start, depth: 0, path: [] }];
  const seen = new Set([`${start.x},${start.y}`]);
  const matches = [];
  while (queue.length) {
    const cell = queue.shift();
    if (goal(cell)) matches.push(cell);
    if (cell.depth >= (options.maxDepth || 12)) continue;
    for (const [dx, dy] of shuffledDirections()) {
      const nx = cell.x + dx;
      const ny = cell.y + dy;
      const key = `${nx},${ny}`;
      if (seen.has(key)) continue;
      if (!canEnterCell(nx, ny, bot.id, start)) continue;
      const danger = dangerAt(nx, ny, options.extraBomb);
      if (danger >= 90) continue;
      if (!options.allowFutureDanger && danger > 0) continue;
      if (options.avoidDanger && danger > 0) continue;
      seen.add(key);
      queue.push({ x: nx, y: ny, depth: cell.depth + 1, path: [...cell.path, { x: nx, y: ny }] });
    }
  }
  if (!matches.length) return null;
  matches.sort((a, b) => (options.score?.(a) || a.depth) - (options.score?.(b) || b.depth));
  return matches[0].path;
}

function canEnterCell(x, y, actorId, start) {
  if (!inBounds(x, y)) return false;
  const tile = state.map[y][x];
  if (tile === "wall" || tile === "block") return false;
  if (state.bombs.some((bomb) => bomb.x === x && bomb.y === y && !bomb.passableFor?.includes(actorId) && !(bomb.owner === actorId && start.x === x && start.y === y))) return false;
  return !allActors().some((actor) => !actor.dead && actor.id !== actorId && Math.round(actor.x) === x && Math.round(actor.y) === y);
}

function shuffledDirections() {
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (let i = dirs.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [dirs[i], dirs[j]] = [dirs[j], dirs[i]];
  }
  return dirs;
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
        state.map[y][x] = rollPower();
        syncTileMap();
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

function rollPower() {
  if (Math.random() >= 0.34) return "floor";
  return Math.random() < 0.5 ? "power-range" : "power-bomb";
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
    checkWinner();
    return;
  }
  player.x = player.spawnX;
  player.y = player.spawnY;
}

function killBot(bot) {
  bot.dead = true;
  state.score += 150;
  checkWinner();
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

function checkWinner() {
  const alive = aliveContestants();
  const alivePlayers = state.players.filter((player) => !player.dead);
  if (state.mode === "story") {
    if (!alivePlayers.length) endGame("Story failed.", null);
    else if (!state.bots.some((bot) => !bot.dead)) completeStoryLevel();
    return;
  }
  if (alive.length === 1) endGame("Game over.", alive[0]);
  else if (!state.players.some((player) => !player.dead)) endGame("All players are out.", alive[0] || null);
  else if (!state.bots.some((bot) => !bot.dead) && alivePlayers.length === 1) endGame("Arena cleared.", { type: "player", actor: alivePlayers[0] });
}

function aliveContestants() {
  return [
    ...state.players.filter((player) => !player.dead).map((player) => ({ type: "player", actor: player })),
    ...state.bots.filter((bot) => !bot.dead).map((bot) => ({ type: "bot", actor: bot })),
  ];
}

function bestAlivePlayer() {
  const players = state.players.filter((player) => !player.dead);
  players.sort((a, b) => b.lives - a.lives || a.slot - b.slot);
  return players[0] ? { type: "player", actor: players[0] } : null;
}

function winnerByScore() {
  const player = bestAlivePlayer();
  if (player) return player;
  return aliveContestants()[0] || null;
}

function winnerLabel(winner) {
  if (!winner) return "No winner";
  if (winner.type === "player") return `Winner: Player ${winner.actor.slot + 1}`;
  return `Winner: Bot ${winner.actor.slot + 1}`;
}

function completeStoryLevel() {
  const currentLevel = state.storyLevel;
  if (currentLevel >= STORY_LEVELS.length - 1) {
    endGame("Story complete.", { type: "player", actor: state.players[0] });
    return;
  }
  state.storyStage = "complete";
  state.storyLevel = currentLevel + 1;
  state.phase = "story";
  state.bombs = [];
  state.flames = [];
  state.ready = {};
  state.readyLocks = {};
  state.storyLock = true;
  setStatus(`Level ${currentLevel + 1} cleared. Press action for the next chapter.`);
}

function endGame(message, winner = null) {
  state.running = false;
  state.phase = "ended";
  state.winner = winnerLabel(winner);
  state.storyStage = winner?.type === "player" ? "victory" : "defeat";
  state.scoreSubmitted = false;
  els.scoreForm.classList.remove("hidden");
  setStatus(`${message} ${state.winner}. Press Start to play again.`);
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
  renderStatus();
  renderStory();
  renderStartOverlay();
  renderScores();
  renderTiles(forceTiles);
  renderFlames();
  renderEntities();
}

function renderHud() {
  const firstAlive = state.players.find((player) => !player.dead) || state.players[0];
  setTextIfChanged(els.time, "time", formatTime(state.timeLeft));
  setTextIfChanged(els.score, "score", String(state.score || 0));
  setTextIfChanged(els.lives, "lives", firstAlive ? String(firstAlive.lives) : "0");
  const boardClass = `board map-${state.mapId || TILE_MAPS[0].id}`;
  if (renderCache.boardClass !== boardClass) {
    els.board.className = boardClass;
    renderCache.boardClass = boardClass;
    measureTile();
  }
}

function renderStory() {
  els.storyText.closest(".story-panel").classList.toggle("hidden", state.mode !== "story");
  if (state.mode !== "story") return;
  const level = STORY_LEVELS[state.storyLevel] || STORY_LEVELS[STORY_LEVELS.length - 1];
  if (state.phase === "ended") {
    els.storyText.textContent = state.winner?.startsWith("Winner: Player") ? level.complete : STORY_DEFEAT;
  } else if (state.storyStage === "complete") {
    const previous = STORY_LEVELS[Math.max(0, state.storyLevel - 1)];
    els.storyText.textContent = previous.complete;
  } else {
    els.storyText.textContent = level.intro;
  }
}

function renderStatus() {
  if (state.mode === "join" && !state.players.length) return;
  if (state.phase === "ended") {
    setStatus(`${state.winner}. Press Start to play again.`);
    return;
  }
  if (state.phase === "waiting") {
    setStatus(`Ready: ${readySummary()}. Press bomb action to ready.`);
    return;
  }
  if (state.phase === "countdown") {
    setStatus(`Starting in ${Math.ceil(state.countdown)}.`);
  }
}

function readySummary() {
  const players = state.players.filter((player) => !player.dead);
  const ready = players.filter((player) => state.ready?.[player.id]).length;
  return `${ready}/${players.length}`;
}

function renderStartOverlay() {
  if (state.mode === "join" && !state.players.length) {
    els.startOverlay.classList.add("hidden");
    return;
  }
  if (state.phase === "ended") {
    els.startOverlayTitle.textContent = state.winner || "Game over";
    els.startOverlayHint.textContent = state.mode === "story" ? els.storyText.textContent : "Press Start to play again";
    els.startOverlay.classList.remove("hidden", "countdown");
    els.startOverlay.classList.add("ended");
    return;
  }
  if (state.phase === "story") {
    const level = STORY_LEVELS[state.storyLevel] || STORY_LEVELS[0];
    const previous = STORY_LEVELS[Math.max(0, state.storyLevel - 1)];
    els.startOverlayTitle.textContent = state.storyStage === "complete" ? previous.title : level.title;
    els.startOverlayHint.textContent = `${els.storyText.textContent} Press action to continue.`;
    els.startOverlay.classList.remove("hidden", "countdown", "ended");
    return;
  }
  if (state.phase === "waiting") {
    els.startOverlayTitle.textContent = "Press action to begin";
    els.startOverlayHint.textContent = `Ready: ${readySummary()}`;
    els.startOverlay.classList.remove("hidden", "countdown", "ended");
    return;
  }
  if (state.phase === "countdown") {
    els.startOverlayTitle.textContent = String(Math.max(1, Math.ceil(state.countdown)));
    els.startOverlayHint.textContent = "Starting in";
    els.startOverlay.classList.remove("hidden");
    els.startOverlay.classList.remove("ended");
    els.startOverlay.classList.add("countdown");
    return;
  }
  if ((state.startFlash || 0) > 0) {
    els.startOverlayTitle.textContent = "Start";
    els.startOverlayHint.textContent = "";
    els.startOverlay.classList.remove("hidden");
    els.startOverlay.classList.remove("ended");
    els.startOverlay.classList.add("countdown");
    return;
  }
  els.startOverlay.classList.add("hidden");
}

function renderTiles(force = false) {
  if (!force && !state.tilesDirty) return;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const node = tileNodes[y * W + x];
      const tile = state.tileMap?.getTile ? state.tileMap.getTile(x, y) : state.map[y][x];
      const className = `tile ${tile === "floor" ? "" : tile}`.trim();
      if (force || node.className !== className) {
        node.className = className;
        node.dataset.tile = tile;
      }
    }
  }
  state.tilesDirty = false;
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
    const node = entityNode(bot.id, `entity bot bot-${Math.max(0, bot.slot)}`);
    placeNode(node, bot.x, bot.y);
    liveIds.add(bot.id);
  }
  pruneNodes(entityNodes, liveIds);
}

function renderFlames() {
  const liveIds = new Set();
  for (const flame of state.flames) {
    const node = flameNode(flame.id);
    const progress = 1 - flame.timer / FLAME_TIME;
    const life = Math.max(0, Math.min(1, progress));
    const bloom = Math.min(1, life / 0.28);
    const fade = life > 0.72 ? Math.max(0, 1 - (life - 0.72) / 0.28) : 1;
    node.style.opacity = fade.toFixed(3);
    node.style.setProperty("--scale", (0.42 + bloom * 0.58).toFixed(3));
    node.style.setProperty("--core-scale", (1.15 - Math.min(life, 0.8) * 0.55).toFixed(3));
    node.style.setProperty("--spin", `${((life - 0.5) * 26).toFixed(2)}deg`);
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
  if (!tilePx) measureTile();
  const transform = `translate3d(${x * tilePx}px, ${y * tilePx}px, 0)`;
  if (node.style.transform !== transform) node.style.transform = transform;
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

async function loadScores() {
  try {
    const response = await fetch("/api/scores");
    scores = response.ok ? await response.json() : [];
  } catch {
    scores = [];
  }
  scorePageIndex = clampScorePage(scorePageIndex);
  renderScores();
}

async function submitScore(event) {
  event.preventDefault();
  if (!state || state.scoreSubmitted) return;
  const name = (els.scoreName.value || "Player").trim() || "Player";
  const entry = {
    name,
    score: Math.max(0, Math.round(state.score || 0)),
    time: formatTime(state.elapsed || 0),
    mode: state.mode,
    map: tileMapById(state.mapId).name,
  };
  try {
    const response = await fetch("/api/scores", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(entry),
    });
    if (response.ok) {
      scores = await response.json();
      state.scoreSubmitted = true;
      els.submitScore.disabled = true;
      showSubmittedScore(name, entry.score, entry.time);
    }
  } catch {
    setStatus("Score submit failed.");
  }
  renderScores();
}

function showSubmittedScore(name, score, time) {
  const match = scores.find((entry) => entry.name === name && entry.score === score && entry.time === time);
  if (!match) return;
  const percentile = Math.max(1, Math.ceil((match.rank / Math.max(1, scores.length)) * 100));
  scorePageIndex = Math.floor((match.rank - 1) / SCORE_PAGE_SIZE);
  els.scorePercentile.textContent = `Congrats ${name}, top ${percentile}%, position ${ordinal(match.rank)}.`;
}

function renderScores() {
  if (!els.scoreRows) return;
  const totalPages = Math.max(1, Math.ceil(scores.length / SCORE_PAGE_SIZE));
  scorePageIndex = clampScorePage(scorePageIndex);
  const start = scorePageIndex * SCORE_PAGE_SIZE;
  const page = scores.slice(start, start + SCORE_PAGE_SIZE);
  const rowsKey = JSON.stringify(page);
  if (renderCache.scoreRowsKey !== rowsKey) {
    els.scoreRows.innerHTML = page.length ? page.map((entry) => (
      `<tr><td>${ordinal(entry.rank)}</td><td>${escapeHtml(entry.name)}</td><td>${entry.score}</td><td>${escapeHtml(entry.time)}</td></tr>`
    )).join("") : '<tr><td colspan="4">No scores yet</td></tr>';
    renderCache.scoreRowsKey = rowsKey;
  }
  const pageText = `Page ${scorePageIndex + 1}/${totalPages}`;
  if (renderCache.scorePage !== pageText) {
    els.scorePage.textContent = pageText;
    renderCache.scorePage = pageText;
  }
  setDisabledIfChanged(els.scorePrev, scorePageIndex <= 0);
  setDisabledIfChanged(els.scoreNext, scorePageIndex >= totalPages - 1);
}

function changeScorePage(delta) {
  scorePageIndex = clampScorePage(scorePageIndex + delta);
  renderScores();
}

function clampScorePage(page) {
  const totalPages = Math.max(1, Math.ceil(scores.length / SCORE_PAGE_SIZE));
  return Math.max(0, Math.min(totalPages - 1, page));
}

function ordinal(value) {
  const suffix = value % 10 === 1 && value % 100 !== 11 ? "st" :
    value % 10 === 2 && value % 100 !== 12 ? "nd" :
      value % 10 === 3 && value % 100 !== 13 ? "rd" : "th";
  return `${value}${suffix}`;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[char]);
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
  const sanitized = {
    mode: snapshot.mode || "solo",
    running: snapshot.running !== false,
    paused: false,
    winner: snapshot.winner || "",
    phase: snapshot.phase || "waiting",
    countdown: Number(snapshot.countdown) || COUNTDOWN_SECONDS,
    ready: snapshot.ready && typeof snapshot.ready === "object" ? snapshot.ready : {},
    readyLocks: snapshot.readyLocks && typeof snapshot.readyLocks === "object" ? snapshot.readyLocks : {},
    mapId: tileMapById(snapshot.mapId).id,
    storyLevel: Number(snapshot.storyLevel) || 0,
    storyStage: snapshot.storyStage || "intro",
    storyLock: Boolean(snapshot.storyLock),
    scoreSubmitted: Boolean(snapshot.scoreSubmitted),
    elapsed: Number(snapshot.elapsed) || 0,
    score: Number(snapshot.score) || 0,
    timeLeft: Number(snapshot.timeLeft) || GAME_SECONDS,
    map: Array.isArray(snapshot.map) ? sanitizeMap(snapshot.map, tileMapById(snapshot.mapId).id) : makeMap(tileMapById(snapshot.mapId).id),
    bombs: Array.isArray(snapshot.bombs) ? snapshot.bombs : [],
    flames: Array.isArray(snapshot.flames) ? snapshot.flames : [],
    players: Array.isArray(snapshot.players) ? snapshot.players : makePlayers(snapshot.mode || "solo"),
    bots: Array.isArray(snapshot.bots) ? snapshot.bots : makeBots(snapshot.mode || "solo"),
    nextId: Number(snapshot.nextId) || 1,
  };
  sanitized.tileMap = createTileMapData(sanitized.map, sanitized.mapId);
  sanitized.tilesDirty = true;
  return sanitized;
}

function sanitizeMap(map, mapId = TILE_MAPS[0].id) {
  if (map.length !== H || map.some((row) => !Array.isArray(row) || row.length !== W)) {
    return makeMap(mapId);
  }
  const tileMap = tileMapById(mapId);
  return map.map((row, y) => row.map((tile, x) => {
    if (tile === "power") return seededNoise(tileMap.seed + 31, x, y) < 0.5 ? "power-range" : "power-bomb";
    return VALID_TILES.has(tile) ? tile : "floor";
  }));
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
  if (els.status.textContent !== text) els.status.textContent = text;
}

function setTextIfChanged(node, cacheKey, text) {
  if (renderCache[cacheKey] === text) return;
  node.textContent = text;
  renderCache[cacheKey] = text;
}

function setDisabledIfChanged(node, disabled) {
  if (node.disabled !== disabled) node.disabled = disabled;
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
