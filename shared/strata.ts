export type LayerKey = "glass" | "ice" | "stone" | "metal" | "crystal" | "core";

export interface LayerDef {
  index: number;
  key: LayerKey;
  name: string;
  gpA: number;
  gpB: number;
  cellCount: number;
  startIndex: number;
  radius: number;
  baseHp: number;
  accentHex: string;
  bgCenter: string;
  bgEdge: string;
  floorGlowHex: string;
}

/**
 * 5 concentric classic Goldberg shells (dual of a subdivided icosahedron).
 * No Lloyd or area-equalising relaxation: hexes stay symmetric.
 * Tile ids/counts stay GP(5,0)=252, GP(5,1)=312, GP(6,0)=362, GP(6,1)=432, GP(6,1)=432 => 1,790.
 * Radii sit just inside each other; shell thickness is ~1.5% of radius in the renderer.
 */
export const SHELL_LAYERS: readonly LayerDef[] = [
  {
    index: 0,
    key: "glass",
    name: "Glass",
    gpA: 5,
    gpB: 0,
    cellCount: 252,
    startIndex: 0,
    radius: 2.32,
    baseHp: 1,
    accentHex: "#5ee0c8",
    bgCenter: "rgba(12, 48, 52, 0.55)",
    bgEdge: "#03080a",
    floorGlowHex: "#2dd4bf",
  },
  {
    index: 1,
    key: "ice",
    name: "Ice",
    gpA: 5,
    gpB: 1,
    cellCount: 312,
    startIndex: 252,
    radius: 2.265,
    baseHp: 2,
    accentHex: "#dbeafe",
    bgCenter: "rgba(28, 52, 82, 0.55)",
    bgEdge: "#050910",
    floorGlowHex: "#93c5fd",
  },
  {
    index: 2,
    key: "stone",
    name: "Stone",
    gpA: 6,
    gpB: 0,
    cellCount: 362,
    startIndex: 564,
    radius: 2.21,
    baseHp: 3,
    accentHex: "#d4a574",
    bgCenter: "rgba(72, 42, 28, 0.58)",
    bgEdge: "#0a0705",
    floorGlowHex: "#c4854a",
  },
  {
    index: 3,
    key: "metal",
    name: "Metal",
    gpA: 6,
    gpB: 1,
    cellCount: 432,
    startIndex: 926,
    radius: 2.155,
    baseHp: 4,
    accentHex: "#e8b48a",
    bgCenter: "rgba(58, 32, 20, 0.58)",
    bgEdge: "#080605",
    floorGlowHex: "#c47a4a",
  },
  {
    index: 4,
    key: "crystal",
    name: "Crystal",
    gpA: 6,
    gpB: 1,
    cellCount: 432,
    startIndex: 1358,
    radius: 2.10,
    baseHp: 5,
    accentHex: "#c084fc",
    bgCenter: "rgba(48, 18, 78, 0.58)",
    bgEdge: "#07040e",
    floorGlowHex: "#a855f7",
  },
] as const;

export const CORE_LAYER: LayerDef = {
  index: 5,
  key: "core",
  name: "Core",
  gpA: 0,
  gpB: 0,
  cellCount: 1,
  startIndex: 1790,
  radius: 1.82,
  baseHp: 60,
  accentHex: "#fbbf24",
  bgCenter: "rgba(92, 52, 10, 0.62)",
  bgEdge: "#0b0703",
  floorGlowHex: "#f59e0b",
};

export const ALL_LAYERS: readonly LayerDef[] = [...SHELL_LAYERS, CORE_LAYER];

export const TOTAL_SHELL_CELLS = 1790;
export const CORE_CELL_INDEX = 1790;

export const BASE_TOTAL_HP =
  SHELL_LAYERS.reduce((sum, l) => sum + l.cellCount * l.baseHp, 0) + CORE_LAYER.baseHp;

export const MAX_TAPS_PER_SECOND = 8;
export const COMBO_WINDOW_MS = 1000;
export const TAPS_PER_COIN = 5;

export const COMBO_MILESTONES: Record<number, number> = {
  10: 5,
  25: 15,
  50: 40,
  100: 100,
};

// Freehand ink tank: 100 units (~one sphere-width of stroke), refills over 30s (1 unit / 300ms)
export const INK_TANK_MAX = 100;
export const INK_REFILL_DURATION_MS = 30_000;
export const INK_TANK_REFILL_INTERVAL_MS = 300;
export const PAINT_TANK_MAX = INK_TANK_MAX;
export const PAINT_TANK_REFILL_INTERVAL_MS = INK_TANK_REFILL_INTERVAL_MS;
export const PAINT_REFILL_COIN_COST = 15;
export const DRAW_TEX_SIZE = 128;
export const DRAW_INK_PER_TILE_WIDTH = 12;

export type DrawBrushSize = 1 | 2;

export interface DrawStrokeItem {
  id: number;
  cellIndex: number;
  deviceId: string;
  colorIndex: number;
  brushSize: DrawBrushSize;
  /** Flat quantized coordinates [x0, y0, x1, y1, ...] in 0..127 */
  points: number[];
  erased?: boolean;
}

export interface BatchDrawStrokeInput {
  cellIndex: number;
  colorIndex: number;
  brushSize: DrawBrushSize;
  /** Flat quantized coordinates [x0, y0, x1, y1, ...] in 0..127 */
  points: number[];
}

export interface BatchEraseOpInput {
  cellIndex: number;
  /** Quantized canvas x, y (0..127) and radius in texels */
  x: number;
  y: number;
  radius: number;
}

export function computeStrokeInkCost(points: number[]): number {
  if (points.length < 2) return 0;
  if (points.length === 2) return 2;
  let totalPx = 0;
  for (let i = 2; i < points.length; i += 2) {
    const dx = points[i] - points[i - 2];
    const dy = points[i + 1] - points[i - 1];
    totalPx += Math.hypot(dx, dy);
  }
  const tileWidths = totalPx / DRAW_TEX_SIZE;
  return Math.max(1, Math.min(40, Math.ceil(tileWidths * DRAW_INK_PER_TILE_WIDTH)));
}

