import * as THREE from "three";
import type { LayerKey } from "@shared/strata";

export interface LayerTextures {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function setPixel(
  data: Uint8ClampedArray,
  i: number,
  r: number,
  g: number,
  b: number,
  a = 255
) {
  const o = i * 4;
  data[o] = r;
  data[o + 1] = g;
  data[o + 2] = b;
  data[o + 3] = a;
}

function canvasTex(size: number, paint: (ctx: CanvasRenderingContext2D, size: number) => void): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  paint(ctx, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function paintGlass(ctx: CanvasRenderingContext2D, size: number) {
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n = hash2(x * 0.07, y * 0.07);
      const n2 = hash2(x * 0.21, y * 0.19);
      const chip = hash2(x * 0.9, y * 0.85) > 0.992 ? 0.18 : 0;
      const r = 40 + n * 18 + chip * 80;
      const g = 140 + n * 40 + n2 * 18;
      const b = 132 + n * 28;
      setPixel(d, y * size + x, r, g, b);
    }
  }
  ctx.putImageData(img, 0, 0);
  ctx.globalCompositeOperation = "lighter";
  for (let i = 0; i < 28; i++) {
    const bx = hash2(i, 2.2) * size;
    const by = hash2(i, 8.1) * size;
    const br = 2 + hash2(i, 3.3) * 6;
    const grd = ctx.createRadialGradient(bx, by, 0, bx, by, br);
    grd.addColorStop(0, "rgba(210,255,245,0.45)");
    grd.addColorStop(1, "rgba(210,255,245,0)");
    ctx.fillStyle = grd;
    ctx.beginPath();
    ctx.arc(bx, by, br, 0, Math.PI * 2);
    ctx.fill();
  }
}

function paintIce(ctx: CanvasRenderingContext2D, size: number) {
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const frost = hash2(x * 0.11, y * 0.13);
      const rime = hash2(x * 0.4, y * 0.37);
      const r = 196 + frost * 40;
      const g = 220 + frost * 25;
      const b = 240 - rime * 20;
      setPixel(d, y * size + x, r, g, b);
    }
  }
  ctx.putImageData(img, 0, 0);
  ctx.strokeStyle = "rgba(90,140,190,0.45)";
  ctx.lineWidth = 1;
  for (let i = 0; i < 14; i++) {
    ctx.beginPath();
    let px = hash2(i, 1) * size;
    let py = hash2(i, 2) * size;
    ctx.moveTo(px, py);
    for (let k = 0; k < 5; k++) {
      px += (hash2(i, k + 3) - 0.5) * size * 0.35;
      py += (hash2(i, k + 9) - 0.5) * size * 0.35;
      ctx.lineTo(px, py);
    }
    ctx.stroke();
  }
}

function paintStone(ctx: CanvasRenderingContext2D, size: number) {
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    const band = Math.sin(y * 0.035) * 8;
    for (let x = 0; x < size; x++) {
      const g1 = hash2(x * 0.08, y * 0.08);
      const g2 = hash2(x * 0.31, y * 0.29);
      const pore = hash2(x * 1.1, y * 1.05) > 0.94 ? -30 : 0;
      const r = 168 + g1 * 38 + band + pore;
      const g = 96 + g1 * 28 + g2 * 10 + band * 0.4 + pore;
      const b = 58 + g2 * 16 + pore;
      setPixel(d, y * size + x, r, g, b);
    }
  }
  ctx.putImageData(img, 0, 0);
}

function paintMetal(ctx: CanvasRenderingContext2D, size: number) {
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const brush = Math.sin(x * 0.55 + y * 0.04) * 12;
      const scratch = hash2(x * 0.02, Math.floor(y * 0.4)) > 0.97 ? 40 : 0;
      const r = 176 + brush + scratch;
      const g = 92 + brush * 0.5 + scratch * 0.4;
      const b = 48 + brush * 0.2;
      setPixel(d, y * size + x, r, g, b);
    }
  }
  ctx.putImageData(img, 0, 0);
  ctx.fillStyle = "rgba(40,22,12,0.85)";
  ctx.strokeStyle = "rgba(230,190,140,0.55)";
  ctx.lineWidth = 2;
  const rivets = [
    [0.18, 0.18],
    [0.82, 0.18],
    [0.18, 0.82],
    [0.82, 0.82],
    [0.5, 0.12],
    [0.5, 0.88],
  ];
  for (const [u, v] of rivets) {
    const cx = u * size;
    const cy = v * size;
    ctx.beginPath();
    ctx.arc(cx, cy, size * 0.035, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx - 1, cy - 1, size * 0.018, 0, Math.PI * 2);
    ctx.stroke();
  }
}

