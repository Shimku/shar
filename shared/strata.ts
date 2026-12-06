export type LayerKey = "glass" | "ice" | "stone" | "metal" | "crystal" | "core";

export interface LayerDef {
  index: number;
  key: LayerKey;
  name: string;
  cellCount: number;
  startIndex: number;
  radius: number;
  baseHp: number;
  tileRadius: number;
  accentHex: string;
}

export const SHELL_LAYERS: readonly LayerDef[] = [
  {
    index: 0,
    key: "glass",
    name: "Glass",
    cellCount: 150,
    startIndex: 0,
    radius: 2.32,
    baseHp: 1,
    tileRadius: 0.34,
    accentHex: "#7dd3fc",
  },
  {
    index: 1,
    key: "ice",
    name: "Ice",
    cellCount: 200,
    startIndex: 150,
    radius: 2.0,
    baseHp: 2,
    tileRadius: 0.265,
    accentHex: "#dbeafe",
  },
  {
    index: 2,
    key: "stone",
    name: "Stone",
    cellCount: 250,
    startIndex: 350,
    radius: 1.68,
    baseHp: 3,
    tileRadius: 0.205,
    accentHex: "#a8a29e",
  },
  {
    index: 3,
    key: "metal",
    name: "Metal",
    cellCount: 300,
    startIndex: 600,
    radius: 1.36,
    baseHp: 4,
    tileRadius: 0.156,
    accentHex: "#94a3b8",
  },
  {
    index: 4,
    key: "crystal",
    name: "Crystal",
    cellCount: 300,
    startIndex: 900,
    radius: 1.05,
    baseHp: 5,
    tileRadius: 0.125,
    accentHex: "#a78bfa",
  },
] as const;

export const CORE_LAYER: LayerDef = {
  index: 5,
  key: "core",
  name: "Core",
  cellCount: 1,
  startIndex: 1200,
  radius: 0.56,
  baseHp: 60,
  tileRadius: 0.56,
  accentHex: "#fbbf24",
};

export const ALL_LAYERS: readonly LayerDef[] = [...SHELL_LAYERS, CORE_LAYER];

export const TOTAL_SHELL_CELLS = 1200;
export const CORE_CELL_INDEX = 1200;

export const BASE_TOTAL_HP =
  SHELL_LAYERS.reduce((sum, l) => sum + l.cellCount * l.baseHp, 0) + CORE_LAYER.baseHp; // 4060

export const MAX_TAPS_PER_SECOND = 8;
export const COMBO_WINDOW_MS = 1000;
export const TAPS_PER_COIN = 5;

export const COMBO_MILESTONES: Record<number, number> = {
  10: 5,
  25: 15,
  50: 40,
  100: 100,
};

export const BRUSH_MAX_CELLS = 12;
export const BRUSH_COOLDOWN_MS = 6000;
export const BRUSH_MAX_PER_MINUTE = 8;
export const GRAFFITI_PLAYER_SHARE_CAP = 0.2;
export const STAMP_MAX_CELLS = 24;
export const STAMP_MAX_BYTES = 200 * 1024;
export const STAMP_MAX_DIM = 512;

export const ODD_COOLDOWN_MS = 45_000;
export const KIND_LINK_MAX_PER_HOUR = 5;
export const KIND_HONOUR_WAIT_SECONDS = 30;
export const KIND_HONOUR_MAX_PER_HOUR = 2;

export const SURGE_DURATION_MS = 20_000;
export const CHISEL_CHARGES_PER_BUY = 5;
export const CHISEL_DAMAGE = 5;
export const SHOCKWAVE_RING_COUNT = 8;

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
    name: "Chisel",
    shortDesc: "Your next 5 taps deal 5 damage each.",
    coinCost: 40,
    pricePence: 99,
    charityPercent: 20,
    charityPence: 20,
  },
  {
    id: "shockwave",
    name: "Shockwave",
    shortDesc: "Your next tap strikes a ring of neighbouring tiles.",
    coinCost: 80,
    pricePence: 199,
    charityPercent: 30,
    charityPence: 60,
  },
  {
    id: "surge",
    name: "Crowd Surge",
    shortDesc: "For 20 seconds, every player deals double damage.",
    coinCost: 150,
    pricePence: 299,
    charityPercent: 50,
    charityPence: 150,
  },
] as const;

export const POWERUP_MAP: Record<PowerUpDef["id"], PowerUpDef> = {
  chisel: POWERUPS[0],
  shockwave: POWERUPS[1],
  surge: POWERUPS[2],
};

export function formatGbp(pence: number): string {
  return `${(pence / 100).toFixed(2)} GBP`;
}

export function formatGbpSymbol(pence: number): string {
  return `£${(pence / 100).toFixed(2)}`;
}

// 16 vivid, bold graffiti palette colours (index 1..16). Index 0 = clear / unpainted.
export const GRAFFITI_PALETTE: readonly { index: number; name: string; hex: string; rgb: [number, number, number] }[] = [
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

export function quantiseRgbToPaletteIndex(r: number, g: number, b: number, a = 255): number {
  if (a < 64) return 0;
  let bestIdx = 1;
  let bestDist = Infinity;
  for (const swatch of GRAFFITI_PALETTE) {
    const dr = r - swatch.rgb[0];
    const dg = g - swatch.rgb[1];
    const db = b - swatch.rgb[2];
    // Perceptual weighting
    const dist = dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11;
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = swatch.index;
    }
  }
  return bestIdx;
}