// Single-tile image stamp rules (instant placement, no host approval)
export const STAMP_COIN_COST = 20;
export const STAMP_PRICE_PENCE = 49; // £0.49
export const PURCHASE_CHARITY_PERCENT = 30;
export const STAMP_CHARITY_PERCENT = PURCHASE_CHARITY_PERCENT;
export const STAMP_CHARITY_PENCE = 15; // 30% of 49p -> 15p
export const STAMP_MAX_BYTES = 200 * 1024;
export const STAMP_MAX_DIM = 512;

// Sponsor match: every coin spend adds 1p to demo charity total
export const COIN_SPONSOR_MATCH_PENCE = 1;
export const SPONSOR_MATCH_LABEL = "Sponsor match";

// Earn: 4 random mini-games (+30 coins) & Shar Link (+50 each)
export const MINI_GAME_TYPES = [
  "colour_clash",
  "quick_maths",
  "pattern",
  "reaction",
] as const;
export type MiniGameType = (typeof MINI_GAME_TYPES)[number];
export const MINI_GAME_REWARD_COINS = 30;
export const MINI_GAME_COOLDOWN_MS = 10_000;
export const ODD_COOLDOWN_MS = MINI_GAME_COOLDOWN_MS;
export const SHAR_LINK_REWARD_COINS = 50;
export const KIND_LINK_MAX_PER_HOUR = 5;
export const CHECK_IN_REWARD_COINS = 20;
export const CHECK_IN_COOLDOWN_MS = 180_000;
export const CHECK_IN_PROMPTS = [
  "Text someone you miss.",
  "Reply to that message you left on read.",
  "Stop ghosting your friends.",
  "Text your mum. She worries.",
  "Call your dad. Just say hi.",
  "Drink some water. Yes, now.",
  "Stop scrolling memes for one minute.",
  "Look out of a window.",
  "Stand up and stretch.",
  "Tell a friend their outfit is good.",
  "Send your group chat a nice message.",
  "Thank the person who made your coffee.",
  "Compliment a stranger in this room.",
  "Reply to the oldest unread message.",
  "Put your phone down for 30 seconds.",
  "Take three deep breaths.",
  "High five the person next to you.",
  "Tell someone you are proud of them.",
  "Send a voice note instead of a text.",
  "Ask someone how they are, and mean it.",
] as const;

/** Next Check in prompt index; never repeats the previous one. */
export function pickCheckInPromptIndex(previousIndex: number): number {
  const n = CHECK_IN_PROMPTS.length;
  if (n <= 1) return 0;
  if (previousIndex < 0 || previousIndex >= n) {
    return Math.floor(Math.random() * n);
  }
  const offset = 1 + Math.floor(Math.random() * (n - 1));
  return (previousIndex + offset) % n;
}

/** Linear samples along a pointer segment, excluding the start point (already painted). */
export function interpolatePointerSamples(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  spacingPx = 6,
  maxSteps = 20
): { x: number; y: number }[] {
  const dist = Math.hypot(toX - fromX, toY - fromY);
  const steps = Math.max(1, Math.min(maxSteps, Math.ceil(dist / Math.max(1, spacingPx))));
  const samples: { x: number; y: number }[] = [];
  for (let s = 1; s <= steps; s++) {
    const t = s / steps;
    samples.push({
      x: fromX + (toX - fromX) * t,
      y: fromY + (toY - fromY) * t,
    });
  }
  return samples;
}

export function shouldDrawInsteadOfRotate(opts: {
  interactionMode: "play" | "draw" | "stamp";
  rotateLock: boolean;
  isRightOrShiftRotate: boolean;
}): boolean {
  return opts.interactionMode === "draw" && !opts.rotateLock && !opts.isRightOrShiftRotate;
}

export const SURGE_DURATION_MS = 20_000;
export const SURGE_NEIGHBOUR_COUNT = 2;
export const SWEEP_DURATION_MS = 5_000;
export const CHISEL_CHARGES_PER_BUY = 5;
export const SHOCKWAVE_BREAK_COUNT = 19;
export const BLAST_BREAK_COUNT = SHOCKWAVE_BREAK_COUNT;

export interface PowerUpDef {
  id: "chisel" | "shockwave" | "surge";
  name: string;
  shortDesc: string;
  coinCost: number;
  pricePence: number;
  charityPercent: number;
  charityPence: number;
}

export const POWERUPS: readonly PowerUpDef[] = [
  {
    id: "chisel",
    name: "Sweep",
    shortDesc: "Drag to break, 5 s",
    coinCost: 40,
    pricePence: 99,
    charityPercent: PURCHASE_CHARITY_PERCENT,
    charityPence: 30,
  },
  {
    id: "shockwave",
    name: "Blast",
    shortDesc: "Break 19 at once",
    coinCost: 80,
    pricePence: 199,
    charityPercent: PURCHASE_CHARITY_PERCENT,
    charityPence: 60,
  },
  {
    id: "surge",
    name: "Surge",
    shortDesc: "Everyone triples, 20 s",
    coinCost: 150,
    pricePence: 299,
    charityPercent: PURCHASE_CHARITY_PERCENT,
    charityPence: 90,
  },
] as const;

export const POWERUP_MAP: Record<PowerUpDef["id"], PowerUpDef> = {
  chisel: POWERUPS[0],
  shockwave: POWERUPS[1],
  surge: POWERUPS[2],
};

export function computeRefilledPaintTank(
  savedTank: number,
  savedUpdatedAt: number,
  now: number
): { tank: number; updatedAt: number; nextRefillInMs: number } {
  const clamped = Math.max(0, Math.min(INK_TANK_MAX, savedTank));
  if (clamped >= INK_TANK_MAX) {
    return { tank: INK_TANK_MAX, updatedAt: now, nextRefillInMs: 0 };
  }
  const baseAt = savedUpdatedAt > 0 ? savedUpdatedAt : now;
  const elapsed = Math.max(0, now - baseAt);
  const gained = Math.floor(elapsed / INK_TANK_REFILL_INTERVAL_MS);
  if (gained <= 0) {
    return {
      tank: clamped,
      updatedAt: baseAt,
      nextRefillInMs: INK_TANK_REFILL_INTERVAL_MS - elapsed,
    };
  }
  const nextTank = Math.min(INK_TANK_MAX, clamped + gained);
  if (nextTank >= INK_TANK_MAX) {
    return { tank: INK_TANK_MAX, updatedAt: now, nextRefillInMs: 0 };
  }
  const newUpdatedAt = baseAt + gained * INK_TANK_REFILL_INTERVAL_MS;
  return {
    tank: nextTank,
    updatedAt: newUpdatedAt,
    nextRefillInMs: Math.max(0, INK_TANK_REFILL_INTERVAL_MS - (now - newUpdatedAt)),
  };
}