function paintCrystal(ctx: CanvasRenderingContext2D, size: number) {
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const facet = Math.abs(Math.sin(x * 0.12) * Math.cos(y * 0.1));
      const n = hash2(x * 0.15, y * 0.15);
      const r = 72 + facet * 90 + n * 20;
      const g = 28 + facet * 30;
      const b = 128 + facet * 90 + n * 25;
      setPixel(d, y * size + x, r, g, b);
    }
  }
  ctx.putImageData(img, 0, 0);
  ctx.globalCompositeOperation = "lighter";
  const grd = ctx.createRadialGradient(size * 0.5, size * 0.5, 4, size * 0.5, size * 0.5, size * 0.48);
  grd.addColorStop(0, "rgba(210,160,255,0.55)");
  grd.addColorStop(1, "rgba(80,20,140,0)");
  ctx.fillStyle = grd;
  ctx.fillRect(0, 0, size, size);
}

function paintCore(ctx: CanvasRenderingContext2D, size: number) {
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const flow = Math.sin(x * 0.08 + Math.sin(y * 0.06) * 3);
      const n = hash2(x * 0.2, y * 0.2);
      const r = 230 + flow * 20;
      const g = 150 + flow * 40 + n * 20;
      const b = 40 + n * 20;
      setPixel(d, y * size + x, r, g, b);
    }
  }
  ctx.putImageData(img, 0, 0);
}

function paintNormal(ctx: CanvasRenderingContext2D, size: number, strength: number, scale: number) {
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const hL = hash2((x - 1) * scale, y * scale);
      const hR = hash2((x + 1) * scale, y * scale);
      const hD = hash2(x * scale, (y - 1) * scale);
      const hU = hash2(x * scale, (y + 1) * scale);
      const nx = (hL - hR) * strength;
      const ny = (hD - hU) * strength;
      const nz = 1;
      const len = Math.hypot(nx, ny, nz) || 1;
      setPixel(d, y * size + x, (nx / len) * 127 + 128, (ny / len) * 127 + 128, (nz / len) * 127 + 128);
    }
  }
  ctx.putImageData(img, 0, 0);
}

function paintRough(ctx: CanvasRenderingContext2D, size: number, base: number, variation: number, extra?: (x: number, y: number) => number) {
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let v = base + hash2(x * 0.17, y * 0.17) * variation;
      if (extra) v += extra(x, y);
      v = Math.max(0, Math.min(1, v));
      const c = Math.round(v * 255);
      setPixel(d, y * size + x, c, c, c);
    }
  }
  ctx.putImageData(img, 0, 0);
}

const ALBEDO: Record<LayerKey, (ctx: CanvasRenderingContext2D, size: number) => void> = {
  glass: paintGlass,
  ice: paintIce,
  stone: paintStone,
  metal: paintMetal,
  crystal: paintCrystal,
  core: paintCore,
};

export function createLayerTextures(key: LayerKey, lite: boolean): LayerTextures {
  const size = lite ? 128 : 256;
  const map = canvasTex(size, ALBEDO[key]);
  map.colorSpace = THREE.SRGBColorSpace;

  const nStr =
    key === "stone" ? 2.4 : key === "metal" ? 1.4 : key === "ice" ? 1.1 : key === "crystal" ? 1.8 : 0.7;
  const nSc =
    key === "stone" ? 0.22 : key === "metal" ? 0.55 : key === "ice" ? 0.18 : 0.14;
  const normalMap = canvasTex(size, (ctx, s) => paintNormal(ctx, s, nStr, nSc));

  const roughnessMap = canvasTex(size, (ctx, s) => {
    if (key === "glass") paintRough(ctx, s, 0.08, 0.12);
    else if (key === "ice") paintRough(ctx, s, 0.38, 0.22);
    else if (key === "stone") paintRough(ctx, s, 0.72, 0.18);
    else if (key === "metal") paintRough(ctx, s, 0.28, 0.2, (x) => Math.abs(Math.sin(x * 0.4)) * 0.12);
    else if (key === "crystal") paintRough(ctx, s, 0.12, 0.1);
    else paintRough(ctx, s, 0.22, 0.15);
  });

  return { map, normalMap, roughnessMap };
}

