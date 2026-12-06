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
 * 5 concentric seamless Goldberg polyhedron shells:
 * GP(4,0)=162, GP(4,1)=212, GP(5,0)=252, GP(5,1)=312, GP(5,1)=312 => 1,250 tiles total.
 * Each shell has exact (N - 12) hexagons and 12 pentagons with zero gaps.
 */
export const SHELL_LAYERS: readonly LayerDef[] = [
  {
    index: 0,
    key: "glass",
    name: "Glass",
    gpA: 4,
    gpB: 0,
    cellCount: 162,
    startIndex: 0,
    radius: 2.32,
    baseHp: 1,
    accentHex: "#7dd3fc",
    bgCenter: "rgba(18, 62, 82, 0.72)",
    bgEdge: "#060b11",
    floorGlowHex: "#38bdf8",
  },
  {
    index: 1,
    key: "ice",
    name: "Ice",
    gpA: 4,
    gpB: 1,
    cellCount: 212,
    startIndex: 162,
    radius: 2.02,
    baseHp: 2,
    accentHex: "#dbeafe",
    bgCenter: "rgba(38, 66, 98, 0.72)",
    bgEdge: "#070c14",
    floorGlowHex: "#bae6fd",
  },
  {
    index: 2,
    key: "stone",
    name: "Stone",
    gpA: 5,
    gpB: 0,
    cellCount: 252,
    startIndex: 374,
    radius: 1.72,
    baseHp: 3,
    accentHex: "#d6b892",
    bgCenter: "rgba(68, 56, 44, 0.74)",
    bgEdge: "#0b0907",
    floorGlowHex: "#d6b892",
  },
  {
    index: 3,
    key: "metal",
    name: "Metal",
    gpA: 5,
    gpB: 1,
    cellCount: 312,
    startIndex: 626,
    radius: 1.42,
    baseHp: 4,
    accentHex: "#93c5fd",
    bgCenter: "rgba(28, 46, 74, 0.76)",
    bgEdge: "#060910",
    floorGlowHex: "#60a5fa",
  },
  {
    index: 4,
    key: "crystal",
    name: "Crystal",
    gpA: 5,
    gpB: 1,
    cellCount: 312,
    startIndex: 938,
    radius: 1.12,
    baseHp: 5,
    accentHex: "#c084fc",
    bgCenter: "rgba(54, 24, 92, 0.76)",
    bgEdge: "#080510",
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
  startIndex: 1250,
  radius: 0.62,
  baseHp: 60,
  accentHex: "#fbbf24",
  bgCenter: "rgba(92, 62, 16, 0.78)",
  bgEdge: "#0b0804",
  floorGlowHex: "#fbbf24",
};

export const ALL_LAYERS: readonly LayerDef[] = [...SHELL_LAYERS, CORE_LAYER];

export const TOTAL_SHELL_CELLS = 1250;
export const CORE_CELL_INDEX = 1250;

export const BASE_TOTAL_HP =
  SHELL_LAYERS.reduce((sum, l) => sum + l.cellCount * l.baseHp, 0) + CORE_LAYER.baseHp; // 4210

export const MAX_TAPS_PER_SECOND = 8;
export const COMBO_WINDOW_MS = 1000;
export const TAPS_PER_COIN = 5;

export const COMBO_MILESTONES: Record<number, number> = {
  10: 5,
  25: 15,
  50: 40,
  100: 100,
};

// Paint tank rules: 20 tiles max, refills 1 tile every 3 seconds for free, or 15 coins for full refill
export const PAINT_TANK_MAX = 20;
export const PAINT_TANK_REFILL_INTERVAL_MS = 3000;
export const PAINT_REFILL_COIN_COST = 15;
export const GRAFFITI_PLAYER_SHARE_CAP = 0.25;

// Single-tile image stamp rules
export const STAMP_COIN_COST = 20;
export const STAMP_PRICE_PENCE = 49; // 0.49 GBP
export const STAMP_CHARITY_PERCENT = 30;
export const STAMP_CHARITY_PENCE = 15; // 30% of 49p -> 15p (0.15 GBP)
export const STAMP_MAX_BYTES = 200 * 1024;
export const STAMP_MAX_DIM = 512;

// Sponsor match: every coin purchase adds 1p to the demo charity counter
export const COIN_SPONSOR_MATCH_PENCE = 1;
export const SPONSOR_MATCH_LABEL = "Sponsor match, demo";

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

export function computeRefilledPaintTank(
  savedTank: number,
  savedUpdatedAt: number,
  now: number
): { tank: number; updatedAt: number; nextRefillInMs: number } {
  const clamped = Math.max(0, Math.min(PAINT_TANK_MAX, savedTank));
  if (clamped >= PAINT_TANK_MAX) {
    return { tank: PAINT_TANK_MAX, updatedAt: now, nextRefillInMs: 0 };
  }
  const baseAt = savedUpdatedAt > 0 ? savedUpdatedAt : now;
  const elapsed = Math.max(0, now - baseAt);
  const gained = Math.floor(elapsed / PAINT_TANK_REFILL_INTERVAL_MS);
  if (gained <= 0) {
    return {
      tank: clamped,
      updatedAt: baseAt,
      nextRefillInMs: PAINT_TANK_REFILL_INTERVAL_MS - elapsed,
    };
  }
  const nextTank = Math.min(PAINT_TANK_MAX, clamped + gained);
  if (nextTank >= PAINT_TANK_MAX) {
    return { tank: PAINT_TANK_MAX, updatedAt: now, nextRefillInMs: 0 };
  }
  const newUpdatedAt = baseAt + gained * PAINT_TANK_REFILL_INTERVAL_MS;
  return {
    tank: nextTank,
    updatedAt: newUpdatedAt,
    nextRefillInMs: Math.max(0, PAINT_TANK_REFILL_INTERVAL_MS - (now - newUpdatedAt)),
  };
}

export function formatGbp(pence: number): string {
  return `${(pence / 100).toFixed(2)} GBP`;
}

export function formatGbpSymbol(pence: number): string {
  return `£${(pence / 100).toFixed(2)}`;
}

// 16 vivid, bold graffiti palette colours (index 1..16). Index 0 = clear / unpainted.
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
  "layer_revealed",
  "chisel_activate",
  "shockwave_hit",
  "paint_dab",
  "stamp_placed",
  "kind_link_opened",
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

export interface GoldbergCell extends CellCoords {
  /** Unit-sphere polygon corner vertices ordered CCW around (nx, ny, nz) */
  vertices: [number, number, number][];
  /** Planar UVs in [0, 1] x [0, 1] mapped to fit the hexagon/pentagon cleanly */
  uvs: [number, number][];
  /** Global cell indices of edge-adjacent tiles on the same layer */
  neighbours: number[];
}

type Vec3 = [number, number, number];

function vSub(p: Vec3, q: Vec3): Vec3 {
  return [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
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

interface RawGoldbergMesh {
  centers: Vec3[];
  polygons: Vec3[][];
  localNeighbours: number[][];
}

const _rawGoldbergCache = new Map<string, RawGoldbergMesh>();

/**
 * Deterministic seamless Goldberg polyhedron GP(a, b) constructed via the
 * exact spherical Delaunay triangulation (3D convex hull) of the Eisenstein
 * triangular lattice mapped across the 20 faces of a regular icosahedron.
 * Guarantees exactly 12 pentagons and (10*(a^2+ab+b^2) - 10) hexagons with zero gaps.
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

  // Dual polygons: each vertex i becomes a Goldberg face whose corners are the
  // spherical centroids of incident Delaunay triangles ordered CCW around pts[i].
  const triCenters: Vec3[] = hull.map((tri) => {
    const A = pts[tri.v[0]];
    const B = pts[tri.v[1]];
    const C = pts[tri.v[2]];
    return vNorm([A[0] + B[0] + C[0], A[1] + B[1] + C[1], A[2] + B[2] + C[2]]);
  });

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

  const polygons: Vec3[][] = [];
  for (let i = 0; i < pts.length; i++) {
    const n = pts[i];
    // Local orthonormal tangent basis around n
    const ref: Vec3 = Math.abs(n[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const tU = vNorm(vCross(ref, n));
    const tV = vCross(n, tU);

    const corners = incidentTris[i].map((ti) => {
      const c = triCenters[ti];
      const rel = vSub(c, n);
      const angle = Math.atan2(vDot(rel, tV), vDot(rel, tU));
      return { c, angle };
    });
    corners.sort((x, y) => x.angle - y.angle);
    polygons.push(corners.map((item) => item.c));
  }

  const result: RawGoldbergMesh = {
    centers: pts,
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
    // Slight per-layer Y rotation so inner layers don't align identically with outer seams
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

      // Compute clean planar UV coordinates in [0, 1] x [0, 1] centred on the tile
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