export function formatGbp(pence: number): string {
  return `£${(pence / 100).toFixed(2)}`;
}

export function formatGbpSymbol(pence: number): string {
  return `£${(pence / 100).toFixed(2)}`;
}

// 16 vivid drawing palette colours (index 1..16). Index 0 = clear.
export const GRAFFITI_PALETTE: readonly {
  index: number;
  name: string;
  hex: string;
  rgb: [number, number, number];
}[] = [
  { index: 1, name: "Coral Red", hex: "#ff4d5a", rgb: [255, 77, 90] },
  { index: 2, name: "Tangerine", hex: "#ff8c24", rgb: [255, 140, 36] },
  { index: 3, name: "Sun Gold", hex: "#ffd426", rgb: [255, 212, 38] },
  { index: 4, name: "Lime Spark", hex: "#84eb2a", rgb: [132, 235, 42] },
  { index: 5, name: "Mint Glow", hex: "#1ee39b", rgb: [30, 227, 155] },
  { index: 6, name: "Electric Cyan", hex: "#18d4f5", rgb: [24, 212, 245] },
  { index: 7, name: "Cobalt", hex: "#3878ff", rgb: [56, 120, 255] },
  { index: 8, name: "Ultraviolet", hex: "#8f52ff", rgb: [143, 82, 255] },
  { index: 9, name: "Magenta", hex: "#f038d0", rgb: [240, 56, 208] },
  { index: 10, name: "Rose Pink", hex: "#ff78b8", rgb: [255, 120, 184] },
  { index: 11, name: "Pure White", hex: "#f8fafc", rgb: [248, 250, 252] },
  { index: 12, name: "Warm Cream", hex: "#fde68a", rgb: [253, 230, 138] },
  { index: 13, name: "Teal Deep", hex: "#0d9488", rgb: [13, 148, 136] },
  { index: 14, name: "Crimson", hex: "#be123c", rgb: [190, 18, 60] },
  { index: 15, name: "Indigo Ink", hex: "#312e81", rgb: [49, 46, 129] },
  { index: 16, name: "Obsidian", hex: "#18181b", rgb: [24, 24, 27] },
] as const;

export const DRAW_SWATCHES = GRAFFITI_PALETTE.slice(0, 10);

export interface SoundSlotDef {
  key: string;
  label: string;
  group: string;
  isLoop: boolean;
  builtinCount: number;
}

export const SOUND_SLOT_DEFS: readonly SoundSlotDef[] = [
  ...SHELL_LAYERS.flatMap((l) => [
    { key: `${l.key}_tap`, label: `${l.name} tap`, group: l.name, isLoop: false, builtinCount: 4 },
    { key: `${l.key}_break`, label: `${l.name} break`, group: l.name, isLoop: false, builtinCount: 4 },
    { key: `${l.key}_collapse`, label: `${l.name} collapse`, group: l.name, isLoop: false, builtinCount: 2 },
    { key: `${l.key}_ambient_loop`, label: `${l.name} ambient`, group: l.name, isLoop: true, builtinCount: 1 },
  ]),
  { key: "paint_dab", label: "Draw brush", group: "Draw & Stamp", isLoop: true, builtinCount: 3 },
  { key: "stamp_placed", label: "Stamp placed", group: "Draw & Stamp", isLoop: false, builtinCount: 3 },
  { key: "sweep_activate", label: "Sweep", group: "Tools & Events", isLoop: false, builtinCount: 3 },
  { key: "blast_hit", label: "Blast", group: "Tools & Events", isLoop: false, builtinCount: 3 },
  { key: "surge_start", label: "Surge", group: "Tools & Events", isLoop: false, builtinCount: 2 },
  { key: "layer_revealed", label: "Layer revealed", group: "Tools & Events", isLoop: false, builtinCount: 2 },
  { key: "core_reveal", label: "Core reveal", group: "Tools & Events", isLoop: false, builtinCount: 2 },
  { key: "powerup_buy", label: "Tool bought", group: "Tools & Events", isLoop: false, builtinCount: 2 },
  { key: "refuel_success", label: "Refuel", group: "Tools & Events", isLoop: false, builtinCount: 2 },
  { key: "shar_link_opened", label: "Shar link", group: "Tools & Events", isLoop: false, builtinCount: 2 },
  { key: "ui_tick", label: "UI tick", group: "Tools & Events", isLoop: false, builtinCount: 3 },
  { key: "locked_tap", label: "Locked tap", group: "Tools & Events", isLoop: false, builtinCount: 2 },
  { key: "secret_reveal", label: "Secret reveal", group: "Secrets & Prize", isLoop: false, builtinCount: 2 },
  { key: "gem_collected", label: "Gem collected", group: "Secrets & Prize", isLoop: false, builtinCount: 2 },
  { key: "prize_draw", label: "Prize draw", group: "Secrets & Prize", isLoop: false, builtinCount: 2 },
  { key: "prize_winner", label: "Prize winner", group: "Secrets & Prize", isLoop: false, builtinCount: 2 },
] as const;

export const SOUND_SLOT_KEYS: readonly string[] = SOUND_SLOT_DEFS.map((d) => d.key);

export const SOUND_SLOT_MAP: Record<string, SoundSlotDef> = Object.fromEntries(
  SOUND_SLOT_DEFS.map((d) => [d.key, d])
);

export const SOUND_SLOT_ALIASES: Record<string, string> = {
  chisel_activate: "sweep_activate",
  shockwave_hit: "blast_hit",
  kind_link_opened: "shar_link_opened",
  workshop_success: "refuel_success",
  graffiti_stroke: "paint_dab",
};

export const BUNDLED_SOUND_BASE = "/sounds/default";

