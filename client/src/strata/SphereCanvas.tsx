import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import * as THREE from "three";
import {
  ALL_LAYERS,
  CORE_CELL_INDEX,
  CORE_LAYER,
  DRAW_INK_PER_TILE_WIDTH,
  DRAW_TEX_SIZE,
  GRAFFITI_PALETTE,
  SHELL_LAYERS,
  TOTAL_SHELL_CELLS,
  getAllCellCoords,
  getGoldbergCell,
  getGoldbergLayerCells,
  getLayerForCell,
  interpolatePointerSamples,
  projectUnitPointToCellUv,
  shouldDrawInsteadOfRotate,
  type BatchDrawStrokeInput,
  type BatchEraseOpInput,
  type DrawBrushSize,
  type DrawStrokeItem,
} from "@shared/strata";
import { soundEngine } from "@/strata/soundEngine";
import {
  ATMOS_FRAG,
  ATMOS_VERT,
  SHARD_COLORS,
  createLayerTextures,
  createStudioEnvMap,
  detectLiteMode,
  disposeLayerTextures,
  layerHeadline,
  type LayerTextures,
} from "@/strata/sphereLook";

export interface ActiveStampInfo {
  id: number;
  cellIndex: number;
  layerIndex: number;
  nickname: string;
  imageUrl: string;
}

export interface SphereCanvasHandle {
  syncState: (
    cellHp: Uint8Array,
    layerMaxHp: number[],
    currentLayer: number,
    coreHp: number,
    coreMaxHp: number,
    emitRemoteParticles?: boolean,
    activeStamps?: ActiveStampInfo[],
    ignoreRemotePulseCells?: Set<number>
  ) => void;
  syncDrawStrokes: (
    strokesByCell: Map<number, DrawStrokeItem[]>,
    dirtyCells?: Set<number> | "all"
  ) => void;
  triggerTapImpact: (cellIndex: number, layerIndex: number) => void;
  triggerBreakEffect: (cellIndex: number, layerIndex: number) => void;
  triggerShockwave: (cellIndex: number) => void;
  triggerLayerCollapse: (layerIndex: number) => void;
  triggerCoreReveal: () => void;
  resetCamera: () => void;
  getFrontVisibleCell: (layerIndex: number) => number | null;
  pickPlayCellAt: (clientX: number, clientY: number) => number | null;
  nudgeRotation: (dxPx: number, dyPx: number) => void;
  setHandRotateActive: (active: boolean) => void;
}

export interface SphereCanvasProps {
  interactionMode?: "play" | "draw" | "stamp";
  rotateLock?: boolean;
  armedTool?: "chisel" | "shockwave" | null;
  drawColorIdx?: number; // 0 = eraser, 1..16 = palette
  drawBrushSize?: DrawBrushSize;
  myDeviceId?: string;
  getRemainingInk?: () => number;
  onInkConsume?: (amount: number) => void;
  onDrawActiveChange?: (active: boolean) => void;
  onStrokeComplete?: (stroke: BatchDrawStrokeInput) => void;
  onEraseStroke?: (op: BatchEraseOpInput) => void;
  onCellTap?: (cellIndex: number) => void;
  onStampTilePick?: (cellIndex: number) => void;
  interactive?: boolean;
  reducedMotion?: boolean;
  surgeActive?: boolean;
  finalStretch?: boolean;
  screenMode?: boolean;
  className?: string;
}

const TEX_WIDTH = 512;

const PALETTE_HEX_BY_IDX: string[] = [
  "#000000",
  ...GRAFFITI_PALETTE.map((p) => p.hex),
];

const TILE_VERT = /* glsl */ `
  uniform sampler2D uTileStateTex;
  uniform float uTexWidth;
  uniform float uTime;

  attribute float aLocalIndex;
  attribute vec3 aTileNormal;
  attribute vec2 aLocalUv;
  attribute float aFaceKind;

  varying vec3 vNormalWorld;
  varying vec3 vViewDir;
  varying vec2 vLocalUv;
  varying vec2 vMapUv;
  varying float vFaceKind;
  varying float vDamage;
  varying float vLocalImpact;
  varying float vRemotePulse;
  varying vec3 vWorldPos;

  void main() {
    vec4 state = texture2D(uTileStateTex, vec2((aLocalIndex + 0.5) / uTexWidth, 0.5));
    float alive = state.r;

    if (alive < 0.5) {
      vNormalWorld = vec3(0.0, 1.0, 0.0);
      vViewDir = vec3(0.0, 0.0, 1.0);
      vLocalUv = vec2(0.0);
      vMapUv = vec2(0.0);
      vFaceKind = 0.0;
      vDamage = 0.0;
      vLocalImpact = 0.0;
      vRemotePulse = 0.0;
      vWorldPos = vec3(0.0);
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }

    vDamage = state.g;
    float pulseByte = floor(state.b * 255.0 + 0.5);
    float localImp = pulseByte >= 128.0 ? (pulseByte - 128.0) / 127.0 : 0.0;
    float remotePls = pulseByte < 128.0 ? pulseByte / 127.0 : 0.0;
    float shiver = state.a;

    vLocalImpact = localImp;
    vRemotePulse = remotePls;
    vLocalUv = aLocalUv;
    vMapUv = aLocalUv * 0.5 + 0.5;
    vFaceKind = aFaceKind;

    vec3 pos = position - aTileNormal * (localImp * 0.012);
    if (shiver > 0.01) {
      vec3 ref = abs(aTileNormal.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
      vec3 t1 = normalize(cross(ref, aTileNormal));
      pos += t1 * sin(uTime * 52.0 + aLocalIndex * 3.1) * shiver * 0.01;
    }

    vec4 worldPos = modelMatrix * vec4(pos, 1.0);
    vWorldPos = worldPos.xyz;
    vNormalWorld = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - worldPos.xyz);

    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const TILE_FRAG = /* glsl */ `
  uniform int uLayerType;
  uniform float uTime;
  uniform float uSurge;
  uniform float uLite;
  uniform sampler2D uAlbedo;
  uniform sampler2D uNormalMap;
  uniform sampler2D uRoughMap;
  uniform samplerCube uEnvMap;
  uniform vec3 uPulseColor;

  varying vec3 vNormalWorld;
  varying vec3 vViewDir;
  varying vec2 vLocalUv;
  varying vec2 vMapUv;
  varying float vFaceKind;
  varying float vDamage;
  varying float vLocalImpact;
  varying float vRemotePulse;
  varying vec3 vWorldPos;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float crackPattern(vec2 p, float dmg) {
    if (dmg <= 0.01) return 0.0;
    vec2 q = p * 2.5;
    float a = atan(q.y, q.x);
    float r = length(q);
    float branch1 = abs(sin(a * 3.0 + sin(r * 2.6) * 0.7));
    float branch2 = abs(sin(a * 5.0 - r * 1.8));
    float ring = abs(fract(r * 0.65) - 0.5);
    float line = min(branch1, mix(branch2, ring, 0.32));
    float width = mix(0.032, 0.16, dmg);
    float mask = smoothstep(width, width * 0.14, line);
    float reach = smoothstep(mix(0.45, 2.5, dmg), 0.1, r);
    return clamp(mask * reach * (0.5 + dmg * 0.85), 0.0, 1.0);
  }

  vec3 perturbNormal(vec3 N, vec3 V, vec2 uv) {
    vec3 mapN = texture2D(uNormalMap, uv).xyz * 2.0 - 1.0;
    mapN.xy *= 0.55;
    vec3 q0 = dFdx(vWorldPos);
    vec3 q1 = dFdy(vWorldPos);
    vec2 st0 = dFdx(uv);
    vec2 st1 = dFdy(uv);
    vec3 T = normalize(q0 * st1.t - q1 * st0.t);
    vec3 B = -normalize(cross(N, T));
    mat3 TBN = mat3(T, B, N);
    return normalize(TBN * mapN);
  }

  void main() {
    vec3 N = normalize(vNormalWorld);
    vec3 V = normalize(vViewDir);
    vec2 uv = clamp(vMapUv, 0.001, 0.999);
    if (uLite < 0.5) {
      N = perturbNormal(N, V, uv);
    }

    vec3 albedo = texture2D(uAlbedo, uv).rgb;
    float rough = texture2D(uRoughMap, uv).r;
    float metal = uLayerType == 3 ? 0.92 : (uLayerType == 5 ? 0.85 : 0.0);
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.4);
    vec3 R = reflect(-V, N);
    vec3 env = textureCube(uEnvMap, R).rgb;
    vec3 F0 = mix(vec3(0.04), albedo, metal);
    vec3 specCol = mix(F0, env, 1.0 - rough);

    vec3 L1 = normalize(vec3(0.48, 0.86, 0.42));
    vec3 L2 = normalize(vec3(-0.72, 0.18, -0.52));
    float ndl1 = max(dot(N, L1), 0.0);
    float ndl2 = max(dot(N, L2), 0.0);
    vec3 H1 = normalize(L1 + V);
    float spec = pow(max(dot(N, H1), 0.0), mix(12.0, 96.0, 1.0 - rough));

    vec3 diffuse = albedo * (0.22 + ndl1 * 0.72 + ndl2 * 0.22);
    vec3 lit = diffuse * (1.0 - metal) + specCol * (0.22 + spec * mix(0.35, 1.4, 1.0 - rough));
    lit += env * fresnel * mix(0.18, 0.7, 1.0 - rough);

    vec3 crackCol = vec3(0.08);
    vec3 emissive = vec3(0.0);
    float alpha = 1.0;

    if (uLayerType == 0) {
      crackCol = vec3(0.85, 0.98, 0.96);
      emissive = vec3(0.08, 0.28, 0.26) * fresnel;
      alpha = mix(0.38, 0.82, fresnel);
      if (uLite > 0.5) alpha = mix(0.62, 0.9, fresnel);
    } else if (uLayerType == 1) {
      crackCol = vec3(0.35, 0.55, 0.78);
      emissive = vec3(0.16, 0.32, 0.48) * fresnel * 0.45;
      alpha = mix(0.55, 0.92, fresnel);
      if (uLite > 0.5) alpha = mix(0.72, 0.94, fresnel);
    } else if (uLayerType == 2) {
      crackCol = vec3(0.18, 0.1, 0.06);
    } else if (uLayerType == 3) {
      crackCol = vec3(0.12, 0.07, 0.04);
      emissive = vec3(0.18, 0.08, 0.03) * fresnel * 0.25;
    } else {
      float pulse = 0.86 + 0.14 * sin(uTime * 2.1);
      emissive = vec3(0.42, 0.16, 0.72) * (0.2 + fresnel * 0.7) * pulse;
      crackCol = vec3(0.94, 0.82, 1.0);
      alpha = mix(0.78, 0.96, fresnel);
    }

    float shadeMult = 1.0;
    if (vFaceKind > 0.75) {
      shadeMult = 0.38;
      spec *= 0.15;
      emissive *= 0.22;
      alpha = max(alpha, 0.92);
    } else if (vFaceKind > 0.25) {
      shadeMult = 0.82;
    }

    lit = lit * shadeMult + emissive;

    if (vFaceKind < 0.25) {
      float crack = crackPattern(vLocalUv, vDamage);
      if (crack > 0.01) lit = mix(lit, crackCol, crack * 0.88);
    }

    if (vLocalImpact > 0.01) lit += vec3(0.28, 0.34, 0.38) * vLocalImpact;
    if (vRemotePulse > 0.01) lit += uPulseColor * vRemotePulse * (0.4 + fresnel * 0.45);
    if (uSurge > 0.01) lit += vec3(0.95, 0.32, 0.28) * fresnel * 0.32 * uSurge;

    gl_FragColor = vec4(lit, alpha);
  }