export const KIND_PROMPTS: readonly string[] = [
  "Text your mum something kind",
  "Message a friend you have not spoken to for a while",
  "Thank someone who helped you this week",
  "Send a friend a song you love",
  "Tell a teammate one thing they did well",
  "Ask someone how they are, and mean it",
  "Share this game with someone who would enjoy it",
] as const;

export const SOUND_SLOT_KEYS: readonly string[] = [
  ...SHELL_LAYERS.flatMap((l) => [
    `${l.key}_tap_1`,
    `${l.key}_tap_2`,
    `${l.key}_tap_3`,
    `${l.key}_break_1`,
    `${l.key}_break_2`,
    `${l.key}_break_3`,
    `${l.key}_collapse`,
    `${l.key}_ambient_loop`,
  ]),
  "core_reveal",
  "powerup_buy",
  "surge_start",
  "ui_tick",
  "workshop_success",
  "graffiti_stroke",
] as const;

export type SoundSlotKey = (typeof SOUND_SLOT_KEYS)[number];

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

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

let _cachedCoords: CellCoords[] | null = null;
let _cachedNeighbours: Map<number, number[]> | null = null;

export function getAllCellCoords(): CellCoords[] {
  if (_cachedCoords) return _cachedCoords;
  const coords: CellCoords[] = [];
  for (const layer of SHELL_LAYERS) {
    const n = layer.cellCount;
    // Slight deterministic angular offset per layer so gaps reveal inner tiles nicely
    const thetaOffset = layer.index * 0.73;
    for (let i = 0; i < n; i++) {
      const y = 1 - ((i + 0.5) / n) * 2;
      const radiusAtY = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = GOLDEN_ANGLE * i + thetaOffset;
      const x = Math.cos(theta) * radiusAtY;
      const z = Math.sin(theta) * radiusAtY;
      coords.push({
        index: layer.startIndex + i,
        layerIndex: layer.index,
        localIndex: i,
        nx: x,
        ny: y,
        nz: z,
      });
    }
  }
  _cachedCoords = coords;
  return coords;
}

export function getNearestCellsInLayer(cellIndex: number, count: number): number[] {
  if (cellIndex < 0 || cellIndex >= TOTAL_SHELL_CELLS) return [];
  if (!_cachedNeighbours) {
    _cachedNeighbours = new Map();
  }
  const cacheKey = cellIndex;
  let sorted = _cachedNeighbours.get(cacheKey);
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
    _cachedNeighbours.set(cacheKey, sorted);
  }
  return sorted.slice(0, Math.min(count, sorted.length));
}

export function getStampPatchWithUV(
  centerCellIndex: number,
  maxCells = STAMP_MAX_CELLS
): { cellIndex: number; u: number; v: number }[] {
  const cells = getNearestCellsInLayer(centerCellIndex, maxCells);
  if (cells.length === 0) return [];
  const all = getAllCellCoords();
  const c0 = all[centerCellIndex];

  // Build local orthonormal tangent basis (tU, tV) around c0 normal
  const upX = Math.abs(c0.ny) > 0.9 ? 1 : 0;
  const upY = Math.abs(c0.ny) > 0.9 ? 0 : 1;
  const upZ = 0;

  // tU = normalize(up x n)
  let ux = upY * c0.nz - upZ * c0.ny;
  let uy = upZ * c0.nx - upX * c0.nz;
  let uz = upX * c0.ny - upY * c0.nx;
  const uLen = Math.hypot(ux, uy, uz) || 1;
  ux /= uLen;
  uy /= uLen;
  uz /= uLen;

  // tV = n x tU
  const vx = c0.ny * uz - c0.nz * uy;
  const vy = c0.nz * ux - c0.nx * uz;
  const vz = c0.nx * uy - c0.ny * ux;

  const projected = cells.map((idx) => {
    const p = all[idx];
    const dx = p.nx - c0.nx;
    const dy = p.ny - c0.ny;
    const dz = p.nz - c0.nz;
    const pu = dx * ux + dy * uy + dz * uz;
    const pv = dx * vx + dy * vy + dz * vz;
    return { cellIndex: idx, pu, pv };
  });

  let maxR = 0.0001;
  for (const item of projected) {
    const r = Math.hypot(item.pu, item.pv);
    if (r > maxR) maxR = r;
  }

  return projected.map((item) => ({
    cellIndex: item.cellIndex,
    u: 0.5 + (item.pu / (maxR * 2.15)),
    v: 0.5 - (item.pv / (maxR * 2.15)),
  }));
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

  // Only allow safe readable characters
  if (!/^[\p{L}\p{N} _.-]+$/u.test(cleaned)) {
    return { ok: false, value: cleaned, reason: "Use letters, numbers, spaces or hyphens only." };
  }

  const normalized = cleaned.toLowerCase().replace(/[^a-z0-9]/g, "");
  for (const bad of BLOCKED_WORDS) {
    if (normalized.includes(bad)) {
      return { ok: false, value: cleaned, reason: "Please choose a friendlier nickname." };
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
  return coreHp > 0 ? 5 : 6; // 5 = Core exposed, 6 = Core broken
}

export function generateClaimCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return code;
}