export const BUNDLED_SOUND_FILES: Record<string, readonly string[]> = {
  glass_ambient_loop: ["glass_ambient_loop.wav"],
  glass_collapse: ["glass_collapse.wav"],
  ice_ambient_loop: ["ice_ambient_loop.wav"],
  ice_collapse: ["ice_collapse.wav"],
  stone_ambient_loop: ["stone_ambient_loop.wav"],
  stone_collapse: ["stone_collapse.wav"],
  metal_ambient_loop: ["metal_ambient_loop.wav"],
  metal_collapse: ["metal_collapse.wav"],
  crystal_ambient_loop: ["crystal_ambient_loop.wav"],
  crystal_collapse: ["crystal_collapse.wav"],
  paint_dab: ["paint_dab.wav"],
  stamp_placed: ["stamp_placed.wav"],
  sweep_activate: ["sweep_activate.wav"],
  blast_hit: ["blast_hit.wav"],
  surge_start: ["surge_start.wav"],
  layer_revealed: ["layer_revealed.wav"],
  core_reveal: ["core_reveal.wav"],
  powerup_buy: ["powerup_buy.wav"],
  refuel_success: ["refuel_success.wav"],
  shar_link_opened: ["shar_link_opened.wav"],
  ui_tick: ["ui_tick.wav"],
};

export function bundledSoundUrls(slotKey: string): string[] {
  const files = BUNDLED_SOUND_FILES[normalizeSoundSlotKey(slotKey)] ?? [];
  return files.map((f) => `${BUNDLED_SOUND_BASE}/${f}`);
}

/** Map legacy numbered slot keys (e.g. glass_tap_1 -> glass_tap) cleanly. */
export function normalizeSoundSlotKey(rawKey: string): string {
  if (SOUND_SLOT_ALIASES[rawKey]) return SOUND_SLOT_ALIASES[rawKey];
  if (SOUND_SLOT_MAP[rawKey]) return rawKey;
  const stripped = rawKey.replace(/_[123]$/, "");
  if (SOUND_SLOT_ALIASES[stripped]) return SOUND_SLOT_ALIASES[stripped];
  if (SOUND_SLOT_MAP[stripped]) return stripped;
  return rawKey;
}

export function isLoopSoundSlot(slotKey: string): boolean {
  const norm = normalizeSoundSlotKey(slotKey);
  return Boolean(SOUND_SLOT_MAP[norm]?.isLoop);
}

export const SECRETS_PER_LAYER = 2;
export const SECRET_BREAK_TAPS = 3;
export const DEFAULT_PRIZE_TEXT = "a beer or anything from the Corgi Café menu";
export const PRIZE_LINE = "Prize: a beer or anything from the Corgi Café menu";
export const PLACEHOLDER_MEME_URLS = [
  "/memes/watermelon-dog.webp",
  "/memes/cat-tongue.webp",
  "/memes/doge-pot.webp",
] as const;

export interface SecretTileState {
  cellIndex: number;
  layerIndex: number;
  memeUrl: string;
  revealed: boolean;
  extraHits: number;
  broken: boolean;
  finderDeviceId: string | null;
  finderNickname: string | null;
  breakerDeviceId: string | null;
  breakerNickname: string | null;
}

export interface PublicSecretTile {
  cellIndex: number;
  layerIndex: number;
  memeUrl: string;
  extraHits: number;
  finderNickname: string | null;
}

export interface LastSecretReveal {
  cellIndex: number;
  memeUrl: string;
  finderNickname: string;
  at: number;
}

export function pickSecretTiles(memeUrls: string[]): SecretTileState[] {
  const pool = memeUrls.length > 0 ? memeUrls : [...PLACEHOLDER_MEME_URLS];
  const out: SecretTileState[] = [];
  let memeIdx = Math.floor(Math.random() * pool.length);
  for (const layer of SHELL_LAYERS) {
    const chosen = new Set<number>();
    while (chosen.size < SECRETS_PER_LAYER && chosen.size < layer.cellCount) {
      chosen.add(layer.startIndex + Math.floor(Math.random() * layer.cellCount));
    }
    for (const cellIndex of chosen) {
      out.push({
        cellIndex,
        layerIndex: layer.index,
        memeUrl: pool[memeIdx % pool.length],
        revealed: false,
        extraHits: 0,
        broken: false,
        finderDeviceId: null,
        finderNickname: null,
        breakerDeviceId: null,
        breakerNickname: null,
      });
      memeIdx += 1;
    }
  }
  return out;
}

export function publicSecretsFrom(secrets: SecretTileState[]): PublicSecretTile[] {
  return secrets
    .filter((s) => s.revealed && !s.broken)
    .map((s) => ({
      cellIndex: s.cellIndex,
      layerIndex: s.layerIndex,
      memeUrl: s.memeUrl,
      extraHits: s.extraHits,
      finderNickname: s.finderNickname,
    }));
}

export function hiddenSecretCells(secrets: SecretTileState[]): number[] {
  return secrets.filter((s) => !s.revealed && !s.broken).map((s) => s.cellIndex);
}

export function pickWeightedWinner<T extends { gems: number; taps: number; isSim?: boolean }>(
  players: T[]
): T | null {
  if (players.length === 0) return null;
  const humans = players.filter((p) => !p.isSim);
  const pool = humans.length > 0 ? humans : players;
  const gemHolders = pool.filter((p) => p.gems > 0);
  if (gemHolders.length > 0) {
    const total = gemHolders.reduce((sum, p) => sum + p.gems, 0);
    let roll = Math.random() * total;
    for (const p of gemHolders) {
      roll -= p.gems;
      if (roll <= 0) return p;
    }
    return gemHolders[gemHolders.length - 1];
  }
  const tapped = pool.filter((p) => p.taps > 0);
  if (tapped.length === 0) return pool[0] ?? null;
  return tapped[Math.floor(Math.random() * tapped.length)];
}

export interface AutoBalanceResult {
  expectedPlayers: number;
  targetMinutes: number;
  assumedTapsPerPlayerPerSec: number;
  targetTotalTaps: number;
  baseTotalHp: number;
  factor: number;
  layerMaxHp: number[];
  coreMaxHp: number;
  effectiveTotalHp: number;
}