`;

const STAMP_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const STAMP_FRAG = /* glsl */ `
  uniform sampler2D uMap;
  uniform float uDamage;

  varying vec2 vUv;

  float crackPattern(vec2 p, float dmg) {
    if (dmg <= 0.01) return 0.0;
    vec2 q = p * 2.5;
    float a = atan(q.y, q.x);
    float r = length(q);
    float branch1 = abs(sin(a * 3.0 + sin(r * 2.6) * 0.7));
    float branch2 = abs(sin(a * 5.0 - r * 1.8));
    float line = min(branch1, branch2);
    float width = mix(0.032, 0.16, dmg);
    float mask = smoothstep(width, width * 0.14, line);
    float reach = smoothstep(mix(0.45, 2.5, dmg), 0.1, r);
    return clamp(mask * reach * (0.5 + dmg * 0.85), 0.0, 1.0);
  }

  void main() {
    vec4 tex = texture2D(uMap, vUv);
    vec3 col = tex.rgb;
    float crack = crackPattern((vUv - 0.5) * 2.0, uDamage);
    if (crack > 0.01) {
      col = mix(col, vec3(0.95, 0.97, 1.0), crack * 0.78);
    }
    gl_FragColor = vec4(col, 1.0);
  }
`;

const CORE_VERT = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vViewDir;
  varying vec3 vPos;
  void main() {
    vPos = position;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vNormal = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const CORE_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uReveal;
  uniform float uDamage;
  uniform sampler2D uAlbedo;
  uniform samplerCube uEnvMap;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  varying vec3 vPos;

  void main() {
    vec3 N = normalize(vNormal);
    vec3 V = normalize(vViewDir);
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.0);
    float pulse = 0.88 + 0.12 * sin(uTime * (2.2 + uReveal * 8.0));
    vec3 R = reflect(-V, N);
    vec3 env = textureCube(uEnvMap, R).rgb;
    vec2 uv = vec2(0.5 + 0.5 * atan(vPos.z, vPos.x) / 3.14159, 0.5 - vPos.y * 0.35);
    vec3 tex = texture2D(uAlbedo, uv).rgb;

    vec3 innerGold = tex * vec3(1.08, 0.92, 0.55);
    vec3 deepAmber = vec3(0.94, 0.48, 0.06);
    vec3 col = mix(innerGold, deepAmber, fresnel * 0.55) * pulse;
    col += env * fresnel * 0.55;

    float crackLine = abs(sin(vPos.x * 11.0 + vPos.y * 9.0) * sin(vPos.z * 11.0 - vPos.y * 7.0));
    float crackMask = smoothstep(0.14, 0.02, crackLine) * clamp(uDamage + uReveal * 1.4, 0.0, 1.0);
    col = mix(col, vec3(1.0, 0.99, 0.92) * 1.6, crackMask);
    col += vec3(1.0, 0.92, 0.55) * uReveal * 1.3;

    gl_FragColor = vec4(col, 1.0);
  }
`;

function createSoftRadialTexture(
  innerRgba: string,
  midRgba: string,
  edgeRgba: string
): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, innerRgba);
  grad.addColorStop(0.38, midRgba);
  grad.addColorStop(1, edgeRgba);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

interface ShardParticle {
  active: boolean;
  age: number;
  life: number;
  px: number;
  py: number;
  pz: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  rvx: number;
  rvy: number;
  rvz: number;
  scale: number;
  gravity: number;
  color: THREE.Color;
}

function buildGoldbergLayerGeometry(layerIndex: number): {
  geometry: THREE.BufferGeometry;
  triToLocal: Uint16Array;
} {
  const layer = SHELL_LAYERS[layerIndex];
  const cells = getGoldbergLayerCells(layerIndex);
  const R = layer.radius;
  // Thin shell: ~1.5% of radius. Depth only shows at hole edges.
  const thickness = R * 0.015;
  const seamR = R - Math.min(0.0032, thickness * 0.18);
  const innerR = R - thickness;
  const bevelInset = 0.01;

  const positions: number[] = [];
  const normals: number[] = [];
  const localIndices: number[] = [];
  const tileNormals: number[] = [];
  const localUvs: number[] = [];
  const faceKinds: number[] = [];
  const triToLocalList: number[] = [];

  const aV = new THREE.Vector3();
  const bV = new THREE.Vector3();
  const cV = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const fN = new THREE.Vector3();

  const pushTri = (
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    uv0: [number, number],
    uv1: [number, number],
    uv2: [number, number],
    desiredDir: [number, number, number],
    localIdx: number,
    cellNormal: [number, number, number],
    faceKind: number,
    overrideNormal?: [number, number, number]
  ) => {
    aV.set(p0[0], p0[1], p0[2]);
    bV.set(p1[0], p1[1], p1[2]);
    cV.set(p2[0], p2[1], p2[2]);
    e1.subVectors(bV, aV);
    e2.subVectors(cV, aV);
    fN.crossVectors(e1, e2);

    const dDot = fN.x * desiredDir[0] + fN.y * desiredDir[1] + fN.z * desiredDir[2];
    let q1 = p1;
    let q2 = p2;
    let quv1 = uv1;
    let quv2 = uv2;
    if (dDot < 0) {
      q1 = p2;
      q2 = p1;
      quv1 = uv2;
      quv2 = uv1;
      fN.negate();
    }
    if (overrideNormal) {
      fN.set(overrideNormal[0], overrideNormal[1], overrideNormal[2]).normalize();
    } else if (fN.lengthSq() > 1e-10) {
      fN.normalize();
    } else {
      fN.set(cellNormal[0], cellNormal[1], cellNormal[2]);
    }

    const verts = [p0, q1, q2];
    const uvs = [uv0, quv1, quv2];
    for (let k = 0; k < 3; k++) {
      positions.push(verts[k][0], verts[k][1], verts[k][2]);
      normals.push(fN.x, fN.y, fN.z);
      localIndices.push(localIdx);
      tileNormals.push(cellNormal[0], cellNormal[1], cellNormal[2]);
      localUvs.push(uvs[k][0], uvs[k][1]);
      faceKinds.push(faceKind);
    }
    triToLocalList.push(localIdx);
  };

  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i];
    const n: [number, number, number] = [cell.nx, cell.ny, cell.nz];
    const centerTop: [number, number, number] = [n[0] * R, n[1] * R, n[2] * R];
    const count = cell.vertices.length;

    const topRing: [number, number, number][] = [];
    const seamRing: [number, number, number][] = [];
    const innerRing: [number, number, number][] = [];
    const centeredUvs: [number, number][] = [];

    for (let k = 0; k < count; k++) {
      const v = cell.vertices[k];
      seamRing.push([v[0] * seamR, v[1] * seamR, v[2] * seamR]);
      innerRing.push([v[0] * innerR, v[1] * innerR, v[2] * innerR]);

      const tx = v[0] * (1 - bevelInset) + n[0] * bevelInset;
      const ty = v[1] * (1 - bevelInset) + n[1] * bevelInset;
      const tz = v[2] * (1 - bevelInset) + n[2] * bevelInset;
      const tl = Math.hypot(tx, ty, tz) || 1;
      topRing.push([(tx / tl) * R, (ty / tl) * R, (tz / tl) * R]);

      const uv = cell.uvs[k];
      centeredUvs.push([(uv[0] - 0.5) * 2, (uv[1] - 0.5) * 2]);
    }

    for (let k = 0; k < count; k++) {
      const next = (k + 1) % count;

      // 1. Flat tactile top face
      pushTri(
        centerTop,
        topRing[k],
        topRing[next],
        [0, 0],
        centeredUvs[k],
        centeredUvs[next],
        n,
        i,
        n,
        0.0,
        n
      );

      const midEdgeX = (cell.vertices[k][0] + cell.vertices[next][0]) * 0.5 - n[0];
      const midEdgeY = (cell.vertices[k][1] + cell.vertices[next][1]) * 0.5 - n[1];
      const midEdgeZ = (cell.vertices[k][2] + cell.vertices[next][2]) * 0.5 - n[2];
      const bevelDir: [number, number, number] = [
        midEdgeX * 0.65 + n[0] * 0.75,
        midEdgeY * 0.65 + n[1] * 0.75,
        midEdgeZ * 0.65 + n[2] * 0.75,
      ];
      const wallDir: [number, number, number] = [midEdgeX, midEdgeY, midEdgeZ];

      // 2. Hairline bevel meeting neighbour edge-to-edge (zero gap)
      pushTri(
        topRing[k],
        seamRing[k],
        seamRing[next],
        centeredUvs[k],
        centeredUvs[k],
        centeredUvs[next],
        bevelDir,
        i,
        n,
        0.45
      );
      pushTri(
        topRing[k],
        seamRing[next],
        topRing[next],
        centeredUvs[k],
        centeredUvs[next],
        centeredUvs[next],
        bevelDir,
        i,
        n,
        0.45
      );

      // 3. Recessed opaque sidewall (only seen at edges of broken holes)
      pushTri(
        seamRing[k],
        innerRing[k],
        innerRing[next],
        centeredUvs[k],
        centeredUvs[k],
        centeredUvs[next],
        wallDir,
        i,
        n,
        1.0
      );
      pushTri(
        seamRing[k],
        innerRing[next],
        seamRing[next],
        centeredUvs[k],
        centeredUvs[next],
        centeredUvs[next],
        wallDir,
        i,
        n,
        1.0
      );
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("aLocalIndex", new THREE.Float32BufferAttribute(localIndices, 1));
  geometry.setAttribute("aTileNormal", new THREE.Float32BufferAttribute(tileNormals, 3));
  geometry.setAttribute("aLocalUv", new THREE.Float32BufferAttribute(localUvs, 2));
  geometry.setAttribute("aFaceKind", new THREE.Float32BufferAttribute(faceKinds, 1));
  geometry.computeBoundingSphere();

  return {
    geometry,
    triToLocal: new Uint16Array(triToLocalList),
  };
}