export function createStudioEnvMap(): THREE.CubeTexture {
  const size = 96;
  const faces: HTMLCanvasElement[] = [];
  const palettes = [
    ["#1a2430", "#8ec9c0", "#f2e6c8"],
    ["#121820", "#6aa8c2", "#e8d4a8"],
    ["#0c1018", "#3d6a88", "#c9b48a"],
    ["#10141c", "#2a4a62", "#8a6a48"],
    ["#d8e8f2", "#6a9aaa", "#1a2830"],
    ["#1a120c", "#3a2418", "#0a0806"],
  ];
  for (let f = 0; f < 6; f++) {
    const c = document.createElement("canvas");
    c.width = size;
    c.height = size;
    const ctx = c.getContext("2d")!;
    const [a, b, d] = palettes[f];
    const g = ctx.createLinearGradient(0, 0, 0, size);
    g.addColorStop(0, a);
    g.addColorStop(0.45, b);
    g.addColorStop(1, d);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    ctx.globalCompositeOperation = "lighter";
    ctx.fillStyle = "rgba(255,255,240,0.35)";
    ctx.beginPath();
    ctx.arc(size * (0.3 + (f % 3) * 0.15), size * 0.28, size * 0.12, 0, Math.PI * 2);
    ctx.fill();
    faces.push(c);
  }
  const tex = new THREE.CubeTexture(faces);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export const ATMOS_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const ATMOS_FRAG = /* glsl */ `
  uniform vec3 uCenter;
  uniform vec3 uEdge;
  uniform vec3 uAccent;
  uniform float uTime;
  varying vec3 vDir;

  float hash(vec3 p) {
    return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453);
  }

  void main() {
    vec3 d = normalize(vDir);
    float h = d.y * 0.5 + 0.5;
    float haze = smoothstep(0.15, 0.85, 1.0 - abs(d.y));
    vec3 col = mix(uEdge, uCenter, h);
    col = mix(col, uAccent, haze * 0.35);
    float shafts = pow(max(0.0, dot(d, normalize(vec3(0.35, 0.55, 0.4)))), 8.0);
    col += uAccent * shafts * 0.28;
    float n = hash(d * 4.0 + uTime * 0.02);
    col += uAccent * n * 0.04;
    gl_FragColor = vec4(col, 1.0);
  }
`;

export function detectLiteMode(reducedMotion: boolean): boolean {
  if (reducedMotion) return true;
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  const mobile = /Mobi|Android|iPhone|iPad/i.test(ua);
  const cores = navigator.hardwareConcurrency || 4;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  if (mobile && cores <= 4) return true;
  if (typeof mem === "number" && mem > 0 && mem <= 2) return true;
  return false;
}

export function layerHeadline(name: string): string {
  return name.toUpperCase();
}

export const SHARD_COLORS: Record<number, number[]> = {
  0: [0x5ee0c8, 0xcffae8, 0x2dd4bf],
  1: [0xe0f2fe, 0xbae6fd, 0xffffff],
  2: [0xc4854a, 0xe8c9a0, 0x8a5a32],
  3: [0xb87333, 0xe8b48a, 0x7a3e1c],
  4: [0xc084fc, 0x7c3aed, 0xf5d0fe],
  5: [0xfbbf24, 0xf59e0b, 0xfff7d6],
};

export function disposeLayerTextures(t: LayerTextures) {
  t.map.dispose();
  t.normalMap.dispose();
  t.roughnessMap.dispose();
}