export function computeAutoBalance(expectedPlayers: number, targetMinutes: number): AutoBalanceResult {
  const players = Math.max(1, Math.min(500, Math.round(expectedPlayers)));
  const minutes = Math.max(0.25, Math.min(60, Number(targetMinutes)));
  const assumedTapsPerPlayerPerSec = 2.5;
  const targetTotalTaps = Math.round(players * assumedTapsPerPlayerPerSec * minutes * 60);
  const rawFactor = targetTotalTaps / BASE_TOTAL_HP;
  const factor = Math.max(0.25, Math.min(45, Math.round(rawFactor * 100) / 100));

  const layerMaxHp = SHELL_LAYERS.map((l) =>
    Math.min(255, Math.max(1, Math.round(l.baseHp * factor)))
  );
  const coreMaxHp = Math.max(10, Math.round(CORE_LAYER.baseHp * factor));
  const effectiveTotalHp =
    SHELL_LAYERS.reduce((sum, l, i) => sum + l.cellCount * layerMaxHp[i], 0) + coreMaxHp;

  return {
    expectedPlayers: players,
    targetMinutes: minutes,
    assumedTapsPerPlayerPerSec,
    targetTotalTaps,
    baseTotalHp: BASE_TOTAL_HP,
    factor,
    layerMaxHp,
    coreMaxHp,
    effectiveTotalHp,
  };
}

export function computeDemoDefaultBalance(): AutoBalanceResult {
  const layerMaxHp = SHELL_LAYERS.map((l) => l.baseHp);
  const coreMaxHp = CORE_LAYER.baseHp;
  return {
    expectedPlayers: 30,
    targetMinutes: 4,
    assumedTapsPerPlayerPerSec: 2.5,
    targetTotalTaps: BASE_TOTAL_HP,
    baseTotalHp: BASE_TOTAL_HP,
    factor: 1,
    layerMaxHp,
    coreMaxHp,
    effectiveTotalHp: BASE_TOTAL_HP,
  };
}

export function getLayerForCell(cellIndex: number): LayerDef {
  if (cellIndex === CORE_CELL_INDEX) return CORE_LAYER;
  for (const layer of SHELL_LAYERS) {
    if (cellIndex >= layer.startIndex && cellIndex < layer.startIndex + layer.cellCount) {
      return layer;
    }
  }
  return SHELL_LAYERS[0];
}

export interface CellCoords {
  index: number;
  layerIndex: number;
  localIndex: number;
  nx: number;
  ny: number;
  nz: number;
}

export interface GoldbergCell extends CellCoords {
  /** Unit-sphere polygon corner vertices ordered CCW around (nx, ny, nz) */
  vertices: [number, number, number][];
  /** Planar UVs in [0, 1] x [0, 1] mapped to fit the hexagon/pentagon cleanly */
  uvs: [number, number][];
  /** Orthonormal tangent frame used for exact UV projection */
  tU: [number, number, number];
  tV: [number, number, number];
  /** Max radial projection extent used to normalize UV into [0,1]^2 */
  uvExtent: number;
  /** Global cell indices of edge-adjacent tiles on the same layer */
  neighbours: number[];
}

export function projectUnitPointToCellUv(
  cell: GoldbergCell,
  ux: number,
  uy: number,
  uz: number
): [number, number] {
  const dx = ux - cell.nx;
  const dy = uy - cell.ny;
  const dz = uz - cell.nz;
  const pu = dx * cell.tU[0] + dy * cell.tU[1] + dz * cell.tU[2];
  const pv = dx * cell.tV[0] + dy * cell.tV[1] + dz * cell.tV[2];
  const denom = cell.uvExtent * 2.02;
  return [0.5 + pu / denom, 0.5 + pv / denom];
}

type Vec3 = [number, number, number];