function buildTileCapGeometry(
  cellIndex: number,
  radiusOffset: number
): THREE.BufferGeometry | null {
  const cell = getGoldbergCell(cellIndex);
  if (!cell) return null;
  const layer = SHELL_LAYERS[cell.layerIndex];
  if (!layer) return null;

  const R = layer.radius + radiusOffset;
  const bevelInset = 0.015;
  const n: [number, number, number] = [cell.nx, cell.ny, cell.nz];
  const center: [number, number, number] = [n[0] * R, n[1] * R, n[2] * R];
  const count = cell.vertices.length;

  const ring: [number, number, number][] = [];
  for (let k = 0; k < count; k++) {
    const v = cell.vertices[k];
    const tx = v[0] * (1 - bevelInset) + n[0] * bevelInset;
    const ty = v[1] * (1 - bevelInset) + n[1] * bevelInset;
    const tz = v[2] * (1 - bevelInset) + n[2] * bevelInset;
    const tl = Math.hypot(tx, ty, tz) || 1;
    ring.push([(tx / tl) * R, (ty / tl) * R, (tz / tl) * R]);
  }

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  for (let k = 0; k < count; k++) {
    const next = (k + 1) % count;
    positions.push(
      center[0], center[1], center[2],
      ring[k][0], ring[k][1], ring[k][2],
      ring[next][0], ring[next][1], ring[next][2]
    );
    normals.push(n[0], n[1], n[2], n[0], n[1], n[2], n[0], n[1], n[2]);
    uvs.push(
      0.5, 0.5,
      cell.uvs[k][0], cell.uvs[k][1],
      cell.uvs[next][0], cell.uvs[next][1]
    );
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  return geo;
}

function drawStrokesToTileCanvas(
  ctx: CanvasRenderingContext2D,
  cellIndex: number,
  strokes: DrawStrokeItem[]
) {
  const S = DRAW_TEX_SIZE;
  ctx.clearRect(0, 0, S, S);
  if (strokes.length === 0) return;

  const cell = getGoldbergCell(cellIndex);
  ctx.save();
  if (cell && cell.uvs.length >= 3) {
    ctx.beginPath();
    for (let k = 0; k < cell.uvs.length; k++) {
      const px = cell.uvs[k][0] * S;
      const py = (1 - cell.uvs[k][1]) * S;
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.clip();
  }

  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  for (const s of strokes) {
    const hex = PALETTE_HEX_BY_IDX[s.colorIndex] ?? "#ffffff";
    const pts = s.points;
    if (!pts || pts.length < 2) continue;
    const lw = s.brushSize === 2 ? 13 : 6;
    ctx.strokeStyle = hex;
    ctx.fillStyle = hex;
    ctx.lineWidth = lw;

    if (pts.length === 2) {
      ctx.beginPath();
      ctx.arc(pts[0], pts[1], lw * 0.5, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }

    ctx.beginPath();
    ctx.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) {
      ctx.lineTo(pts[i], pts[i + 1]);
    }
    ctx.stroke();
  }

  ctx.restore();
}

export const SphereCanvas = forwardRef<SphereCanvasHandle, SphereCanvasProps>(
  function SphereCanvas(
    {
      interactionMode = "play",
      rotateLock = false,
      armedTool = null,
      drawColorIdx = 1,
      drawBrushSize = 1,
      myDeviceId = "",
      getRemainingInk,
      onInkConsume,
      onDrawActiveChange,
      onStrokeComplete,
      onEraseStroke,
      onCellTap,
      onStampTilePick,
      interactive = true,
      reducedMotion = false,
      surgeActive = false,
      finalStretch = false,
      screenMode = false,
      className = "",
    },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const [bgLayerIdx, setBgLayerIdx] = useState(0);
    const [headline, setHeadline] = useState<string | null>(ALL_LAYERS[0].name.toUpperCase());
    const headlineTimer = useRef<number | null>(null);

    const propsRef = useRef({
      interactionMode,
      rotateLock,
      armedTool,
      drawColorIdx,
      drawBrushSize,
      myDeviceId,
      getRemainingInk,
      onInkConsume,
      onDrawActiveChange,
      onStrokeComplete,
      onEraseStroke,
      onCellTap,
      onStampTilePick,
      interactive,
      reducedMotion,
      surgeActive,
      finalStretch,
      screenMode,
    });
    propsRef.current = {
      interactionMode,
      rotateLock,
      armedTool,
      drawColorIdx,
      drawBrushSize,
      myDeviceId,
      getRemainingInk,
      onInkConsume,
      onDrawActiveChange,
      onStrokeComplete,
      onEraseStroke,
      onCellTap,
      onStampTilePick,
      interactive,
      reducedMotion,
      surgeActive,
      finalStretch,
      screenMode,
    };

    const apiRef = useRef<SphereCanvasHandle | null>(null);
    useImperativeHandle(ref, () => ({
      syncState: (...args) => apiRef.current?.syncState(...args),
      syncDrawStrokes: (...args) => apiRef.current?.syncDrawStrokes(...args),
      triggerTapImpact: (...args) => apiRef.current?.triggerTapImpact(...args),
      triggerBreakEffect: (...args) => apiRef.current?.triggerBreakEffect(...args),
      triggerShockwave: (...args) => apiRef.current?.triggerShockwave(...args),
      triggerLayerCollapse: (...args) => apiRef.current?.triggerLayerCollapse(...args),
      triggerCoreReveal: () => apiRef.current?.triggerCoreReveal(),
      resetCamera: () => apiRef.current?.resetCamera(),
      getFrontVisibleCell: (layerIndex) => apiRef.current?.getFrontVisibleCell(layerIndex) ?? null,
      pickPlayCellAt: (clientX, clientY) => apiRef.current?.pickPlayCellAt(clientX, clientY) ?? null,
      nudgeRotation: (dxPx, dyPx) => apiRef.current?.nudgeRotation(dxPx, dyPx),
      setHandRotateActive: (active) => apiRef.current?.setHandRotateActive(active),
    }));

    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;

      const FOV_DEG = 40;
      const OUTER_RADIUS = SHELL_LAYERS[0].radius;

      const computeDefaultDistForSize = (w: number, h: number): number => {
        const aspect = Math.max(0.25, w / Math.max(1, h));
        const vHalf = (FOV_DEG * Math.PI) / 360;
        const tanV = Math.tan(vHalf);
        const tanH = tanV * aspect;
        const tanMin = Math.min(tanV, tanH);
        // Sphere fills ~70% of the shorter side of the free viewport area
        const fill = propsRef.current.screenMode ? 0.76 : 0.70;
        const denom = Math.max(0.05, fill * tanMin);
        return OUTER_RADIUS * Math.sqrt(1 + 1 / (denom * denom));
      };

      const initW = Math.max(1, container.clientWidth);
      const initH = Math.max(1, container.clientHeight);
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(FOV_DEG, initW / initH, 0.1, 90);

      let defaultDist = computeDefaultDistForSize(initW, initH);
      let cameraDist = defaultDist;
      let targetCameraDist = defaultDist;
      let resettingCamera = false;
      camera.position.set(0, 0, cameraDist);

      const lite = detectLiteMode(propsRef.current.reducedMotion);
      const renderer = new THREE.WebGLRenderer({
        antialias: !lite,
        alpha: true,
        powerPreference: "high-performance",
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, lite ? 1 : 1.75));
      renderer.setSize(initW, initH);
      renderer.setClearColor(0x000000, 0);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.08;
      container.innerHTML = "";
      container.appendChild(renderer.domElement);

      const envMap = createStudioEnvMap();
      scene.environment = envMap;

      const hemi = new THREE.HemisphereLight(0xc8e8ff, 0x1a120c, 0.55);
      scene.add(hemi);
      const keyLight = new THREE.DirectionalLight(0xfff4e5, 1.35);
      keyLight.position.set(3.4, 5.2, 2.8);
      scene.add(keyLight);
      const fillLight = new THREE.DirectionalLight(0x8ec9ff, 0.35);
      fillLight.position.set(-4.2, 1.2, -2.4);
      scene.add(fillLight);
      const rimLight = new THREE.DirectionalLight(0xffe0c0, 0.45);
      rimLight.position.set(-1.2, -2.4, 4.0);
      scene.add(rimLight);

      const atmosGeo = new THREE.SphereGeometry(28, lite ? 16 : 32, lite ? 12 : 24);
      const atmosMat = new THREE.ShaderMaterial({
        vertexShader: ATMOS_VERT,
        fragmentShader: ATMOS_FRAG,
        side: THREE.BackSide,
        depthWrite: false,
        uniforms: {
          uCenter: { value: new THREE.Color(SHELL_LAYERS[0].floorGlowHex) },
          uEdge: { value: new THREE.Color(SHELL_LAYERS[0].bgEdge) },
          uAccent: { value: new THREE.Color(SHELL_LAYERS[0].accentHex) },
          uTime: { value: 0 },
        },
      });
      const atmosMesh = new THREE.Mesh(atmosGeo, atmosMat);
      scene.add(atmosMesh);
      const targetAtmosCenter = new THREE.Color(SHELL_LAYERS[0].floorGlowHex);
      const targetAtmosEdge = new THREE.Color(SHELL_LAYERS[0].bgEdge);
      const targetAtmosAccent = new THREE.Color(SHELL_LAYERS[0].accentHex);

      const sphereGroup = new THREE.Group();
      scene.add(sphereGroup);

      // Subtle studio reflection glow under sphere
      const floorGlowTex = createSoftRadialTexture(
        "rgba(255, 255, 255, 0.52)",
        "rgba(255, 255, 255, 0.16)",
        "rgba(255, 255, 255, 0.0)"
      );
      const floorGlowMat = new THREE.MeshBasicMaterial({
        map: floorGlowTex,
        color: new THREE.Color(SHELL_LAYERS[0].floorGlowHex),
        transparent: true,
        opacity: 0.3,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const floorGlowGeo = new THREE.PlaneGeometry(5.6, 5.6);
      const floorGlowMesh = new THREE.Mesh(floorGlowGeo, floorGlowMat);
      floorGlowMesh.rotation.x = -Math.PI / 2;
      floorGlowMesh.position.set(0, -2.55, 0);
      scene.add(floorGlowMesh);
      const targetFloorColor = new THREE.Color(SHELL_LAYERS[0].floorGlowHex);

      // Faint drifting dust motes
      const DUST_COUNT = lite ? 48 : 110;
      const dustPositions = new Float32Array(DUST_COUNT * 3);
      const dustSeeds = new Float32Array(DUST_COUNT * 3);
      for (let i = 0; i < DUST_COUNT; i++) {
        const theta = Math.random() * Math.PI * 2;
        const rad = 2.9 + Math.random() * 4.5;
        dustPositions[i * 3] = Math.cos(theta) * rad;
        dustPositions[i * 3 + 1] = (Math.random() - 0.5) * 6.4;
        dustPositions[i * 3 + 2] = Math.sin(theta) * rad - 1.5;
        dustSeeds[i * 3] = Math.random() * Math.PI * 2;
        dustSeeds[i * 3 + 1] = 0.05 + Math.random() * 0.09;
        dustSeeds[i * 3 + 2] = 0.2 + Math.random() * 0.5;
      }
      const dustGeo = new THREE.BufferGeometry();
      const dustPosAttr = new THREE.BufferAttribute(dustPositions, 3);
      dustGeo.setAttribute("position", dustPosAttr);
      const dustTex = createSoftRadialTexture(
        "rgba(255, 255, 255, 0.9)",
        "rgba(255, 255, 255, 0.3)",
        "rgba(255, 255, 255, 0.0)"
      );
      const dustMat = new THREE.PointsMaterial({
        map: dustTex,
        color: new THREE.Color(SHELL_LAYERS[0].accentHex),
        size: 0.085,
        transparent: true,
        opacity: 0.24,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const dustPoints = new THREE.Points(dustGeo, dustMat);
      scene.add(dustPoints);

      const allCoords = getAllCellCoords();
      const dummy = new THREE.Object3D();

      interface LayerVisual {
        mesh: THREE.Mesh;
        material: THREE.ShaderMaterial;
        triToLocal: Uint16Array;
        stateData: Uint8Array;
        stateTex: THREE.DataTexture;
        aliveFlags: Uint8Array;
        damageVals: Float32Array;
        localImpacts: Float32Array;
        remotePulses: Float32Array;
        shivers: Float32Array;
        textures: LayerTextures;
      }

      const layerVisuals: LayerVisual[] = [];
      const shellMeshes: THREE.Mesh[] = [];

      for (const layer of SHELL_LAYERS) {
        const { geometry, triToLocal } = buildGoldbergLayerGeometry(layer.index);
        const stateData = new Uint8Array(TEX_WIDTH * 4);
        for (let i = 0; i < layer.cellCount; i++) {
          stateData[i * 4] = 255;
          stateData[i * 4 + 1] = 0;
          stateData[i * 4 + 2] = 0;
          stateData[i * 4 + 3] = 0;
        }
        const stateTex = new THREE.DataTexture(
          stateData,
          TEX_WIDTH,
          1,
          THREE.RGBAFormat,
          THREE.UnsignedByteType
        );
        stateTex.minFilter = THREE.NearestFilter;
        stateTex.magFilter = THREE.NearestFilter;
        stateTex.generateMipmaps = false;
        stateTex.needsUpdate = true;

        const textures = createLayerTextures(layer.key, lite);
        const translucent = layer.key === "glass" || layer.key === "ice" || layer.key === "crystal";
        const mat = new THREE.ShaderMaterial({
          vertexShader: TILE_VERT,
          fragmentShader: TILE_FRAG,
          transparent: translucent,
          depthWrite: !translucent || layer.key === "crystal",
          side: THREE.FrontSide,
          uniforms: {
            uTileStateTex: { value: stateTex },
            uTexWidth: { value: TEX_WIDTH },
            uLayerType: { value: layer.index },
            uTime: { value: 0 },
            uSurge: { value: 0 },
            uLite: { value: lite ? 1 : 0 },
            uAlbedo: { value: textures.map },
            uNormalMap: { value: textures.normalMap },
            uRoughMap: { value: textures.roughnessMap },
            uEnvMap: { value: envMap },
            uPulseColor: { value: new THREE.Color(layer.accentHex) },
          },
        });

        const mesh = new THREE.Mesh(geometry, mat);
        mesh.userData.layerIndex = layer.index;
        mesh.frustumCulled = false;
        mesh.renderOrder = 10 - layer.index;
        sphereGroup.add(mesh);
        shellMeshes.push(mesh);

        const aliveFlags = new Uint8Array(layer.cellCount);
        aliveFlags.fill(1);

        layerVisuals.push({
          mesh,
          material: mat,
          triToLocal,
          stateData,
          stateTex,
          aliveFlags,
          damageVals: new Float32Array(layer.cellCount),
          localImpacts: new Float32Array(layer.cellCount),
          remotePulses: new Float32Array(layer.cellCount),
          shivers: new Float32Array(layer.cellCount),
          textures,
        });
      }

      // Per-tile 128x128 unlit freehand drawing canvas overlays
      interface DrawOverlayEntry {
        mesh: THREE.Mesh;
        material: THREE.MeshBasicMaterial;
        canvas: HTMLCanvasElement;
        ctx: CanvasRenderingContext2D;
        texture: THREE.CanvasTexture;
      }

      const drawOverlays = new Map<number, DrawOverlayEntry>();
      let cachedStrokesByCell = new Map<number, DrawStrokeItem[]>();

      const disposeDrawOverlay = (cellIndex: number) => {
        const entry = drawOverlays.get(cellIndex);
        if (!entry) return;
        sphereGroup.remove(entry.mesh);
        entry.mesh.geometry.dispose();
        entry.material.dispose();
        entry.texture.dispose();
        drawOverlays.delete(cellIndex);
      };

      const ensureDrawOverlay = (cellIndex: number): DrawOverlayEntry | null => {
        const existing = drawOverlays.get(cellIndex);
        if (existing) return existing;
        const geo = buildTileCapGeometry(cellIndex, 0.0065);
        if (!geo) return null;
        const canvas = document.createElement("canvas");
        canvas.width = DRAW_TEX_SIZE;
        canvas.height = DRAW_TEX_SIZE;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          geo.dispose();
          return null;
        }
        const texture = new THREE.CanvasTexture(canvas);
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.minFilter = THREE.LinearFilter;
        texture.magFilter = THREE.LinearFilter;
        texture.generateMipmaps = false;

        // Unlit + toneMapped: false => swatch colour matches palette 100% identically
        const material = new THREE.MeshBasicMaterial({
          map: texture,
          transparent: true,
          depthWrite: false,
          depthTest: true,
          toneMapped: false,
          polygonOffset: true,
          polygonOffsetFactor: -4,
          polygonOffsetUnits: -4,
        });
        const mesh = new THREE.Mesh(geo, material);
        mesh.userData.drawCellIndex = cellIndex;
        mesh.frustumCulled = false;
        mesh.renderOrder = 30;
        sphereGroup.add(mesh);

        const entry: DrawOverlayEntry = { mesh, material, canvas, ctx, texture };
        drawOverlays.set(cellIndex, entry);
        return entry;
      };

      const redrawTileStrokes = (cellIndex: number, extraLive?: DrawStrokeItem | null) => {
        const cell = getGoldbergCell(cellIndex);
        if (!cell) return;
        const vis = layerVisuals[cell.layerIndex];
        const localIdx = cellIndex - SHELL_LAYERS[cell.layerIndex].startIndex;
        if (!vis || vis.aliveFlags[localIdx] !== 1) {
          disposeDrawOverlay(cellIndex);
          return;
        }
        const list = cachedStrokesByCell.get(cellIndex) ?? [];
        const combined = extraLive ? [...list, extraLive] : list;
        if (combined.length === 0) {
          disposeDrawOverlay(cellIndex);
          return;
        }
        const entry = ensureDrawOverlay(cellIndex);
        if (!entry) return;
        drawStrokesToTileCanvas(entry.ctx, cellIndex, combined);
        entry.texture.needsUpdate = true;
      };

      // Single-tile full-detail hex/pentagon stamp overlays
      const textureLoader = new THREE.TextureLoader();
      const stampEntries = new Map<
        number,
        {
          mesh: THREE.Mesh;
          material: THREE.ShaderMaterial;
          texture: THREE.Texture;
          cellIndex: number;
          layerIndex: number;
        }
      >();

      const coreTex = createLayerTextures("core", lite);
      const coreGeo = new THREE.IcosahedronGeometry(CORE_LAYER.radius, lite ? 2 : 4);
      const coreMat = new THREE.ShaderMaterial({
        vertexShader: CORE_VERT,
        fragmentShader: CORE_FRAG,
        uniforms: {
          uTime: { value: 0 },
          uReveal: { value: 0 },
          uDamage: { value: 0 },
          uAlbedo: { value: coreTex.map },
          uEnvMap: { value: envMap },
        },
      });
      const coreMesh = new THREE.Mesh(coreGeo, coreMat);
      coreMesh.renderOrder = 0;
      sphereGroup.add(coreMesh);

      const glowTex = createSoftRadialTexture(
        "rgba(255, 232, 160, 0.95)",
        "rgba(251, 191, 36, 0.42)",
        "rgba(245, 158, 11, 0.0)"
      );
      const haloMat = new THREE.SpriteMaterial({
        map: glowTex,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
        opacity: 0.72,
      });
      const haloSprite = new THREE.Sprite(haloMat);
      haloSprite.scale.set(2.3, 2.3, 1);
      sphereGroup.add(haloSprite);

      // Armed power-up targeting hint ring on the sphere
      const aimRingGeo = new THREE.RingGeometry(0.14, 0.195, 36);
      const aimRingMat = new THREE.MeshBasicMaterial({
        color: 0xfbbf24,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.92,
        toneMapped: false,
        depthWrite: false,
      });
      const aimRingMesh = new THREE.Mesh(aimRingGeo, aimRingMat);
      aimRingMesh.visible = false;
      aimRingMesh.renderOrder = 5;
      sphereGroup.add(aimRingMesh);
      let hoveredAimCell: number | null = null;

      // Pooled 3D particle shards
      const MAX_PARTICLES = 240;
      const shardGeo = new THREE.TetrahedronGeometry(0.052, 0);
      const shardMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.95,
      });
      const shardMesh = new THREE.InstancedMesh(shardGeo, shardMat, MAX_PARTICLES);
      shardMesh.frustumCulled = false;
      const zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
      for (let i = 0; i < MAX_PARTICLES; i++) {
        shardMesh.setMatrixAt(i, zeroMatrix);
        shardMesh.setColorAt(i, new THREE.Color(1, 1, 1));
      }
      shardMesh.instanceMatrix.needsUpdate = true;
      sphereGroup.add(shardMesh);

      const particles: ShardParticle[] = Array.from({ length: MAX_PARTICLES }, () => ({
        active: false,
        age: 0,
        life: 0.7,
        px: 0,
        py: 0,
        pz: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        rx: 0,
        ry: 0,
        rz: 0,
        rvx: 0,
        rvy: 0,
        rvz: 0,
        scale: 1,
        gravity: 0.8,
        color: new THREE.Color(1, 1, 1),
      }));
      let nextParticleCursor = 0;

      // Shockwave ripple ring
      const rippleGeo = new THREE.RingGeometry(0.15, 0.27, 36);
      const rippleMat = new THREE.MeshBasicMaterial({
        color: 0xfbbf24,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const rippleMesh = new THREE.Mesh(rippleGeo, rippleMat);
      sphereGroup.add(rippleMesh);
      let rippleAge = 99;

      const spawnBurst = (cellIndex: number, layerIndex: number, countOverride?: number) => {
        if (cellIndex < 0 || cellIndex >= TOTAL_SHELL_CELLS) return;
        const c = allCoords[cellIndex];
        const layer = SHELL_LAYERS[layerIndex] ?? SHELL_LAYERS[0];
        const count = countOverride ?? (layerIndex === 0 ? 10 : layerIndex === 3 ? 11 : 8);

        const palette = SHARD_COLORS[layerIndex] ?? SHARD_COLORS[0];

        for (let k = 0; k < count; k++) {
          const p = particles[nextParticleCursor];
          nextParticleCursor = (nextParticleCursor + 1) % MAX_PARTICLES;

          const speed =
            layerIndex === 3
              ? 2.2 + Math.random() * 2.0
              : layerIndex === 2
              ? 0.9 + Math.random() * 1.1
              : 1.2 + Math.random() * 1.6;

          p.active = true;
          p.age = 0;
          p.life = layerIndex === 3 ? 0.42 + Math.random() * 0.24 : 0.6 + Math.random() * 0.4;
          p.px = c.nx * layer.radius + (Math.random() - 0.5) * 0.08;
          p.py = c.ny * layer.radius + (Math.random() - 0.5) * 0.08;
          p.pz = c.nz * layer.radius + (Math.random() - 0.5) * 0.08;
          p.vx = (c.nx + (Math.random() - 0.5) * 1.1) * speed;
          p.vy = (c.ny + (Math.random() - 0.5) * 1.1) * speed;
          p.vz = (c.nz + (Math.random() - 0.5) * 1.1) * speed;
          p.rx = Math.random() * Math.PI;
          p.ry = Math.random() * Math.PI;
          p.rz = Math.random() * Math.PI;
          p.rvx = (Math.random() - 0.5) * 10;
          p.rvy = (Math.random() - 0.5) * 10;
          p.rvz = (Math.random() - 0.5) * 10;
          p.scale = layerIndex === 3 ? 0.45 + Math.random() * 0.45 : 0.65 + Math.random() * 0.75;
          p.gravity = layerIndex === 2 ? 2.3 : layerIndex === 4 ? -0.35 : 0.7;
          p.color.setHex(palette[k % palette.length]);
        }
      };

      const writeTileTexel = (vis: LayerVisual, localIdx: number) => {
        const off = localIdx * 4;
        vis.stateData[off] = vis.aliveFlags[localIdx] ? 255 : 0;
        vis.stateData[off + 1] = Math.max(
          0,
          Math.min(255, Math.round(vis.damageVals[localIdx] * 255))
        );
        const loc = vis.localImpacts[localIdx];
        const rem = vis.remotePulses[localIdx];
        if (loc > 0.004) {
          vis.stateData[off + 2] = 128 + Math.min(127, Math.round(loc * 127));
        } else if (rem > 0.004) {
          vis.stateData[off + 2] = Math.min(127, Math.round(rem * 127));
        } else {
          vis.stateData[off + 2] = 0;
        }
        vis.stateData[off + 3] = Math.max(
          0,
          Math.min(255, Math.round(vis.shivers[localIdx] * 255))
        );
      };

      const prevHp = new Uint8Array(TOTAL_SHELL_CELLS);
      prevHp.fill(255);
      let hasInitialSync = false;
      let activeLayerIdx = 0;
      let screenShake = 0;
      let coreRevealTimer = -1;

      const syncActiveStamps = (cellHp: Uint8Array, activeStamps?: ActiveStampInfo[]) => {
        if (!activeStamps) {
          stampEntries.forEach((entry, id) => {
            if (cellHp[entry.cellIndex] <= 0) {
              sphereGroup.remove(entry.mesh);
              entry.mesh.geometry.dispose();
              entry.material.dispose();
              entry.texture.dispose();
              stampEntries.delete(id);
            } else {
              const vis = layerVisuals[entry.layerIndex];
              const localIdx = entry.cellIndex - SHELL_LAYERS[entry.layerIndex].startIndex;
              if (vis && localIdx >= 0 && localIdx < vis.damageVals.length) {
                entry.material.uniforms.uDamage.value = vis.damageVals[localIdx];
              }
            }
          });
          return;
        }

        const aliveIds = new Set<number>();
        for (const s of activeStamps) {
          if (
            s.cellIndex >= 0 &&
            s.cellIndex < TOTAL_SHELL_CELLS &&
            cellHp[s.cellIndex] > 0
          ) {
            aliveIds.add(s.id);
          }
        }

        stampEntries.forEach((entry, id) => {
          if (!aliveIds.has(id)) {
            sphereGroup.remove(entry.mesh);
            entry.mesh.geometry.dispose();
            entry.material.dispose();
            entry.texture.dispose();
            stampEntries.delete(id);
          }
        });

        for (const s of activeStamps) {
          if (!aliveIds.has(s.id)) continue;
          const existing = stampEntries.get(s.id);
          if (existing) {
            const vis = layerVisuals[existing.layerIndex];
            const localIdx = existing.cellIndex - SHELL_LAYERS[existing.layerIndex].startIndex;
            if (vis && localIdx >= 0 && localIdx < vis.damageVals.length) {
              existing.material.uniforms.uDamage.value = vis.damageVals[localIdx];
            }
            continue;
          }

          const geo = buildTileCapGeometry(s.cellIndex, 0.0055);
          if (!geo) continue;
          const tex = textureLoader.load(s.imageUrl);
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.minFilter = THREE.LinearFilter;
          tex.magFilter = THREE.LinearFilter;
          const mat = new THREE.ShaderMaterial({
            vertexShader: STAMP_VERT,
            fragmentShader: STAMP_FRAG,
            transparent: false,
            depthWrite: true,
            polygonOffset: true,
            polygonOffsetFactor: -1,
            uniforms: {
              uMap: { value: tex },
              uDamage: { value: 0 },
            },
          });
          const mesh = new THREE.Mesh(geo, mat);
          mesh.frustumCulled = false;
          mesh.renderOrder = 3;
          sphereGroup.add(mesh);
          stampEntries.set(s.id, {
            mesh,
            material: mat,
            texture: tex,
            cellIndex: s.cellIndex,
            layerIndex: s.layerIndex,
          });
        }
      };

      const raycaster = new THREE.Raycaster();
      const pointerNdc = new THREE.Vector2();
      const invSphereMat = new THREE.Matrix4();
      const tmpLocalPt = new THREE.Vector3();

      interface ExposedHit {
        cellIndex: number;
        layerIndex: number;
        u: number;
        v: number;
        ux: number;
        uy: number;
        uz: number;
      }

      const faceKindFromHit = (hit: THREE.Intersection): number => {
        const geom = (hit.object as THREE.Mesh).geometry as THREE.BufferGeometry;
        const attr = geom.getAttribute("aFaceKind");
        if (!attr || hit.faceIndex == null) return 0;
        return Number(attr.getX(hit.faceIndex * 3)) || 0;
      };

      /** Raycast ALL shell layers (0..4) and return the closest intact exposed tile + UV. */
      const pickExposedTileAtClientPoint = (
        clientX: number,
        clientY: number
      ): ExposedHit | null => {
        const rect = renderer.domElement.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return null;
        pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
        pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointerNdc, camera);
        sphereGroup.updateMatrixWorld();

        const overlayMeshes: THREE.Object3D[] = [];
        drawOverlays.forEach((entry) => overlayMeshes.push(entry.mesh));
        const targets =
          overlayMeshes.length > 0 ? overlayMeshes.concat(shellMeshes) : shellMeshes;
        const hits = raycaster.intersectObjects(targets, false);

        let fallback: ExposedHit | null = null;
        for (const hit of hits) {
          if (hit.object.userData.drawCellIndex != null) {
            const cellIndex = hit.object.userData.drawCellIndex as number;
            const cell = getGoldbergCell(cellIndex);
            if (!cell) continue;
            const vis = layerVisuals[cell.layerIndex];
            const localIdx = cellIndex - SHELL_LAYERS[cell.layerIndex].startIndex;
            if (!vis || vis.aliveFlags[localIdx] !== 1) continue;
            invSphereMat.copy(sphereGroup.matrixWorld).invert();
            tmpLocalPt.copy(hit.point).applyMatrix4(invSphereMat).normalize();
            const u = hit.uv ? hit.uv.x : 0.5;
            const v = hit.uv ? hit.uv.y : 0.5;
            return {
              cellIndex,
              layerIndex: cell.layerIndex,
              u,
              v,
              ux: tmpLocalPt.x,
              uy: tmpLocalPt.y,
              uz: tmpLocalPt.z,
            };
          }

          if (hit.faceIndex == null) continue;
          const layerIndex = hit.object.userData.layerIndex as number;
          const vis = layerVisuals[layerIndex];
          if (!vis) continue;
          const localIdx = vis.triToLocal[hit.faceIndex];
          if (localIdx === undefined || vis.aliveFlags[localIdx] !== 1) continue;

          const cellIndex = SHELL_LAYERS[layerIndex].startIndex + localIdx;
          const cell = getGoldbergCell(cellIndex);
          if (!cell) continue;

          invSphereMat.copy(sphereGroup.matrixWorld).invert();
          tmpLocalPt.copy(hit.point).applyMatrix4(invSphereMat).normalize();
          const [u, v] = projectUnitPointToCellUv(cell, tmpLocalPt.x, tmpLocalPt.y, tmpLocalPt.z);
          const result: ExposedHit = {
            cellIndex,
            layerIndex,
            u,
            v,
            ux: tmpLocalPt.x,
            uy: tmpLocalPt.y,
            uz: tmpLocalPt.z,
          };
          // Skip dead outer tiles (already filtered) and prefer the tactile cap so
          // bevels/sidewalls do not pin a stroke to the tile edge.
          if (faceKindFromHit(hit) < 0.25) return result;
          if (!fallback) fallback = result;
        }
        return fallback;
      };

      /** Raycast active layer (for Play mode taps & armed power-ups). */
      const pickPlayCellAtClientPoint = (clientX: number, clientY: number): number | null => {
        const rect = renderer.domElement.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return null;
        pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
        pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointerNdc, camera);

        if (activeLayerIdx >= 0 && activeLayerIdx < SHELL_LAYERS.length) {
          const vis = layerVisuals[activeLayerIdx];
          const hits = raycaster.intersectObject(vis.mesh, false);
          for (const hit of hits) {
            if (hit.faceIndex == null) continue;
            const localIdx = vis.triToLocal[hit.faceIndex];
            if (localIdx !== undefined && vis.aliveFlags[localIdx] === 1) {
              return SHELL_LAYERS[activeLayerIdx].startIndex + localIdx;
            }
          }
          return null;
        }
        if (activeLayerIdx === 5) {
          const hits = raycaster.intersectObject(coreMesh, false);
          if (hits.length > 0) return CORE_CELL_INDEX;
        }
        return null;
      };

      const isPointOnSphereSilhouette = (clientX: number, clientY: number): boolean => {
        const rect = renderer.domElement.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return false;
        pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
        pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointerNdc, camera);
        const radius =
          activeLayerIdx < SHELL_LAYERS.length
            ? SHELL_LAYERS[activeLayerIdx].radius + 0.14
            : CORE_LAYER.radius + 0.2;
        const bound = new THREE.Sphere(new THREE.Vector3(0, 0, 0), radius);
        return raycaster.ray.intersectsSphere(bound);
      };

      apiRef.current = {
        syncState(
          cellHp,
          layerMaxHp,
          currentLayer,
          coreHp,
          coreMaxHp,
          emitRemoteParticles = false,
          activeStamps,
          ignoreRemotePulseCells
        ) {
          activeLayerIdx = currentLayer;
          const clampedLayer = Math.max(0, Math.min(ALL_LAYERS.length - 1, currentLayer));
          setBgLayerIdx((prev) => (prev === clampedLayer ? prev : clampedLayer));
          const themeLayer = ALL_LAYERS[clampedLayer] ?? CORE_LAYER;
          targetFloorColor.set(themeLayer.floorGlowHex);
          targetAtmosCenter.set(themeLayer.floorGlowHex);
          targetAtmosEdge.set(themeLayer.bgEdge);
          targetAtmosAccent.set(themeLayer.accentHex);

          coreMat.uniforms.uDamage.value =
            coreMaxHp > 0 ? Math.max(0, Math.min(1, 1 - coreHp / coreMaxHp)) : 0;

          let particleBudget = 6;

          for (const layer of SHELL_LAYERS) {
            const vis = layerVisuals[layer.index];
            const maxHp = Math.max(1, layerMaxHp[layer.index] ?? layer.baseHp);
            let texDirty = false;
            const layerCells = getGoldbergLayerCells(layer.index);

            for (let i = 0; i < layer.cellCount; i++) {
              const gIdx = layer.startIndex + i;
              const hp = cellHp[gIdx];
              const wasAlive = vis.aliveFlags[i] === 1;
              const isAlive = hp > 0;
              const prev = prevHp[gIdx];

              if (
                emitRemoteParticles &&
                hasInitialSync &&
                hp < prev &&
                !ignoreRemotePulseCells?.has(gIdx)
              ) {
                if (isAlive) {
                  vis.remotePulses[i] = 1.0;
                  texDirty = true;
                } else {
                  const cell = layerCells[i];
                  if (cell) {
                    for (const nbGlobal of cell.neighbours) {
                      const nbLocal = nbGlobal - layer.startIndex;
                      if (
                        nbLocal >= 0 &&
                        nbLocal < layer.cellCount &&
                        cellHp[nbGlobal] > 0
                      ) {
                        vis.remotePulses[nbLocal] = Math.max(vis.remotePulses[nbLocal], 0.78);
                      }
                    }
                    texDirty = true;
                  }
                  if (particleBudget > 0) {
                    spawnBurst(gIdx, layer.index, 6);
                    particleBudget--;
                  }
                }
              }

              if (wasAlive !== isAlive) {
                vis.aliveFlags[i] = isAlive ? 1 : 0;
                texDirty = true;
                if (!isAlive) {
                  // Drawing disappears cleanly when its tile breaks
                  disposeDrawOverlay(gIdx);
                }
              }
              prevHp[gIdx] = hp;

              const nextDmg = isAlive ? Math.max(0, Math.min(1, 1 - hp / maxHp)) : 1;
              if (Math.abs(vis.damageVals[i] - nextDmg) > 0.004) {
                vis.damageVals[i] = nextDmg;
                texDirty = true;
              }
            }

            if (texDirty) {
              for (let i = 0; i < layer.cellCount; i++) {
                writeTileTexel(vis, i);
              }
              vis.stateTex.needsUpdate = true;
            }
          }

          hasInitialSync = true;
          syncActiveStamps(cellHp, activeStamps);
        },

        syncDrawStrokes(strokesByCell, dirtyCells = "all") {
          cachedStrokesByCell = strokesByCell;
          if (dirtyCells === "all") {
            // Remove overlays for tiles with no strokes
            Array.from(drawOverlays.keys()).forEach((cellIdx) => {
              const list = cachedStrokesByCell.get(cellIdx);
              if (!list || list.length === 0) {
                disposeDrawOverlay(cellIdx);
              }
            });
            cachedStrokesByCell.forEach((_list, cellIdx) => {
              redrawTileStrokes(cellIdx, null);
            });
            return;
          }
          dirtyCells.forEach((cellIdx) => {
            redrawTileStrokes(cellIdx, null);
          });
        },

        triggerTapImpact(cellIndex, layerIndex) {
          if (cellIndex === CORE_CELL_INDEX) {
            if (!propsRef.current.reducedMotion) screenShake = Math.max(screenShake, 0.035);
            return;
          }
          const layer = SHELL_LAYERS[layerIndex];
          if (!layer) return;
          const local = cellIndex - layer.startIndex;
          if (local < 0 || local >= layer.cellCount) return;
          const vis = layerVisuals[layerIndex];
          vis.localImpacts[local] = 1.0;
          writeTileTexel(vis, local);
          vis.stateTex.needsUpdate = true;
          spawnBurst(cellIndex, layerIndex, 3);
        },

        triggerBreakEffect(cellIndex, layerIndex) {
          spawnBurst(cellIndex, layerIndex);
        },

        triggerShockwave(cellIndex) {
          if (cellIndex < 0 || cellIndex >= TOTAL_SHELL_CELLS) return;
          const c = allCoords[cellIndex];
          const layer = getLayerForCell(cellIndex);
          const n = new THREE.Vector3(c.nx, c.ny, c.nz);
          rippleMesh.position.copy(n).multiplyScalar(layer.radius + 0.08);
          rippleMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
          rippleAge = 0;
        },

        triggerLayerCollapse(layerIndex) {
          const layer = SHELL_LAYERS[layerIndex];
          if (!layer) return;
          if (!propsRef.current.reducedMotion) {
            screenShake = 0.22;
          }
          const step = Math.max(1, Math.floor(layer.cellCount / 28));
          for (let i = 0; i < layer.cellCount; i += step) {
            spawnBurst(layer.startIndex + i, layerIndex, 3);
          }
        },

        triggerCoreReveal() {
          coreRevealTimer = 0;
          if (!propsRef.current.reducedMotion) {
            screenShake = 0.28;
          }
        },

        resetCamera() {
          resettingCamera = true;
          targetCameraDist = defaultDist;
          velRotX = 0;
          velRotY = 0;
        },

        getFrontVisibleCell(layerIndex: number) {
          if (layerIndex === 5) return CORE_CELL_INDEX;
          const layer = SHELL_LAYERS[layerIndex];
          if (!layer) return null;
          const vis = layerVisuals[layerIndex];
          if (!vis) return null;

          const invQuat = sphereGroup.quaternion.clone().invert();
          const viewLocal = new THREE.Vector3(0, 0, 1).applyQuaternion(invQuat).normalize();

          let bestGlobal: number | null = null;
          let bestDot = -2;
          for (let i = 0; i < layer.cellCount; i++) {
            if (vis.aliveFlags[i] !== 1) continue;
            const c = allCoords[layer.startIndex + i];
            const d = c.nx * viewLocal.x + c.ny * viewLocal.y + c.nz * viewLocal.z;
            if (d > bestDot) {
              bestDot = d;
              bestGlobal = c.index;
            }
          }
          return bestDot > 0.08 ? bestGlobal : null;
        },

        pickPlayCellAt(clientX: number, clientY: number) {
          return pickPlayCellAtClientPoint(clientX, clientY);
        },

        nudgeRotation(dxPx: number, dyPx: number) {
          resettingCamera = false;
          const zoomFactor = Math.max(0.42, Math.min(1.1, cameraDist / defaultDist));
          sphereGroup.rotation.y += dxPx * 0.0072 * zoomFactor;
          sphereGroup.rotation.x = Math.max(
            -1.48,
            Math.min(1.48, sphereGroup.rotation.x + dyPx * 0.0072 * zoomFactor)
          );
          velRotY = dxPx * 0.0056 * zoomFactor;
          velRotX = dyPx * 0.0056 * zoomFactor;
        },

        setHandRotateActive(active: boolean) {
          handRotateActive = active;
          if (active) resettingCamera = false;
        },
      };

      // =========================================================================
      // INTERACTION: Play, Draw (freehand cross-tile + own-stroke erase), Stamp
      // =========================================================================
      const activePointers = new Map<number, { x: number; y: number }>();
      let dragStartX = 0;
      let dragStartY = 0;
      let lastX = 0;
      let lastY = 0;
      let downTime = 0;
      let movedDist = 0;
      let isRotating = false;
      let isDrawing = false;
      let isSweeping = false;
      let lastSweepCell = -1;
      let prevPinchDist = 0;
      let prevPinchCenterX = 0;
      let prevPinchCenterY = 0;
      let velRotX = 0;
      let velRotY = 0;
      let handRotateActive = false;
      let lastEmptyTapTime = 0;
      let lastEmptyTapX = 0;
      let lastEmptyTapY = 0;

      // Active freehand brush segment state
      let activeStroke: {
        cellIndex: number;
        colorIndex: number;
        brushSize: DrawBrushSize;
        points: number[];
        lastPx: number;
        lastPy: number;
        lastUx: number;
        lastUy: number;
        lastUz: number;
      } | null = null;
      let lastDrawClientX = 0;
      let lastDrawClientY = 0;
      let lastEraseTs = 0;
      let tempStrokeIdCounter = -1000;

      const uvToTexel = (u: number, v: number): [number, number] => [
        Math.max(0, Math.min(DRAW_TEX_SIZE - 1, Math.round(u * (DRAW_TEX_SIZE - 1)))),
        Math.max(0, Math.min(DRAW_TEX_SIZE - 1, Math.round((1 - v) * (DRAW_TEX_SIZE - 1)))),
      ];

      const getMinZoomDist = () => {
        const r =
          activeLayerIdx < SHELL_LAYERS.length
            ? SHELL_LAYERS[activeLayerIdx].radius
            : CORE_LAYER.radius;
        return Math.max(1.55, r + 0.34);
      };

      const getMaxZoomDist = () => defaultDist * 1.42;

      const flushActiveStroke = () => {
        if (!activeStroke) return;
        const finished = activeStroke;
        activeStroke = null;
        if (finished.points.length >= 2) {
          const newItem: DrawStrokeItem = {
            id: tempStrokeIdCounter--,
            cellIndex: finished.cellIndex,
            deviceId: propsRef.current.myDeviceId,
            colorIndex: finished.colorIndex,
            brushSize: finished.brushSize,
            points: finished.points,
          };
          const arr = cachedStrokesByCell.get(finished.cellIndex);
          if (arr) arr.push(newItem);
          else cachedStrokesByCell.set(finished.cellIndex, [newItem]);
          redrawTileStrokes(finished.cellIndex, null);

          propsRef.current.onStrokeComplete?.({
            cellIndex: finished.cellIndex,
            colorIndex: finished.colorIndex,
            brushSize: finished.brushSize,
            points: finished.points,
          });
        }
      };

      const stopDrawingSession = () => {
        if (!isDrawing) return;
        flushActiveStroke();
        isDrawing = false;
        propsRef.current.onDrawActiveChange?.(false);
      };

      const applyDrawSample = (hit: ExposedHit) => {
        const { drawColorIdx: colorIdx, drawBrushSize: bSize, getRemainingInk: getInk } =
          propsRef.current;
        const [px, py] = uvToTexel(hit.u, hit.v);

        // Eraser mode: erases ONLY own strokes locally & emits erase op
        if (colorIdx === 0) {
          const nowMs = performance.now();
          if (nowMs - lastEraseTs < 24) return;
          lastEraseTs = nowMs;
          const radius = bSize === 2 ? 20 : 12;
          propsRef.current.onEraseStroke?.({
            cellIndex: hit.cellIndex,
            x: px,
            y: py,
            radius,
          });
          return;
        }

        const remInk = getInk ? getInk() : 100;
        if (remInk <= 0.1) {
          flushActiveStroke();
          propsRef.current.onDrawActiveChange?.(false);
          return;
        }

        if (!activeStroke) {
          const nextStroke = {
            cellIndex: hit.cellIndex,
            colorIndex: colorIdx,
            brushSize: bSize,
            points: [px, py],
            lastPx: px,
            lastPy: py,
            lastUx: hit.ux,
            lastUy: hit.uy,
            lastUz: hit.uz,
          };
          activeStroke = nextStroke;
          propsRef.current.onInkConsume?.(0.8);
          redrawTileStrokes(hit.cellIndex, {
            id: -1,
            cellIndex: hit.cellIndex,
            deviceId: propsRef.current.myDeviceId,
            colorIndex: colorIdx,
            brushSize: bSize,
            points: nextStroke.points,
          });
          return;
        }

        // Seamless cross-tile transition!
        if (activeStroke.cellIndex !== hit.cellIndex) {
          const prevCell = getGoldbergCell(activeStroke.cellIndex);
          if (prevCell) {
            const [exitU, exitV] = projectUnitPointToCellUv(prevCell, hit.ux, hit.uy, hit.uz);
            const [ex, ey] = uvToTexel(exitU, exitV);
            const segPx = Math.hypot(ex - activeStroke.lastPx, ey - activeStroke.lastPy);
            if (segPx >= 2 && segPx < DRAW_TEX_SIZE * 1.1) {
              activeStroke.points.push(ex, ey);
              propsRef.current.onInkConsume?.((segPx / DRAW_TEX_SIZE) * DRAW_INK_PER_TILE_WIDTH);
            }
          }
          const prevUx = activeStroke.lastUx;
          const prevUy = activeStroke.lastUy;
          const prevUz = activeStroke.lastUz;
          flushActiveStroke();

          if ((getInk ? getInk() : 100) <= 0.1) {
            propsRef.current.onDrawActiveChange?.(false);
            return;
          }

          const nextCell = getGoldbergCell(hit.cellIndex);
          const nextPts: number[] = [];
          if (nextCell) {
            const [enterU, enterV] = projectUnitPointToCellUv(nextCell, prevUx, prevUy, prevUz);
            const [nx, ny] = uvToTexel(enterU, enterV);
            if (Math.hypot(px - nx, py - ny) < DRAW_TEX_SIZE * 1.1) {
              nextPts.push(nx, ny);
            }
          }
          nextPts.push(px, py);

          const nextStroke = {
            cellIndex: hit.cellIndex,
            colorIndex: colorIdx,
            brushSize: bSize,
            points: nextPts,
            lastPx: px,
            lastPy: py,
            lastUx: hit.ux,
            lastUy: hit.uy,
            lastUz: hit.uz,
          };
          activeStroke = nextStroke;
          redrawTileStrokes(hit.cellIndex, {
            id: -1,
            cellIndex: hit.cellIndex,
            deviceId: propsRef.current.myDeviceId,
            colorIndex: colorIdx,
            brushSize: bSize,
            points: nextStroke.points,
          });
          return;
        }

        // Same tile: append point if moved enough
        const segPx = Math.hypot(px - activeStroke.lastPx, py - activeStroke.lastPy);
        if (segPx < 2.2) return;

        activeStroke.points.push(px, py);
        activeStroke.lastPx = px;
        activeStroke.lastPy = py;
        activeStroke.lastUx = hit.ux;
        activeStroke.lastUy = hit.uy;
        activeStroke.lastUz = hit.uz;

        propsRef.current.onInkConsume?.((segPx / DRAW_TEX_SIZE) * DRAW_INK_PER_TILE_WIDTH);

        redrawTileStrokes(hit.cellIndex, {
          id: -1,
          cellIndex: hit.cellIndex,
          deviceId: propsRef.current.myDeviceId,
          colorIndex: colorIdx,
          brushSize: bSize,
          points: activeStroke.points,
        });

        // Cap individual stroke chunk length cleanly so batch payloads stay compact
        if (activeStroke.points.length >= 160) {
          const carryPx = px;
          const carryPy = py;
          flushActiveStroke();
          activeStroke = {
            cellIndex: hit.cellIndex,
            colorIndex: colorIdx,
            brushSize: bSize,
            points: [carryPx, carryPy],
            lastPx: carryPx,
            lastPy: carryPy,
            lastUx: hit.ux,
            lastUy: hit.uy,
            lastUz: hit.uz,
          };
        }
      };

      const handleContextMenu = (e: MouseEvent) => {
        e.preventDefault();
      };

      const handlePointerDown = (e: PointerEvent) => {
        if (!propsRef.current.interactive) return;
        e.preventDefault();
        try {
          renderer.domElement.setPointerCapture(e.pointerId);
        } catch {
          // Some mobile browsers reject capture; touch-action + preventDefault still hold the drag.
        }
        activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        resettingCamera = false;

        if (activePointers.size === 2) {
          stopDrawingSession();
          isRotating = false;
          const pts = Array.from(activePointers.values());
          prevPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
          prevPinchCenterX = (pts[0].x + pts[1].x) * 0.5;
          prevPinchCenterY = (pts[0].y + pts[1].y) * 0.5;
          return;
        }

        if (activePointers.size !== 1) return;

        dragStartX = e.clientX;
        dragStartY = e.clientY;
        lastX = e.clientX;
        lastY = e.clientY;
        downTime = performance.now();
        movedDist = 0;

        const isRightOrShiftRotate = e.button === 2 || e.shiftKey;
        const mode = propsRef.current.interactionMode;
        const rotLocked = propsRef.current.rotateLock;

        if (mode === "play" && propsRef.current.armedTool === "chisel" && !isRightOrShiftRotate) {
          isSweeping = true;
          isRotating = false;
          isDrawing = false;
          velRotX = 0;
          velRotY = 0;
          const hitCell = pickPlayCellAtClientPoint(e.clientX, e.clientY);
          lastSweepCell = hitCell ?? -1;
          if (hitCell !== null) propsRef.current.onCellTap?.(hitCell);
          return;
        }

        // Draw mode: 1-finger / left-drag always draws. Do not fall through to rotate
        // if the first sample misses a tile (phone gaps / fat finger).
        if (
          shouldDrawInsteadOfRotate({
            interactionMode: mode,
            rotateLock: rotLocked,
            isRightOrShiftRotate,
          })
        ) {
          isDrawing = true;
          isRotating = false;
          lastDrawClientX = e.clientX;
          lastDrawClientY = e.clientY;
          velRotX = 0;
          velRotY = 0;
          const hasInkOrEraser =
            propsRef.current.drawColorIdx === 0 ||
            (propsRef.current.getRemainingInk ? propsRef.current.getRemainingInk() > 0.1 : true);
          if (hasInkOrEraser) {
            propsRef.current.onDrawActiveChange?.(true);
          }
          const hit = pickExposedTileAtClientPoint(e.clientX, e.clientY);
          if (hit) applyDrawSample(hit);
          return;
        }

        // Otherwise start rotating (Play mode, Rotate lock, Stamp drag, Right/Shift drag)
        isDrawing = false;
        isRotating = true;
      };

      const handlePointerMove = (e: PointerEvent) => {
        if (!propsRef.current.interactive) return;
        if (activePointers.size > 0 || isDrawing || isSweeping) {
          e.preventDefault();
        }

        // Hover aim ring when armed power-up is active on desktop
        if (activePointers.size === 0) {
          if (propsRef.current.armedTool && propsRef.current.interactionMode === "play") {
            const aim = pickPlayCellAtClientPoint(e.clientX, e.clientY);
            hoveredAimCell = aim !== null && aim < TOTAL_SHELL_CELLS ? aim : null;
          }
          return;
        }

        if (!activePointers.has(e.pointerId)) return;
        activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

        // Two-finger pinch zoom + two-finger drag rotate
        if (activePointers.size === 2) {
          const pts = Array.from(activePointers.values());
          const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
          const cx = (pts[0].x + pts[1].x) * 0.5;
          const cy = (pts[0].y + pts[1].y) * 0.5;
          if (prevPinchDist > 0) {
            const delta = (prevPinchDist - dist) * 0.016;
            cameraDist = Math.max(getMinZoomDist(), Math.min(getMaxZoomDist(), cameraDist + delta));
            targetCameraDist = cameraDist;
          }
          const pdx = cx - prevPinchCenterX;
          const pdy = cy - prevPinchCenterY;
          const zoomFactor = Math.max(0.42, Math.min(1.1, cameraDist / defaultDist));
          sphereGroup.rotation.y += pdx * 0.0068 * zoomFactor;
          sphereGroup.rotation.x = Math.max(
            -1.48,
            Math.min(1.48, sphereGroup.rotation.x + pdy * 0.0068 * zoomFactor)
          );
          prevPinchDist = dist;
          prevPinchCenterX = cx;
          prevPinchCenterY = cy;
          return;
        }

        if (isSweeping) {
          const hitCell = pickPlayCellAtClientPoint(e.clientX, e.clientY);
          if (hitCell !== null && hitCell !== lastSweepCell) {
            lastSweepCell = hitCell;
            propsRef.current.onCellTap?.(hitCell);
          }
          return;
        }

        // Freehand brush / eraser dragging
        if (isDrawing) {
          const samples = interpolatePointerSamples(
            lastDrawClientX,
            lastDrawClientY,
            e.clientX,
            e.clientY
          );
          for (const sample of samples) {
            const hit = pickExposedTileAtClientPoint(sample.x, sample.y);
            if (hit) {
              applyDrawSample(hit);
            } else {
              flushActiveStroke();
            }
          }
          lastDrawClientX = e.clientX;
          lastDrawClientY = e.clientY;
          return;
        }

        if (isRotating) {
          const dx = e.clientX - lastX;
          const dy = e.clientY - lastY;
          lastX = e.clientX;
          lastY = e.clientY;
          movedDist = Math.max(movedDist, Math.hypot(e.clientX - dragStartX, e.clientY - dragStartY));

          if (movedDist > 4) {
            const zoomFactor = Math.max(0.42, Math.min(1.1, cameraDist / defaultDist));
            sphereGroup.rotation.y += dx * 0.0072 * zoomFactor;
            sphereGroup.rotation.x = Math.max(
              -1.48,
              Math.min(1.48, sphereGroup.rotation.x + dy * 0.0072 * zoomFactor)
            );
            velRotY = dx * 0.0056 * zoomFactor;
            velRotX = dy * 0.0056 * zoomFactor;
          }
        }
      };

      const handlePointerUp = (e: PointerEvent) => {
        if (!propsRef.current.interactive) return;
        try {
          if (renderer.domElement.hasPointerCapture(e.pointerId)) {
            renderer.domElement.releasePointerCapture(e.pointerId);
          }
        } catch {
          // ignore
        }
        const wasSingle = activePointers.size === 1;
        activePointers.delete(e.pointerId);
        if (activePointers.size < 2) prevPinchDist = 0;

        if (isDrawing) {
          stopDrawingSession();
          return;
        }

        if (isSweeping) {
          isSweeping = false;
          lastSweepCell = -1;
          return;
        }

        if (wasSingle && isRotating) {
          isRotating = false;
          const nowMs = performance.now();
          const dt = nowMs - downTime;
          if (movedDist < 12 && dt < 360 && e.button !== 2) {
            const mode = propsRef.current.interactionMode;
            if (mode === "stamp" && !propsRef.current.rotateLock) {
              const hit = pickExposedTileAtClientPoint(e.clientX, e.clientY);
              if (hit) {
                propsRef.current.onStampTilePick?.(hit.cellIndex);
                return;
              }
            } else if (mode === "play") {
              const exposed = pickExposedTileAtClientPoint(e.clientX, e.clientY);
              if (exposed) {
                if (exposed.layerIndex === activeLayerIdx) {
                  propsRef.current.onCellTap?.(exposed.cellIndex);
                } else {
                  const vis = layerVisuals[exposed.layerIndex];
                  const local =
                    exposed.cellIndex - SHELL_LAYERS[exposed.layerIndex].startIndex;
                  if (vis && local >= 0 && local < vis.shivers.length) {
                    vis.shivers[local] = 1;
                    writeTileTexel(vis, local);
                    vis.stateTex.needsUpdate = true;
                  }
                  soundEngine.playUiEvent("locked_tap");
                }
                return;
              }
              const hitCell = pickPlayCellAtClientPoint(e.clientX, e.clientY);
              if (hitCell !== null) {
                propsRef.current.onCellTap?.(hitCell);
                return;
              }
            }

            if (!isPointOnSphereSilhouette(e.clientX, e.clientY)) {
              if (
                nowMs - lastEmptyTapTime < 360 &&
                Math.hypot(e.clientX - lastEmptyTapX, e.clientY - lastEmptyTapY) < 56
              ) {
                resettingCamera = true;
                targetCameraDist = defaultDist;
                velRotX = 0;
                velRotY = 0;
                lastEmptyTapTime = 0;
              } else {
                lastEmptyTapTime = nowMs;
                lastEmptyTapX = e.clientX;
                lastEmptyTapY = e.clientY;
              }
            }
          }
        }
      };

      const handleWheel = (e: WheelEvent) => {
        if (!propsRef.current.interactive) return;
        e.preventDefault();
        resettingCamera = false;
        const minD = getMinZoomDist();
        const maxD = getMaxZoomDist();
        cameraDist = Math.max(minD, Math.min(maxD, cameraDist + e.deltaY * 0.0042));
        targetCameraDist = cameraDist;
      };

      const handleTouchMove = (e: TouchEvent) => {
        if (!propsRef.current.interactive) return;
        e.preventDefault();
      };

      renderer.domElement.style.touchAction = "none";
      renderer.domElement.style.display = "block";
      renderer.domElement.style.userSelect = "none";
      container.style.touchAction = "none";
      renderer.domElement.addEventListener("contextmenu", handleContextMenu);
      renderer.domElement.addEventListener("pointerdown", handlePointerDown, { passive: false });
      renderer.domElement.addEventListener("pointermove", handlePointerMove, { passive: false });
      renderer.domElement.addEventListener("pointerup", handlePointerUp);
      renderer.domElement.addEventListener("pointercancel", handlePointerUp);
      renderer.domElement.addEventListener("touchmove", handleTouchMove, { passive: false });
      renderer.domElement.addEventListener("wheel", handleWheel, { passive: false });

      const handleResize = () => {
        if (!container) return;
        const w = Math.max(1, container.clientWidth);
        const h = Math.max(1, container.clientHeight);
        const prevDefault = defaultDist;
        const nextDefault = computeDefaultDistForSize(w, h);
        const ratio = prevDefault > 0 ? cameraDist / prevDefault : 1;
        defaultDist = nextDefault;
        cameraDist = Math.max(
          getMinZoomDist(),
          Math.min(getMaxZoomDist(), nextDefault * ratio)
        );
        targetCameraDist = cameraDist;
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      };
      const resizeObserver = new ResizeObserver(handleResize);
      resizeObserver.observe(container);

      let rafId = 0;
      let prevTime = performance.now();
      const upZ = new THREE.Vector3(0, 0, 1);
      const aimNormal = new THREE.Vector3();

      const animate = (now: number) => {
        rafId = requestAnimationFrame(animate);
        const dt = Math.min(0.05, Math.max(0.001, (now - prevTime) / 1000));
        prevTime = now;

        const tSec = now * 0.001;
        const isReduced = propsRef.current.reducedMotion;

        floorGlowMat.color.lerp(targetFloorColor, Math.min(1, dt * 1.8));
        dustMat.color.lerp(targetFloorColor, Math.min(1, dt * 1.8));
        floorGlowMat.opacity = isReduced ? 0.28 : 0.26 + Math.sin(tSec * 1.1) * 0.05;
        atmosMat.uniforms.uTime.value = tSec;
        (atmosMat.uniforms.uCenter.value as THREE.Color).lerp(targetAtmosCenter, Math.min(1, dt * 1.4));
        (atmosMat.uniforms.uEdge.value as THREE.Color).lerp(targetAtmosEdge, Math.min(1, dt * 1.4));
        (atmosMat.uniforms.uAccent.value as THREE.Color).lerp(targetAtmosAccent, Math.min(1, dt * 1.4));

        if (!isReduced) {
          for (let i = 0; i < DUST_COUNT; i++) {
            const seed = dustSeeds[i * 3];
            const speed = dustSeeds[i * 3 + 1];
            const sway = dustSeeds[i * 3 + 2];
            dustPositions[i * 3 + 1] += speed * dt;
            dustPositions[i * 3] += Math.sin(tSec * 0.35 + seed) * sway * 0.08 * dt;
            if (dustPositions[i * 3 + 1] > 3.2) dustPositions[i * 3 + 1] = -3.2;
          }
          dustPosAttr.needsUpdate = true;
        }

        // Update layer uniforms & cleanly zero out decaying tap impacts / remote pulses
        for (const vis of layerVisuals) {
          vis.material.uniforms.uTime.value = tSec;
          vis.material.uniforms.uSurge.value = propsRef.current.surgeActive ? 1 : 0;

          let texDirty = false;
          for (let i = 0; i < vis.aliveFlags.length; i++) {
            if (vis.localImpacts[i] > 0) {
              vis.localImpacts[i] = Math.max(0, vis.localImpacts[i] - dt * 6.5);
              if (vis.localImpacts[i] < 0.004) vis.localImpacts[i] = 0;
              writeTileTexel(vis, i);
              texDirty = true;
            }
            if (vis.remotePulses[i] > 0) {
              vis.remotePulses[i] = Math.max(0, vis.remotePulses[i] - dt * 1.8);
              if (vis.remotePulses[i] < 0.004) vis.remotePulses[i] = 0;
              writeTileTexel(vis, i);
              texDirty = true;
            }
            if (vis.shivers[i] > 0) {
              vis.shivers[i] = Math.max(0, vis.shivers[i] - dt * 4.2);
              if (vis.shivers[i] < 0.004) vis.shivers[i] = 0;
              writeTileTexel(vis, i);
              texDirty = true;
            }
          }
          if (texDirty) vis.stateTex.needsUpdate = true;
        }

        // Armed power-up hint ring positioned on aimed/front tile
        const armed = propsRef.current.armedTool;
        if (armed && propsRef.current.interactionMode === "play" && activeLayerIdx < SHELL_LAYERS.length) {
          let aimCell = hoveredAimCell;
          if (aimCell !== null) {
            const c = getGoldbergCell(aimCell);
            if (
              !c ||
              c.layerIndex !== activeLayerIdx ||
              layerVisuals[c.layerIndex].aliveFlags[
                aimCell - SHELL_LAYERS[c.layerIndex].startIndex
              ] !== 1
            ) {
              aimCell = null;
            }
          }
          if (aimCell === null) {
            aimCell = apiRef.current?.getFrontVisibleCell(activeLayerIdx) ?? null;
          }
          if (aimCell !== null && aimCell < TOTAL_SHELL_CELLS) {
            const c = allCoords[aimCell];
            const layer = SHELL_LAYERS[c.layerIndex];
            aimNormal.set(c.nx, c.ny, c.nz);
            aimRingMesh.position.copy(aimNormal).multiplyScalar(layer.radius + 0.035);
            aimRingMesh.quaternion.setFromUnitVectors(upZ, aimNormal);
            const pulse = 1 + Math.sin(tSec * 6.0) * 0.08;
            aimRingMesh.scale.setScalar((armed === "shockwave" ? 2.85 : 1.05) * pulse);
            aimRingMat.color.setHex(armed === "shockwave" ? 0xd71921 : 0xffffff);
            aimRingMesh.visible = true;
          } else {
            aimRingMesh.visible = false;
          }
        } else {
          aimRingMesh.visible = false;
        }

        // Core reveal & pulse animation
        coreMat.uniforms.uTime.value = tSec;
        if (coreRevealTimer >= 0) {
          coreRevealTimer += dt;
          const progress = Math.min(1, coreRevealTimer / 3.8);
          coreMat.uniforms.uReveal.value = progress;
          coreMesh.scale.setScalar(1 + progress * 2.1);
          haloSprite.visible = true;
          haloSprite.scale.setScalar(2.6 + progress * 7.5);
          haloMat.opacity = Math.min(1, 0.72 + progress * 0.5);
          if (coreRevealTimer > 4.4) {
            coreRevealTimer = -1;
            coreMat.uniforms.uReveal.value = 0;
            coreMesh.scale.setScalar(1);
          }
        } else {
          const stretchPulse = propsRef.current.finalStretch
            ? 1 + Math.sin(tSec * 4.5) * 0.08
            : 1 + Math.sin(tSec * 1.8) * 0.03;
          coreMesh.scale.setScalar(isReduced ? 1 : stretchPulse);
          haloSprite.visible = activeLayerIdx >= 4;
          haloSprite.scale.setScalar((propsRef.current.finalStretch ? 3.2 : 2.15) * stretchPulse);
          haloMat.opacity = propsRef.current.finalStretch ? 0.9 : 0.45;
        }

        const drawLocksRotation =
          propsRef.current.interactionMode === "draw" && !propsRef.current.rotateLock;
        if (isDrawing || isSweeping || drawLocksRotation) {
          velRotX = 0;
          velRotY = 0;
        }

        // Camera reset or inertia
        if (resettingCamera) {
          const ease = Math.min(1, dt * 7.5);
          sphereGroup.rotation.x += (0 - sphereGroup.rotation.x) * ease;
          const twoPi = Math.PI * 2;
          const wrappedY = ((sphereGroup.rotation.y % twoPi) + twoPi + Math.PI) % twoPi - Math.PI;
          sphereGroup.rotation.y = wrappedY + (0 - wrappedY) * ease;
          cameraDist += (targetCameraDist - cameraDist) * ease;
          if (
            Math.abs(sphereGroup.rotation.x) < 0.004 &&
            Math.abs(sphereGroup.rotation.y) < 0.004 &&
            Math.abs(cameraDist - targetCameraDist) < 0.01
          ) {
            sphereGroup.rotation.set(0, 0, 0);
            cameraDist = targetCameraDist;
            resettingCamera = false;
          }
        } else if (!isRotating && !isDrawing && !isSweeping && !drawLocksRotation) {
          if (propsRef.current.screenMode && !isReduced && !handRotateActive) {
            sphereGroup.rotation.y += 0.15 * dt;
          }
          if (Math.abs(velRotY) > 0.0001 || Math.abs(velRotX) > 0.0001) {
            sphereGroup.rotation.y += velRotY;
            sphereGroup.rotation.x = Math.max(
              -1.48,
              Math.min(1.48, sphereGroup.rotation.x + velRotX)
            );
            velRotX *= 0.91;
            velRotY *= 0.91;
          } else {
            velRotX = 0;
            velRotY = 0;
          }
        }

        let shakeX = 0;
        let shakeY = 0;
        if (screenShake > 0.002 && !isReduced) {
          shakeX = (Math.random() - 0.5) * screenShake;
          shakeY = (Math.random() - 0.5) * screenShake;
          screenShake *= 0.86;
        } else {
          screenShake = 0;
        }

        const driftX =
          propsRef.current.screenMode && !isReduced ? Math.sin(tSec * 0.25) * 0.28 : 0;
        const driftY =
          propsRef.current.screenMode && !isReduced ? Math.cos(tSec * 0.2) * 0.16 : 0;
        camera.position.set(driftX + shakeX, driftY + shakeY, cameraDist);
        camera.lookAt(0, 0, 0);

        // Update break shard particles
        let anyParticleMoved = false;
        for (let i = 0; i < MAX_PARTICLES; i++) {
          const p = particles[i];
          if (!p.active) continue;
          anyParticleMoved = true;
          p.age += dt;
          if (p.age >= p.life) {
            p.active = false;
            shardMesh.setMatrixAt(i, zeroMatrix);
            continue;
          }
          p.vy -= p.gravity * dt;
          p.px += p.vx * dt;
          p.py += p.vy * dt;
          p.pz += p.vz * dt;
          p.rx += p.rvx * dt;
          p.ry += p.rvy * dt;
          p.rz += p.rvz * dt;
          const fade = 1 - p.age / p.life;
          dummy.position.set(p.px, p.py, p.pz);
          dummy.rotation.set(p.rx, p.ry, p.rz);
          dummy.scale.setScalar(p.scale * fade);
          dummy.updateMatrix();
          shardMesh.setMatrixAt(i, dummy.matrix);
          shardMesh.setColorAt(i, p.color);
        }
        if (anyParticleMoved) {
          shardMesh.instanceMatrix.needsUpdate = true;
          if (shardMesh.instanceColor) shardMesh.instanceColor.needsUpdate = true;
        }

        // Update shockwave ripple ring
        if (rippleAge < 0.7) {
          rippleAge += dt;
          const k = rippleAge / 0.7;
          rippleMesh.scale.setScalar(1 + k * 5.2);
          rippleMat.opacity = Math.max(0, (1 - k) * 0.88);
          rippleMesh.visible = true;
        } else {
          rippleMesh.visible = false;
        }

        renderer.render(scene, camera);
      };

      rafId = requestAnimationFrame(animate);

      return () => {
        cancelAnimationFrame(rafId);
        resizeObserver.disconnect();
        renderer.domElement.removeEventListener("contextmenu", handleContextMenu);
        renderer.domElement.removeEventListener("pointerdown", handlePointerDown);
        renderer.domElement.removeEventListener("pointermove", handlePointerMove);
        renderer.domElement.removeEventListener("pointerup", handlePointerUp);
        renderer.domElement.removeEventListener("pointercancel", handlePointerUp);
        renderer.domElement.removeEventListener("touchmove", handleTouchMove);
        renderer.domElement.removeEventListener("wheel", handleWheel);
        floorGlowTex.dispose();
        floorGlowGeo.dispose();
        floorGlowMat.dispose();
        dustTex.dispose();
        dustGeo.dispose();
        dustMat.dispose();
        glowTex.dispose();
        aimRingGeo.dispose();
        aimRingMat.dispose();
        shardGeo.dispose();
        shardMat.dispose();
        coreGeo.dispose();
        coreMat.dispose();
        rippleGeo.dispose();
        rippleMat.dispose();
        drawOverlays.forEach((entry) => {
          entry.mesh.geometry.dispose();
          entry.material.dispose();
          entry.texture.dispose();
        });
        drawOverlays.clear();
        stampEntries.forEach((entry) => {
          entry.mesh.geometry.dispose();
          entry.material.dispose();
          entry.texture.dispose();
        });
        stampEntries.clear();
        for (const v of layerVisuals) {
          v.mesh.geometry.dispose();
          v.material.dispose();
          v.stateTex.dispose();
          disposeLayerTextures(v.textures);
        }
        disposeLayerTextures(coreTex);
        envMap.dispose();
        atmosGeo.dispose();
        atmosMat.dispose();
        renderer.dispose();
      };
    }, []);

    useEffect(() => {
      const name = layerHeadline((ALL_LAYERS[bgLayerIdx] ?? CORE_LAYER).name);
      setHeadline(name);
      if (headlineTimer.current) window.clearTimeout(headlineTimer.current);
      headlineTimer.current = window.setTimeout(() => setHeadline(null), 1500);
      return () => {
        if (headlineTimer.current) window.clearTimeout(headlineTimer.current);
      };
    }, [bgLayerIdx]);

    return (
      <div className={`relative w-full h-full select-none overflow-hidden touch-none ${className}`}>
        {ALL_LAYERS.map((layer) => (
          <div
            key={layer.key}
            aria-hidden="true"
            className={`pointer-events-none absolute inset-0 ${
              reducedMotion ? "" : "transition-opacity duration-[1600ms] ease-out"
            }`}
            style={{
              opacity: bgLayerIdx === layer.index ? 1 : 0,
              background: `radial-gradient(circle at 50% 47%, ${layer.bgCenter} 0%, ${layer.bgEdge} 72%)`,
            }}
          />
        ))}
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-x-0 bottom-[10%] h-[28%] mx-auto max-w-xl blur-3xl opacity-25 ${
            reducedMotion ? "" : "transition-colors duration-[1600ms]"
          }`}
          style={{
            background: `radial-gradient(ellipse at 50% 50%, ${
              (ALL_LAYERS[bgLayerIdx] ?? CORE_LAYER).floorGlowHex
            } 0%, transparent 72%)`,
          }}
        />
        <div ref={containerRef} className="relative z-10 w-full h-full" />
        {headline ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center"
          >
            <p
              style={{
                fontFamily: '"Doto", "Space Grotesk", sans-serif',
                fontSize: screenMode ? "4.2rem" : "2.4rem",
                letterSpacing: "0.18em",
                fontWeight: 600,
                color: "#ffffff",
                margin: 0,
              }}
            >
              {headline}
            </p>
          </div>
        ) : null}
      </div>
    );
  }
);