function vSub(p: Vec3, q: Vec3): Vec3 {
  return [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
}
function vAdd(p: Vec3, q: Vec3): Vec3 {
  return [p[0] + q[0], p[1] + q[1], p[2] + q[2]];
}
function vCross(p: Vec3, q: Vec3): Vec3 {
  return [
    p[1] * q[2] - p[2] * q[1],
    p[2] * q[0] - p[0] * q[2],
    p[0] * q[1] - p[1] * q[0],
  ];
}
function vDot(p: Vec3, q: Vec3): number {
  return p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
}
function vNorm(p: Vec3): Vec3 {
  const l = Math.hypot(p[0], p[1], p[2]) || 1;
  return [p[0] / l, p[1] / l, p[2] / l];
}

function polyAreaAndCentroid(verts: Vec3[], normal: Vec3): { area: number; centroid: Vec3 } {
  let area = 0;
  let cx = 0;
  let cy = 0;
  let cz = 0;
  const n = verts.length;
  for (let i = 0; i < n; i++) {
    const a = verts[i];
    const b = verts[(i + 1) % n];
    const cr = vCross(vSub(a, normal), vSub(b, normal));
    const triA = 0.5 * Math.hypot(cr[0], cr[1], cr[2]);
    area += triA;
    cx += (triA * (normal[0] + a[0] + b[0])) / 3;
    cy += (triA * (normal[1] + a[1] + b[1])) / 3;
    cz += (triA * (normal[2] + a[2] + b[2])) / 3;
  }
  return {
    area,
    centroid: area > 1e-12 ? vNorm([cx, cy, cz]) : normal,
  };
}

interface RawGoldbergMesh {
  centers: Vec3[];
  polygons: Vec3[][];
  localNeighbours: number[][];
}

const _rawGoldbergCache = new Map<string, RawGoldbergMesh>();

/**
 * Classic Goldberg polyhedron GP(a, b): dual of a geodesic icosahedron.
 * Dual vertices are spherical circumcenters of the Delaunay triangles.
 * No Lloyd relaxation and no area equalisation (those warped the hexes).
 */
function buildRawGoldberg(a: number, b: number): RawGoldbergMesh {
  const key = `${a},${b}`;
  const cached = _rawGoldbergCache.get(key);
  if (cached) return cached;

  const phi = (1 + Math.sqrt(5)) / 2;
  const icoVerts: Vec3[] = (
    [
      [-1, phi, 0],
      [1, phi, 0],
      [-1, -phi, 0],
      [1, -phi, 0],
      [0, -1, phi],
      [0, 1, phi],
      [0, -1, -phi],
      [0, 1, -phi],
      [phi, 0, -1],
      [phi, 0, 1],
      [-phi, 0, -1],
      [-phi, 0, 1],
    ] as Vec3[]
  ).map(vNorm);

  const icoFaces: [number, number, number][] = [
    [0, 11, 5],
    [0, 5, 1],
    [0, 1, 7],
    [0, 7, 10],
    [0, 10, 11],
    [1, 5, 9],
    [5, 11, 4],
    [11, 10, 2],
    [10, 7, 6],
    [7, 1, 8],
    [3, 9, 4],
    [3, 4, 2],
    [3, 2, 6],
    [3, 6, 8],
    [3, 8, 9],
    [4, 9, 5],
    [2, 4, 11],
    [6, 2, 10],
    [8, 6, 7],
    [9, 8, 1],
  ];

  const T = a * a + a * b + b * b;
  const localPts: [number, number, number][] = [];
  const bound = a + b + 1;
  for (let u = -bound; u <= bound; u++) {
    for (let v = -bound; v <= bound; v++) {
      const s = (u * (a + b) + v * b) / T;
      const t = (-u * b + v * a) / T;
      const r = 1 - s - t;
      if (r >= -1e-9 && s >= -1e-9 && t >= -1e-9) {
        localPts.push([Math.max(0, r), Math.max(0, s), Math.max(0, t)]);
      }
    }
  }

  const pts: Vec3[] = [];
  const ptKeyMap = new Map<string, number>();
  for (const [i0, i1, i2] of icoFaces) {
    const A = icoVerts[i0];
    const B = icoVerts[i1];
    const C = icoVerts[i2];
    for (const [r, s, t] of localPts) {
      const p = vNorm([
        r * A[0] + s * B[0] + t * C[0],
        r * A[1] + s * B[1] + t * C[1],
        r * A[2] + s * B[2] + t * C[2],
      ]);
      const pKey = `${Math.round(p[0] * 1e4)},${Math.round(p[1] * 1e4)},${Math.round(p[2] * 1e4)}`;
      if (!ptKeyMap.has(pKey)) {
        ptKeyMap.set(pKey, pts.length);
        pts.push(p);
      }
    }
  }

  // Exact incremental 3D convex hull on the unit sphere (= spherical Delaunay triangulation)
  const p0 = 0;
  let p1 = 1;
  let bestD = -1;
  for (let i = 1; i < pts.length; i++) {
    const dv = vSub(pts[i], pts[p0]);
    const d = vDot(dv, dv);
    if (d > bestD) {
      bestD = d;
      p1 = i;
    }
  }
  const e01 = vSub(pts[p1], pts[p0]);
  let p2 = 2;
  bestD = -1;
  for (let i = 0; i < pts.length; i++) {
    if (i === p0 || i === p1) continue;
    const c = vCross(e01, vSub(pts[i], pts[p0]));
    const d = vDot(c, c);
    if (d > bestD) {
      bestD = d;
      p2 = i;
    }
  }
  const n012 = vCross(e01, vSub(pts[p2], pts[p0]));
  let p3 = 3;
  bestD = -1;
  for (let i = 0; i < pts.length; i++) {
    if (i === p0 || i === p1 || i === p2) continue;
    const d = Math.abs(vDot(n012, vSub(pts[i], pts[p0])));
    if (d > bestD) {
      bestD = d;
      p3 = i;
    }
  }

  const interior: Vec3 = [
    (pts[p0][0] + pts[p1][0] + pts[p2][0] + pts[p3][0]) * 0.25,
    (pts[p0][1] + pts[p1][1] + pts[p2][1] + pts[p3][1]) * 0.25,
    (pts[p0][2] + pts[p1][2] + pts[p2][2] + pts[p3][2]) * 0.25,
  ];

  interface HullTri {
    v: [number, number, number];
    n: Vec3;
    d: number;
  }

  const makeTri = (i: number, j: number, k: number, checkInterior = false): HullTri => {
    let aIdx = i;
    let bIdx = j;
    let cIdx = k;
    let n = vCross(vSub(pts[bIdx], pts[aIdx]), vSub(pts[cIdx], pts[aIdx]));
    if (checkInterior && vDot(n, vSub(pts[aIdx], interior)) < 0) {
      const tmp = bIdx;
      bIdx = cIdx;
      cIdx = tmp;
      n = [-n[0], -n[1], -n[2]];
    }
    n = vNorm(n);
    return { v: [aIdx, bIdx, cIdx], n, d: vDot(n, pts[aIdx]) };
  };

  let hull: HullTri[] = [
    makeTri(p0, p1, p2, true),
    makeTri(p0, p1, p3, true),
    makeTri(p0, p2, p3, true),
    makeTri(p1, p2, p3, true),
  ];

  const used = new Set([p0, p1, p2, p3]);
  for (let idx = 0; idx < pts.length; idx++) {
    if (used.has(idx)) continue;
    const p = pts[idx];
    const visible: HullTri[] = [];
    const kept: HullTri[] = [];
    for (const tri of hull) {
      if (vDot(tri.n, p) - tri.d > 1e-9) {
        visible.push(tri);
      } else {
        kept.push(tri);
      }
    }
    if (visible.length === 0) continue;

    const horizon = new Map<string, [number, number]>();
    for (const tri of visible) {
      for (let e = 0; e < 3; e++) {
        const u = tri.v[e];
        const w = tri.v[(e + 1) % 3];
        const revKey = `${w},${u}`;
        if (horizon.has(revKey)) {
          horizon.delete(revKey);
        } else {
          horizon.set(`${u},${w}`, [u, w]);
        }
      }
    }
    horizon.forEach(([u, w]) => {
      kept.push(makeTri(u, w, idx, false));
    });
    hull = kept;
  }

  const incidentTris: number[][] = Array.from({ length: pts.length }, () => []);
  const neighbourSets: Set<number>[] = Array.from({ length: pts.length }, () => new Set<number>());

  hull.forEach((tri, ti) => {
    const [aIdx, bIdx, cIdx] = tri.v;
    incidentTris[aIdx].push(ti);
    incidentTris[bIdx].push(ti);
    incidentTris[cIdx].push(ti);
    neighbourSets[aIdx].add(bIdx);
    neighbourSets[aIdx].add(cIdx);
    neighbourSets[bIdx].add(aIdx);
    neighbourSets[bIdx].add(cIdx);
    neighbourSets[cIdx].add(aIdx);
    neighbourSets[cIdx].add(bIdx);
  });

  // Dual vertices: spherical circumcenters of the geodesic triangles (classic Goldberg).
  const dual: Vec3[] = hull.map((tri) => {
    const [i0, i1, i2] = tri.v;
    let cc = vCross(vSub(pts[i1], pts[i0]), vSub(pts[i2], pts[i0]));
    if (vDot(cc, pts[i0]) < 0) cc = [-cc[0], -cc[1], -cc[2]];
    return vNorm(cc);
  });

  const faceCorners: number[][] = pts.map((n, i) => {
    const ref: Vec3 = Math.abs(n[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const tU = vNorm(vCross(ref, n));
    const tV = vCross(n, tU);
    return incidentTris[i]
      .map((ti) => {
        const rel = vSub(dual[ti], n);
        return { ti, angle: Math.atan2(vDot(rel, tV), vDot(rel, tU)) };
      })
      .sort((x, y) => x.angle - y.angle)
      .map((x) => x.ti);
  });

  const sites: Vec3[] = pts.map((p) => [p[0], p[1], p[2]]);
  const polygons: Vec3[][] = [];
  for (let i = 0; i < sites.length; i++) {
    const poly = faceCorners[i].map((ti) => dual[ti]);
    sites[i] = polyAreaAndCentroid(poly, sites[i]).centroid;
    polygons.push(poly);
  }

  const result: RawGoldbergMesh = {
    centers: sites,
    polygons,
    localNeighbours: neighbourSets.map((s) => Array.from(s)),
  };
  _rawGoldbergCache.set(key, result);
  return result;
}

let _cachedGoldbergLayers: GoldbergCell[][] | null = null;
let _cachedCoords: CellCoords[] | null = null;
let _cachedNeighbours: Map<number, number[]> | null = null;

function buildAllGoldbergLayers(): GoldbergCell[][] {
  if (_cachedGoldbergLayers) return _cachedGoldbergLayers;
  const layers: GoldbergCell[][] = [];

  for (const layer of SHELL_LAYERS) {
    const raw = buildRawGoldberg(layer.gpA, layer.gpB);
    const yaw = layer.index * 0.37;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const rot = (v: Vec3): Vec3 => [
      v[0] * cosY + v[2] * sinY,
      v[1],
      -v[0] * sinY + v[2] * cosY,
    ];

    const cells: GoldbergCell[] = [];
    for (let i = 0; i < raw.centers.length; i++) {
      const n = rot(raw.centers[i]);
      const verts = raw.polygons[i].map(rot);

      const ref: Vec3 = Math.abs(n[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
      const tU = vNorm(vCross(ref, n));
      const tV = vCross(n, tU);
      const projected = verts.map((v) => {
        const d = vSub(v, n);
        return [vDot(d, tU), vDot(d, tV)] as [number, number];
      });
      let maxExtent = 0.0001;
      for (const [pu, pv] of projected) {
        const r = Math.hypot(pu, pv);
        if (r > maxExtent) maxExtent = r;
      }
      const uvs: [number, number][] = projected.map(([pu, pv]) => [
        0.5 + pu / (maxExtent * 2.02),
        0.5 + pv / (maxExtent * 2.02),
      ]);

      cells.push({
        index: layer.startIndex + i,
        layerIndex: layer.index,
        localIndex: i,
        nx: n[0],
        ny: n[1],
        nz: n[2],
        vertices: verts,
        uvs,
        tU,
        tV,
        uvExtent: maxExtent,
        neighbours: raw.localNeighbours[i].map((ni) => layer.startIndex + ni),
      });
    }
    layers.push(cells);
  }

  _cachedGoldbergLayers = layers;
  return layers;
}

export function getGoldbergLayerCells(layerIndex: number): GoldbergCell[] {
  const all = buildAllGoldbergLayers();
  return all[layerIndex] ?? [];
}

export function getAllCellCoords(): CellCoords[] {
  if (_cachedCoords) return _cachedCoords;
  const all = buildAllGoldbergLayers();
  const flat: CellCoords[] = [];
  for (const layerCells of all) {
    for (const c of layerCells) {
      flat.push({
        index: c.index,
        layerIndex: c.layerIndex,
        localIndex: c.localIndex,
        nx: c.nx,
        ny: c.ny,
        nz: c.nz,
      });
    }
  }
  _cachedCoords = flat;
  return flat;
}

export function getGoldbergCell(cellIndex: number): GoldbergCell | null {
  if (cellIndex < 0 || cellIndex >= TOTAL_SHELL_CELLS) return null;
  const l = getLayerForCell(cellIndex);
  const cells = getGoldbergLayerCells(l.index);
  return cells[cellIndex - l.startIndex] ?? null;
}

export function getNearestCellsInLayer(cellIndex: number, count: number): number[] {
  if (cellIndex < 0 || cellIndex >= TOTAL_SHELL_CELLS) return [];
  if (!_cachedNeighbours) {
    _cachedNeighbours = new Map();
  }
  let sorted = _cachedNeighbours.get(cellIndex);
  if (!sorted) {
    const all = getAllCellCoords();
    const origin = all[cellIndex];
    const layer = SHELL_LAYERS[origin.layerIndex];
    const candidates: { idx: number; distSq: number }[] = [];
    for (let i = 0; i < layer.cellCount; i++) {
      const c = all[layer.startIndex + i];
      const dx = c.nx - origin.nx;
      const dy = c.ny - origin.ny;
      const dz = c.nz - origin.nz;
      candidates.push({ idx: c.index, distSq: dx * dx + dy * dy + dz * dz });
    }
    candidates.sort((a, b) => a.distSq - b.distSq);
    sorted = candidates.slice(0, 32).map((c) => c.idx);
    _cachedNeighbours.set(cellIndex, sorted);
  }
  return sorted.slice(0, Math.min(count, sorted.length));
}

const ADJECTIVES = [
  "Quiet", "Calm", "Amber", "Silver", "Swift", "Gentle", "Bright", "Nordic",
  "Frost", "Cedar", "Velvet", "Solar", "Steady", "Mossy", "Clear", "Pale",
  "Lunar", "Warm", "Kind", "Misty", "Cobalt", "Slate", "Crisp", "Golden",
];

const NOUNS = [
  "Otter", "Finch", "Badger", "Heron", "Fox", "Wren", "Seal", "Robin",
  "Owl", "Hare", "Swift", "Lynx", "Puffin", "Crane", "Marten", "Stag",
  "Lark", "Vole", "Kestrel", "Bramble", "Pebble", "Fjord", "Comet", "Quartz",
];

export function generateFriendlyNickname(): string {
  const adj = ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)];
  const noun = NOUNS[Math.floor(Math.random() * NOUNS.length)];
  return `${adj} ${noun}`.slice(0, 16);
}

const BLOCKED_WORDS = [
  "fuck", "shit", "cunt", "bitch", "bastard", "twat", "wanker", "prick",
  "dick", "cock", "pussy", "slut", "whore", "nigger", "nigga", "faggot",
  "retard", "nazi", "hitler", "kike", "spic", "chink", "rape", "porn",
  "asshole", "arsehole", "bollocks", "motherfucker",
];

export function sanitiseNickname(raw: string): { ok: boolean; value: string; reason?: string } {
  const cleaned = raw
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 16);

  if (cleaned.length < 2) {
    return { ok: false, value: cleaned, reason: "Use at least 2 characters." };
  }

  if (!/^[\p{L}\p{N} _.-]+$/u.test(cleaned)) {
    return { ok: false, value: cleaned, reason: "Use letters, numbers, spaces or hyphens only." };
  }

  const normalized = cleaned.toLowerCase().replace(/[^a-z0-9]/g, "");
  for (const bad of BLOCKED_WORDS) {
    if (normalized.includes(bad)) {
      return { ok: false, value: cleaned, reason: "Choose another name." };
    }
  }

  return { ok: true, value: cleaned };
}

export function createInitialCellHp(layerMaxHp: number[]): Uint8Array {
  const arr = new Uint8Array(TOTAL_SHELL_CELLS);
  for (const layer of SHELL_LAYERS) {
    const hp = Math.min(255, Math.max(1, layerMaxHp[layer.index] ?? layer.baseHp));
    arr.fill(hp, layer.startIndex, layer.startIndex + layer.cellCount);
  }
  return arr;
}

export function createEmptyGraffiti(): Uint8Array {
  return new Uint8Array(TOTAL_SHELL_CELLS);
}

export function uint8ToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function base64ToUint8(b64: string, expectedLength = TOTAL_SHELL_CELLS): Uint8Array {
  if (typeof Buffer !== "undefined") {
    const buf = Buffer.from(b64, "base64");
    if (buf.length === expectedLength) return new Uint8Array(buf);
    const out = new Uint8Array(expectedLength);
    out.set(buf.subarray(0, expectedLength));
    return out;
  }
  const binary = atob(b64);
  const out = new Uint8Array(expectedLength);
  const len = Math.min(binary.length, expectedLength);
  for (let i = 0; i < len; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function countRemainingInLayer(cellHp: Uint8Array, layerIndex: number): number {
  if (layerIndex < 0 || layerIndex >= SHELL_LAYERS.length) return 0;
  const layer = SHELL_LAYERS[layerIndex];
  let alive = 0;
  for (let i = layer.startIndex; i < layer.startIndex + layer.cellCount; i++) {
    if (cellHp[i] > 0) alive++;
  }
  return alive;
}

export function computeCurrentLayer(cellHp: Uint8Array, coreHp: number): number {
  for (const layer of SHELL_LAYERS) {
    for (let i = layer.startIndex; i < layer.startIndex + layer.cellCount; i++) {
      if (cellHp[i] > 0) return layer.index;
    }
  }
  return coreHp > 0 ? 5 : 6;
}

export function generateClaimCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return code;
}

export type DemoSize = "small" | "medium" | "full";

export const DEMO_SIZE_PRESETS: Record<
  DemoSize,
  { label: string; layers: number; tilesPerLayer: number | null; coreMaxHp: number }
> = {
  small: { label: "Small", layers: 3, tilesPerLayer: 42, coreMaxHp: 18 },
  medium: { label: "Medium", layers: 5, tilesPerLayer: 120, coreMaxHp: 36 },
  full: { label: "Full", layers: 5, tilesPerLayer: null, coreMaxHp: 60 },
};

export const HUMAN_BOT_TAP_RATE = 1;
export const PLAYER_POLL_MS = 400;
export const SCREEN_POLL_MS = 300;
export const HOST_POLL_MS = 400;

export const PLAYER_COLOURS = [
  "#D71921",
  "#f8fafc",
  "#93c5fd",
  "#fbbf24",
  "#86efac",
  "#e879f9",
  "#67e8f9",
  "#fdba74",
] as const;

export interface RecentTapEvent {
  cellIndex: number;
  deviceId: string;
  nickname: string;
  colour: string;
  ts: number;
  isSim: boolean;
}

export function parseDemoSize(raw: unknown): DemoSize {
  if (raw === "small" || raw === "medium" || raw === "full") return raw;
  return "full";
}

export function parseSimSpeed(raw: unknown): 1 | 2 | 4 {
  const n = Number(raw);
  if (n >= 4) return 4;
  if (n >= 2) return 2;
  return 1;
}

export function playerColourFromId(id: string): string {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return PLAYER_COLOURS[(h >>> 0) % PLAYER_COLOURS.length];
}

export function pickDemoLayerTiles(layerIndex: number, count: number): number[] {
  const layer = SHELL_LAYERS[layerIndex];
  if (!layer) return [];
  const n = Math.max(1, Math.min(layer.cellCount, Math.round(count)));
  if (n >= layer.cellCount) {
    const all: number[] = [];
    for (let i = 0; i < layer.cellCount; i++) all.push(layer.startIndex + i);
    return all;
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    out.push(layer.startIndex + Math.floor((i * layer.cellCount) / n));
  }
  return out;
}

export function createDemoSizedCellHp(size: DemoSize, layerMaxHp: number[]): Uint8Array {
  const hp = createInitialCellHp(layerMaxHp);
  if (size === "full") return hp;
  const preset = DEMO_SIZE_PRESETS[size];
  const keep = new Set<number>();
  for (let li = 0; li < preset.layers && li < SHELL_LAYERS.length; li++) {
    const count = preset.tilesPerLayer ?? SHELL_LAYERS[li].cellCount;
    for (const idx of pickDemoLayerTiles(li, count)) keep.add(idx);
  }
  for (let i = 0; i < hp.length; i++) {
    if (!keep.has(i)) hp[i] = 0;
  }
  return hp;
}

export function countTilesLeft(cellHp: Uint8Array, coreHp: number, currentLayer: number): number {
  if (currentLayer >= 5) return Math.max(0, coreHp);
  return countRemainingInLayer(cellHp, currentLayer);
}

export function tapRateFromSpeed(speed: 1 | 2 | 4): number {
  return HUMAN_BOT_TAP_RATE * speed;
}

export function simSpeedFromTapRate(rate: number): 1 | 2 | 4 {
  if (rate >= 3.5) return 4;
  if (rate >= 1.5) return 2;
  return 1;
}
