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
  GRAFFITI_PALETTE,
  SHELL_LAYERS,
  TOTAL_SHELL_CELLS,
  getAllCellCoords,
  getGoldbergCell,
  getGoldbergLayerCells,
  getLayerForCell,
} from "@shared/strata";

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
    graffiti: Uint8Array,
    layerMaxHp: number[],
    currentLayer: number,
    coreHp: number,
    coreMaxHp: number,
    emitRemoteParticles?: boolean,
    activeStamps?: ActiveStampInfo[],
    ignoreRemotePulseCells?: Set<number>
  ) => void;
  triggerTapImpact: (cellIndex: number, layerIndex: number) => void;
  triggerBreakEffect: (cellIndex: number, layerIndex: number) => void;
  triggerShockwave: (cellIndex: number) => void;
  triggerLayerCollapse: (layerIndex: number) => void;
  triggerCoreReveal: () => void;
  resetCamera: () => void;
  getFrontVisibleCell: (layerIndex: number) => number | null;
}

export interface SphereCanvasProps {
  onCellTap?: (cellIndex: number) => void;
  onCellPaint?: (cellIndex: number) => void;
  paintDragEnabled?: boolean;
  interactive?: boolean;
  liteMode?: boolean;
  reducedMotion?: boolean;
  surgeActive?: boolean;
  finalStretch?: boolean;
  screenMode?: boolean;
  onAutoLiteMode?: () => void;
  className?: string;
}

const TEX_WIDTH = 512;

const PALETTE_VEC3: THREE.Vector3[] = [
  new THREE.Vector3(0, 0, 0),
  ...GRAFFITI_PALETTE.map(
    (p) => new THREE.Vector3(p.rgb[0] / 255, p.rgb[1] / 255, p.rgb[2] / 255)
  ),
];

const TILE_VERT = /* glsl */ `
  uniform sampler2D uTileStateTex;
  uniform float uTexWidth;

  attribute float aLocalIndex;
  attribute vec3 aTileNormal;
  attribute vec2 aLocalUv;
  attribute float aFaceKind;

  varying vec3 vNormalWorld;
  varying vec3 vViewDir;
  varying vec2 vLocalUv;
  varying float vFaceKind;
  varying float vDamage;
  varying float vLocalImpact;
  varying float vRemotePulse;
  varying float vPaintIdx;

  void main() {
    vec4 state = texture2D(uTileStateTex, vec2((aLocalIndex + 0.5) / uTexWidth, 0.5));
    float alive = state.r;

    if (alive < 0.5) {
      // Collapse broken tiles off-screen with zero fragment cost
      vNormalWorld = vec3(0.0, 1.0, 0.0);
      vViewDir = vec3(0.0, 0.0, 1.0);
      vLocalUv = vec2(0.0);
      vFaceKind = 0.0;
      vDamage = 0.0;
      vLocalImpact = 0.0;
      vRemotePulse = 0.0;
      vPaintIdx = 0.0;
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }

    vDamage = state.g;
    float pulseByte = floor(state.b * 255.0 + 0.5);
    float localImp = pulseByte >= 128.0 ? (pulseByte - 128.0) / 127.0 : 0.0;
    float remotePls = pulseByte < 128.0 ? pulseByte / 127.0 : 0.0;

    vLocalImpact = localImp;
    vRemotePulse = remotePls;
    vPaintIdx = floor(state.a * 255.0 + 0.5);
    vLocalUv = aLocalUv;
    vFaceKind = aFaceKind;

    // Tactile inward press when tapped locally
    vec3 pos = position - aTileNormal * (localImp * 0.042);

    vec4 worldPos = modelMatrix * vec4(pos, 1.0);
    vNormalWorld = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - worldPos.xyz);

    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const TILE_FRAG = /* glsl */ `
  uniform int uLayerType;
  uniform float uTime;
  uniform float uLiteMode;
  uniform float uSurge;
  uniform vec3 uPalette[17];

  varying vec3 vNormalWorld;
  varying vec3 vViewDir;
  varying vec2 vLocalUv;
  varying float vFaceKind;
  varying float vDamage;
  varying float vLocalImpact;
  varying float vRemotePulse;
  varying float vPaintIdx;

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

  vec3 lookupPaint(int idx) {
    for (int i = 1; i <= 16; i++) {
      if (i == idx) return uPalette[i];
    }
    return vec3(0.0);
  }

  void main() {
    vec3 N = normalize(vNormalWorld);
    vec3 V = normalize(vViewDir);
    vec3 L1 = normalize(vec3(0.55, 0.82, 0.68));
    vec3 L2 = normalize(vec3(-0.72, -0.32, -0.45));
    vec3 L3 = normalize(vec3(0.0, -0.9, 0.35));

    float NdotL1 = max(dot(N, L1), 0.0);
    float NdotL2 = max(dot(N, L2), 0.0);
    float NdotL3 = max(dot(N, L3), 0.0);
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.5);
    vec3 H1 = normalize(L1 + V);

    vec3 baseCol = vec3(0.6);
    vec3 crackCol = vec3(0.06);
    vec3 emissive = vec3(0.0);
    vec3 pulseTint = vec3(0.75, 0.92, 1.0);
    float spec = 0.0;

    if (uLayerType == 0) {
      // Solid opaque frosted sea-glass ceramic (Curiosity tactile sheen, zero see-through)
      float frost = hash21(floor(vLocalUv * 24.0)) * 0.045;
      baseCol = vec3(0.42, 0.78, 0.90) + frost;
      emissive = vec3(0.14, 0.42, 0.56) * fresnel * (uLiteMode > 0.5 ? 0.35 : 0.85);
      spec = pow(max(dot(N, H1), 0.0), 68.0) * 0.72;
      crackCol = vec3(0.92, 0.99, 1.0);
      pulseTint = vec3(0.68, 0.96, 1.0);
    } else if (uLayerType == 1) {
      // Ice: solid milky glacial blue-white with crisp internal crystalline facets
      baseCol = vec3(0.78, 0.88, 0.96);
      float internalCrack = crackPattern(vLocalUv * 1.1 + vec2(0.14, -0.1), 0.32) * 0.22;
      baseCol = mix(baseCol, vec3(0.52, 0.74, 0.94), internalCrack);
      emissive = vec3(0.24, 0.46, 0.72) * fresnel * (uLiteMode > 0.5 ? 0.2 : 0.48);
      spec = pow(max(dot(N, H1), 0.0), 46.0) * 0.52;
      crackCol = vec3(0.32, 0.56, 0.82);
      pulseTint = vec3(0.82, 0.95, 1.0);
    } else if (uLayerType == 2) {
      // Stone: warm limestone grey, tactile matte mineral finish
      float grain = hash21(floor(vLocalUv * 26.0)) * 0.08 - 0.04;
      baseCol = vec3(0.58, 0.54, 0.49) + grain;
      spec = pow(max(dot(N, H1), 0.0), 10.0) * 0.08;
      crackCol = vec3(0.14, 0.12, 0.10);
      pulseTint = vec3(0.98, 0.86, 0.65);
    } else if (uLayerType == 3) {
      // Metal: brushed slate steel with sharp anisotropic highlight
      float brush = sin(vLocalUv.x * 58.0 + vLocalUv.y * 8.0) * 0.032;
      baseCol = vec3(0.35, 0.40, 0.47) + brush;
      spec = pow(max(dot(N, H1), 0.0), 84.0) * 1.05;
      emissive = vec3(0.28, 0.40, 0.56) * fresnel * (uLiteMode > 0.5 ? 0.18 : 0.42);
      crackCol = vec3(0.08, 0.10, 0.14);
      pulseTint = vec3(0.68, 0.84, 1.0);
    } else {
      // Crystal: deep faceted amethyst-violet with calm inner luminosity
      baseCol = vec3(0.42, 0.19, 0.76);
      float pulse = 0.86 + 0.14 * sin(uTime * 2.0);
      emissive = vec3(0.46, 0.20, 0.86) * (0.22 + fresnel * 0.65) * pulse * (uLiteMode > 0.5 ? 0.45 : 0.95);
      spec = pow(max(dot(N, H1), 0.0), 58.0) * 0.82;
      crackCol = vec3(0.94, 0.80, 1.0);
      pulseTint = vec3(0.88, 0.72, 1.0);
    }

    // Apply vivid graffiti colour on top face & bevel (always visible even in Lite mode)
    int pIdx = int(vPaintIdx + 0.5);
    if (pIdx >= 1 && pIdx <= 16 && vFaceKind < 0.75) {
      vec3 pCol = lookupPaint(pIdx);
      baseCol = mix(baseCol, pCol, vFaceKind < 0.25 ? 0.86 : 0.58);
    }

    // Subtle Curiosity-style hairline bevel groove & deep recessed sidewall shading
    float shadeMult = 1.0;
    if (vFaceKind > 0.75) {
      shadeMult = 0.46; // recessed interior sidewall
      spec *= 0.25;
      emissive *= 0.3;
    } else if (vFaceKind > 0.25) {
      shadeMult = 0.80; // hairline bevel chamfer
      spec *= 1.15;
    }

    vec3 lit = (baseCol * (0.30 + NdotL1 * 0.70 + NdotL2 * 0.22 + NdotL3 * 0.10) + vec3(spec) + emissive) * shadeMult;

    // Damage cracks on top face
    if (vFaceKind < 0.25) {
      float crack = crackPattern(vLocalUv, vDamage);
      if (crack > 0.01) {
        lit = mix(lit, crackCol, crack * 0.9);
      }
    }

    // Local tap flash
    if (vLocalImpact > 0.01) {
      lit += vec3(0.36, 0.44, 0.54) * vLocalImpact;
    }

    // Soft brief luminous pulse from other players live
    if (vRemotePulse > 0.01) {
      lit += pulseTint * vRemotePulse * (0.38 + fresnel * 0.45);
    }

    // Warm golden rim during Crowd Surge
    if (uSurge > 0.01 && uLiteMode < 0.5) {
      lit += vec3(1.0, 0.76, 0.26) * fresnel * 0.42 * uSurge;
    }

    // Strictly opaque output (alpha = 1.0) so inner layers never show through unbroken tiles
    gl_FragColor = vec4(lit, 1.0);
  }
`;

const STAMP_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalWorld;
  varying vec3 vViewDir;

  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vNormalWorld = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const STAMP_FRAG = /* glsl */ `
  uniform sampler2D uMap;
  uniform float uDamage;

  varying vec2 vUv;
  varying vec3 vNormalWorld;
  varying vec3 vViewDir;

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
    vec3 N = normalize(vNormalWorld);
    vec3 L1 = normalize(vec3(0.55, 0.82, 0.68));
    vec3 L2 = normalize(vec3(-0.72, -0.32, -0.45));
    float light = 0.56 + max(dot(N, L1), 0.0) * 0.48 + max(dot(N, L2), 0.0) * 0.14;
    vec3 col = tex.rgb * light;
    float crack = crackPattern((vUv - 0.5) * 2.0, uDamage);
    if (crack > 0.01) {
      col = mix(col, vec3(0.95, 0.97, 1.0), crack * 0.75);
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
  varying vec3 vNormal;
  varying vec3 vViewDir;
  varying vec3 vPos;

  void main() {
    vec3 N = normalize(vNormal);
    vec3 V = normalize(vViewDir);
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.0);
    float pulse = 0.88 + 0.12 * sin(uTime * (2.2 + uReveal * 8.0));

    vec3 innerGold = vec3(1.0, 0.86, 0.42);
    vec3 deepAmber = vec3(0.94, 0.52, 0.08);
    vec3 col = mix(innerGold, deepAmber, fresnel * 0.7) * pulse;

    float crackLine = abs(sin(vPos.x * 11.0 + vPos.y * 9.0) * sin(vPos.z * 11.0 - vPos.y * 7.0));
    float crackMask = smoothstep(0.14, 0.02, crackLine) * clamp(uDamage + uReveal * 1.4, 0.0, 1.0);
    col = mix(col, vec3(1.0, 0.99, 0.92) * 1.6, crackMask);
    col += vec3(1.0, 0.95, 0.78) * uReveal * 1.3;

    gl_FragColor = vec4(col, 1.0);
  }
`;

function createSoftRadialTexture(innerRgba: string, midRgba: string, edgeRgba: string): THREE.CanvasTexture {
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
  const seamR = R - 0.022;
  const innerR = Math.max(0.45, R - 0.27);
  const bevelInset = 0.044;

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
      // Exact shared boundary edge on the sphere => zero gap between adjacent tiles
      seamRing.push([v[0] * seamR, v[1] * seamR, v[2] * seamR]);
      innerRing.push([v[0] * innerR, v[1] * innerR, v[2] * innerR]);

      // Hairline-inset top plateau vertex projected cleanly onto radius R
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

      // Compute outward radial direction of this edge for guaranteed outward winding on bevel & wall
      const midEdgeX = (cell.vertices[k][0] + cell.vertices[next][0]) * 0.5 - n[0];
      const midEdgeY = (cell.vertices[k][1] + cell.vertices[next][1]) * 0.5 - n[1];
      const midEdgeZ = (cell.vertices[k][2] + cell.vertices[next][2]) * 0.5 - n[2];
      const bevelDir: [number, number, number] = [
        midEdgeX * 0.65 + n[0] * 0.75,
        midEdgeY * 0.65 + n[1] * 0.75,
        midEdgeZ * 0.65 + n[2] * 0.75,
      ];
      const wallDir: [number, number, number] = [midEdgeX, midEdgeY, midEdgeZ];

      // 2. Hairline bevel slope meeting neighbour edge-to-edge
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

      // 3. Recessed solid sidewall (visible only when adjacent tile breaks away)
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

function buildStampCapGeometry(cellIndex: number): THREE.BufferGeometry | null {
  const cell = getGoldbergCell(cellIndex);
  if (!cell) return null;
  const layer = SHELL_LAYERS[cell.layerIndex];
  if (!layer) return null;

  const R = layer.radius + 0.006;
  const bevelInset = 0.046;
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

export const SphereCanvas = forwardRef<SphereCanvasHandle, SphereCanvasProps>(
  function SphereCanvas(
    {
      onCellTap,
      onCellPaint,
      paintDragEnabled = false,
      interactive = true,
      liteMode = false,
      reducedMotion = false,
      surgeActive = false,
      finalStretch = false,
      screenMode = false,
      onAutoLiteMode,
      className = "",
    },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const [bgLayerIdx, setBgLayerIdx] = useState(0);

    const propsRef = useRef({
      onCellTap,
      onCellPaint,
      paintDragEnabled,
      interactive,
      liteMode,
      reducedMotion,
      surgeActive,
      finalStretch,
      screenMode,
      onAutoLiteMode,
    });
    propsRef.current = {
      onCellTap,
      onCellPaint,
      paintDragEnabled,
      interactive,
      liteMode,
      reducedMotion,
      surgeActive,
      finalStretch,
      screenMode,
      onAutoLiteMode,
    };

    const apiRef = useRef<SphereCanvasHandle | null>(null);
    useImperativeHandle(ref, () => ({
      syncState: (...args) => apiRef.current?.syncState(...args),
      triggerTapImpact: (...args) => apiRef.current?.triggerTapImpact(...args),
      triggerBreakEffect: (...args) => apiRef.current?.triggerBreakEffect(...args),
      triggerShockwave: (...args) => apiRef.current?.triggerShockwave(...args),
      triggerLayerCollapse: (...args) => apiRef.current?.triggerLayerCollapse(...args),
      triggerCoreReveal: () => apiRef.current?.triggerCoreReveal(),
      resetCamera: () => apiRef.current?.resetCamera(),
      getFrontVisibleCell: (layerIndex) => apiRef.current?.getFrontVisibleCell(layerIndex) ?? null,
    }));

    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(
        42,
        Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
        0.1,
        60
      );
      const defaultDist = propsRef.current.screenMode ? 5.65 : 6.15;
      let cameraDist = defaultDist;
      let targetCameraDist = defaultDist;
      let resettingCamera = false;
      camera.position.set(0, 0, cameraDist);

      const renderer = new THREE.WebGLRenderer({
        antialias: !propsRef.current.liteMode,
        alpha: true,
        powerPreference: "high-performance",
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(container.clientWidth, container.clientHeight);
      renderer.setClearColor(0x000000, 0);
      container.innerHTML = "";
      container.appendChild(renderer.domElement);

      const sphereGroup = new THREE.Group();
      scene.add(sphereGroup);

      // Subtle studio reflection glow under the sphere
      const floorGlowTex = createSoftRadialTexture(
        "rgba(255, 255, 255, 0.52)",
        "rgba(255, 255, 255, 0.16)",
        "rgba(255, 255, 255, 0.0)"
      );
      const floorGlowMat = new THREE.MeshBasicMaterial({
        map: floorGlowTex,
        color: new THREE.Color(SHELL_LAYERS[0].floorGlowHex),
        transparent: true,
        opacity: 0.34,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const floorGlowGeo = new THREE.PlaneGeometry(5.6, 5.6);
      const floorGlowMesh = new THREE.Mesh(floorGlowGeo, floorGlowMat);
      floorGlowMesh.rotation.x = -Math.PI / 2;
      floorGlowMesh.position.set(0, -2.55, 0);
      scene.add(floorGlowMesh);
      const targetFloorColor = new THREE.Color(SHELL_LAYERS[0].floorGlowHex);

      // Faint drifting dust motes in calm studio space
      const DUST_COUNT = 90;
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
        opacity: 0.28,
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
        paintVals: Uint8Array;
      }

      const layerVisuals: LayerVisual[] = [];

      for (const layer of SHELL_LAYERS) {
        const { geometry, triToLocal } = buildGoldbergLayerGeometry(layer.index);
        const stateData = new Uint8Array(TEX_WIDTH * 4);
        for (let i = 0; i < layer.cellCount; i++) {
          stateData[i * 4] = 255; // alive
          stateData[i * 4 + 1] = 0; // damage
          stateData[i * 4 + 2] = 0; // pulse/impact
          stateData[i * 4 + 3] = 0; // paint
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

        const mat = new THREE.ShaderMaterial({
          vertexShader: TILE_VERT,
          fragmentShader: TILE_FRAG,
          transparent: false,
          depthWrite: true,
          side: THREE.FrontSide,
          uniforms: {
            uTileStateTex: { value: stateTex },
            uTexWidth: { value: TEX_WIDTH },
            uLayerType: { value: layer.index },
            uTime: { value: 0 },
            uLiteMode: { value: propsRef.current.liteMode ? 1 : 0 },
            uSurge: { value: 0 },
            uPalette: { value: PALETTE_VEC3 },
          },
        });

        const mesh = new THREE.Mesh(geometry, mat);
        mesh.frustumCulled = false;
        sphereGroup.add(mesh);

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
          paintVals: new Uint8Array(layer.cellCount),
        });
      }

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

      // Glowing Core mesh + soft bloom halo
      const coreGeo = new THREE.IcosahedronGeometry(CORE_LAYER.radius, 3);
      const coreMat = new THREE.ShaderMaterial({
        vertexShader: CORE_VERT,
        fragmentShader: CORE_FRAG,
        uniforms: {
          uTime: { value: 0 },
          uReveal: { value: 0 },
          uDamage: { value: 0 },
        },
      });
      const coreMesh = new THREE.Mesh(coreGeo, coreMat);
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

      // Pooled 3D particle shards for material-specific break bursts
      const MAX_PARTICLES = 260;
      const shardGeo = new THREE.TetrahedronGeometry(0.055, 0);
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
        const isLite = propsRef.current.liteMode;
        const count =
          countOverride ??
          (isLite ? 4 : layerIndex === 0 ? 11 : layerIndex === 3 ? 12 : 9);

        const baseColors: Record<number, number[]> = {
          0: [0xa5f3fc, 0xe0f2fe, 0x38bdf8],
          1: [0xf0f9ff, 0xbae6fd, 0xffffff],
          2: [0xa8a29e, 0x78716c, 0xd6d3d1],
          3: [0xfbbf24, 0xfef3c7, 0x94a3b8],
          4: [0xc084fc, 0x8b5cf6, 0xf5d0fe],
        };
        const palette = baseColors[layerIndex] ?? baseColors[0];

        for (let k = 0; k < count; k++) {
          const p = particles[nextParticleCursor];
          nextParticleCursor = (nextParticleCursor + 1) % MAX_PARTICLES;

          const speed =
            layerIndex === 3
              ? 2.4 + Math.random() * 2.2
              : layerIndex === 2
              ? 0.9 + Math.random() * 1.1
              : 1.3 + Math.random() * 1.7;

          p.active = true;
          p.age = 0;
          p.life = layerIndex === 3 ? 0.42 + Math.random() * 0.25 : 0.65 + Math.random() * 0.45;
          p.px = c.nx * layer.radius + (Math.random() - 0.5) * 0.1;
          p.py = c.ny * layer.radius + (Math.random() - 0.5) * 0.1;
          p.pz = c.nz * layer.radius + (Math.random() - 0.5) * 0.1;
          p.vx = (c.nx + (Math.random() - 0.5) * 1.1) * speed;
          p.vy = (c.ny + (Math.random() - 0.5) * 1.1) * speed;
          p.vz = (c.nz + (Math.random() - 0.5) * 1.1) * speed;
          p.rx = Math.random() * Math.PI;
          p.ry = Math.random() * Math.PI;
          p.rz = Math.random() * Math.PI;
          p.rvx = (Math.random() - 0.5) * 10;
          p.rvy = (Math.random() - 0.5) * 10;
          p.rvz = (Math.random() - 0.5) * 10;
          p.scale =
            layerIndex === 0
              ? 0.8 + Math.random() * 0.8
              : layerIndex === 3
              ? 0.45 + Math.random() * 0.45
              : 0.7 + Math.random() * 0.9;
          p.gravity = layerIndex === 2 ? 2.4 : layerIndex === 4 ? -0.35 : 0.7;
          p.color.setHex(palette[k % palette.length]);
        }
      };

      const writeTileTexel = (vis: LayerVisual, localIdx: number) => {
        const off = localIdx * 4;
        vis.stateData[off] = vis.aliveFlags[localIdx] ? 255 : 0;
        vis.stateData[off + 1] = Math.max(0, Math.min(255, Math.round(vis.damageVals[localIdx] * 255)));
        const loc = vis.localImpacts[localIdx];
        const rem = vis.remotePulses[localIdx];
        if (loc > 0.01) {
          vis.stateData[off + 2] = 128 + Math.min(127, Math.round(loc * 127));
        } else {
          vis.stateData[off + 2] = Math.min(127, Math.round(rem * 127));
        }
        vis.stateData[off + 3] = vis.paintVals[localIdx];
      };

      const prevHp = new Uint8Array(TOTAL_SHELL_CELLS);
      prevHp.fill(255);
      let hasInitialSync = false;
      let activeLayerIdx = 0;
      let screenShake = 0;
      let coreRevealTimer = -1;

      const syncActiveStamps = (cellHp: Uint8Array, activeStamps?: ActiveStampInfo[]) => {
        if (!activeStamps) {
          // Still remove any stamp whose tile just broke optimistically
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

        // Dispose removed or broken stamps
        stampEntries.forEach((entry, id) => {
          if (!aliveIds.has(id)) {
            sphereGroup.remove(entry.mesh);
            entry.mesh.geometry.dispose();
            entry.material.dispose();
            entry.texture.dispose();
            stampEntries.delete(id);
          }
        });

        // Create meshes for newly approved stamps and update damage uniform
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

          const geo = buildStampCapGeometry(s.cellIndex);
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

      const pickAliveCellAtClientPoint = (clientX: number, clientY: number): number | null => {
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
          graffiti,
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

          coreMat.uniforms.uDamage.value =
            coreMaxHp > 0 ? Math.max(0, Math.min(1, 1 - coreHp / coreMaxHp)) : 0;

          let particleBudget = propsRef.current.liteMode ? 2 : 6;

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

              // Soft luminous light pulse when other players hit or break tiles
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
                  // Tile broke remotely: gently illuminate immediate living neighbours
                  const cell = layerCells[i];
                  if (cell) {
                    for (const nbGlobal of cell.neighbours) {
                      const nbLocal = nbGlobal - layer.startIndex;
                      if (
                        nbLocal >= 0 &&
                        nbLocal < layer.cellCount &&
                        cellHp[nbGlobal] > 0
                      ) {
                        vis.remotePulses[nbLocal] = Math.max(vis.remotePulses[nbLocal], 0.8);
                      }
                    }
                    texDirty = true;
                  }
                  if (particleBudget > 0) {
                    spawnBurst(gIdx, layer.index, propsRef.current.liteMode ? 3 : 6);
                    particleBudget--;
                  }
                }
              }

              if (wasAlive !== isAlive) {
                vis.aliveFlags[i] = isAlive ? 1 : 0;
                texDirty = true;
              }
              prevHp[gIdx] = hp;

              const nextDmg = isAlive ? Math.max(0, Math.min(1, 1 - hp / maxHp)) : 1;
              if (Math.abs(vis.damageVals[i] - nextDmg) > 0.004) {
                vis.damageVals[i] = nextDmg;
                texDirty = true;
              }

              const pIdx = graffiti[gIdx] <= 16 ? graffiti[gIdx] : 0;
              if (vis.paintVals[i] !== pIdx) {
                vis.paintVals[i] = pIdx;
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
          spawnBurst(cellIndex, layerIndex, propsRef.current.liteMode ? 2 : 3);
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
          const step = Math.max(1, Math.floor(layer.cellCount / (propsRef.current.liteMode ? 12 : 28)));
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

          // Transform camera-facing direction (+Z in world space) into sphereGroup local space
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
      };

      // Interaction: drag rotation with inertia, closer pinch/scroll zoom,
      // double-tap empty space to reset camera, and single-tile drag-to-paint
      const activePointers = new Map<number, { x: number; y: number }>();
      let dragStartX = 0;
      let dragStartY = 0;
      let lastX = 0;
      let lastY = 0;
      let downTime = 0;
      let movedDist = 0;
      let isRotating = false;
      let isPaintDragging = false;
      let lastPaintedCell: number | null = null;
      let lastPaintX = 0;
      let lastPaintY = 0;
      let prevPinchDist = 0;
      let prevPinchCenterX = 0;
      let prevPinchCenterY = 0;
      let velRotX = 0;
      let velRotY = 0;
      let lastEmptyTapTime = 0;
      let lastEmptyTapX = 0;
      let lastEmptyTapY = 0;

      const getMinZoomDist = () => {
        const r =
          activeLayerIdx < SHELL_LAYERS.length
            ? SHELL_LAYERS[activeLayerIdx].radius
            : CORE_LAYER.radius;
        return Math.max(1.85, r + 0.62);
      };

      const handlePointerDown = (e: PointerEvent) => {
        if (!propsRef.current.interactive) return;
        renderer.domElement.setPointerCapture(e.pointerId);
        activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        resettingCamera = false;

        if (activePointers.size === 1) {
          dragStartX = e.clientX;
          dragStartY = e.clientY;
          lastX = e.clientX;
          lastY = e.clientY;
          downTime = performance.now();
          movedDist = 0;

          if (propsRef.current.paintDragEnabled && propsRef.current.onCellPaint) {
            const hitCell = pickAliveCellAtClientPoint(e.clientX, e.clientY);
            if (hitCell !== null && hitCell < TOTAL_SHELL_CELLS) {
              isPaintDragging = true;
              isRotating = false;
              lastPaintedCell = hitCell;
              lastPaintX = e.clientX;
              lastPaintY = e.clientY;
              velRotX = 0;
              velRotY = 0;
              propsRef.current.onCellPaint(hitCell);
              return;
            }
          }

          isPaintDragging = false;
          isRotating = true;
          lastPaintedCell = null;
        } else if (activePointers.size === 2) {
          isRotating = false;
          isPaintDragging = false;
          lastPaintedCell = null;
          const pts = Array.from(activePointers.values());
          prevPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
          prevPinchCenterX = (pts[0].x + pts[1].x) * 0.5;
          prevPinchCenterY = (pts[0].y + pts[1].y) * 0.5;
        }
      };

      const handlePointerMove = (e: PointerEvent) => {
        if (!propsRef.current.interactive) return;
        if (!activePointers.has(e.pointerId)) return;
        activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

        if (activePointers.size === 2) {
          const pts = Array.from(activePointers.values());
          const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
          const cx = (pts[0].x + pts[1].x) * 0.5;
          const cy = (pts[0].y + pts[1].y) * 0.5;
          if (prevPinchDist > 0) {
            const delta = (prevPinchDist - dist) * 0.013;
            const minD = getMinZoomDist();
            cameraDist = Math.max(minD, Math.min(8.4, cameraDist + delta));
            targetCameraDist = cameraDist;
          }
          // Two-finger pan also rotates gently (super helpful while in Paint mode)
          const pdx = cx - prevPinchCenterX;
          const pdy = cy - prevPinchCenterY;
          sphereGroup.rotation.y += pdx * 0.006;
          sphereGroup.rotation.x = Math.max(
            -1.48,
            Math.min(1.48, sphereGroup.rotation.x + pdy * 0.006)
          );
          prevPinchDist = dist;
          prevPinchCenterX = cx;
          prevPinchCenterY = cy;
          return;
        }

        if (isPaintDragging && propsRef.current.paintDragEnabled && propsRef.current.onCellPaint) {
          const segDist = Math.hypot(e.clientX - lastPaintX, e.clientY - lastPaintY);
          const steps = Math.max(1, Math.min(16, Math.ceil(segDist / 12)));
          for (let s = 1; s <= steps; s++) {
            const t = s / steps;
            const sx = lastPaintX + (e.clientX - lastPaintX) * t;
            const sy = lastPaintY + (e.clientY - lastPaintY) * t;
            const hitCell = pickAliveCellAtClientPoint(sx, sy);
            if (hitCell !== null && hitCell < TOTAL_SHELL_CELLS && hitCell !== lastPaintedCell) {
              lastPaintedCell = hitCell;
              propsRef.current.onCellPaint(hitCell);
            }
          }
          lastPaintX = e.clientX;
          lastPaintY = e.clientY;
          return;
        }

        if (isRotating) {
          const dx = e.clientX - lastX;
          const dy = e.clientY - lastY;
          lastX = e.clientX;
          lastY = e.clientY;
          movedDist = Math.max(movedDist, Math.hypot(e.clientX - dragStartX, e.clientY - dragStartY));

          if (movedDist > 5) {
            // Scale rotation speed nicely when zoomed in close so fine targeting feels natural
            const zoomFactor = Math.max(0.45, Math.min(1.1, cameraDist / defaultDist));
            sphereGroup.rotation.y += dx * 0.0072 * zoomFactor;
            sphereGroup.rotation.x = Math.max(
              -1.48,
              Math.min(1.48, sphereGroup.rotation.x + dy * 0.0072 * zoomFactor)
            );
            velRotY = dx * 0.0058 * zoomFactor;
            velRotX = dy * 0.0058 * zoomFactor;
          }
        }
      };

      const handlePointerUp = (e: PointerEvent) => {
        if (!propsRef.current.interactive) return;
        const wasSingle = activePointers.size === 1;
        activePointers.delete(e.pointerId);
        if (activePointers.size < 2) prevPinchDist = 0;

        if (isPaintDragging) {
          isPaintDragging = false;
          lastPaintedCell = null;
          return;
        }

        if (wasSingle && isRotating) {
          isRotating = false;
          const nowMs = performance.now();
          const dt = nowMs - downTime;
          if (movedDist < 12 && dt < 360) {
            const hitCell = pickAliveCellAtClientPoint(e.clientX, e.clientY);
            if (hitCell !== null) {
              propsRef.current.onCellTap?.(hitCell);
            } else if (!isPointOnSphereSilhouette(e.clientX, e.clientY)) {
              // Double-tap empty space resets the view smoothly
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
        cameraDist = Math.max(minD, Math.min(8.4, cameraDist + e.deltaY * 0.0032));
        targetCameraDist = cameraDist;
      };

      renderer.domElement.style.touchAction = "none";
      renderer.domElement.addEventListener("pointerdown", handlePointerDown);
      renderer.domElement.addEventListener("pointermove", handlePointerMove);
      renderer.domElement.addEventListener("pointerup", handlePointerUp);
      renderer.domElement.addEventListener("pointercancel", handlePointerUp);
      renderer.domElement.addEventListener("wheel", handleWheel, { passive: false });

      const handleResize = () => {
        if (!container) return;
        const w = Math.max(1, container.clientWidth);
        const h = Math.max(1, container.clientHeight);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      };
      const resizeObserver = new ResizeObserver(handleResize);
      resizeObserver.observe(container);

      // Animation loop + automatic Lite mode FPS watcher
      let rafId = 0;
      let prevTime = performance.now();
      let lowFpsAccum = 0;
      let autoLiteFired = false;

      const animate = (now: number) => {
        rafId = requestAnimationFrame(animate);
        const dt = Math.min(0.05, Math.max(0.001, (now - prevTime) / 1000));
        prevTime = now;

        if (
          !propsRef.current.liteMode &&
          !autoLiteFired &&
          document.visibilityState === "visible"
        ) {
          const fps = 1 / dt;
          if (fps < 32) {
            lowFpsAccum += dt;
            if (lowFpsAccum > 2.6) {
              autoLiteFired = true;
              propsRef.current.onAutoLiteMode?.();
            }
          } else {
            lowFpsAccum = Math.max(0, lowFpsAccum - dt * 0.5);
          }
        }

        const tSec = now * 0.001;
        const isLite = propsRef.current.liteMode;
        const isReduced = propsRef.current.reducedMotion;

        // Smoothly tint under-sphere floor glow & ambient dust to current layer
        floorGlowMesh.visible = !isLite;
        dustPoints.visible = !isLite;
        if (!isLite) {
          floorGlowMat.color.lerp(targetFloorColor, Math.min(1, dt * 1.8));
          dustMat.color.lerp(targetFloorColor, Math.min(1, dt * 1.8));
          floorGlowMat.opacity = isReduced ? 0.3 : 0.28 + Math.sin(tSec * 1.1) * 0.05;

          if (!isReduced) {
            for (let i = 0; i < DUST_COUNT; i++) {
              const seed = dustSeeds[i * 3];
              const speed = dustSeeds[i * 3 + 1];
              const sway = dustSeeds[i * 3 + 2];
              dustPositions[i * 3 + 1] += speed * dt;
              dustPositions[i * 3] += Math.sin(tSec * 0.35 + seed) * sway * 0.08 * dt;
              if (dustPositions[i * 3 + 1] > 3.2) {
                dustPositions[i * 3 + 1] = -3.2;
              }
            }
            dustPosAttr.needsUpdate = true;
          }
        }

        // Update layer shader uniforms & smooth decay of tap impacts / remote pulses
        for (const vis of layerVisuals) {
          vis.material.uniforms.uTime.value = tSec;
          vis.material.uniforms.uLiteMode.value = isLite ? 1 : 0;
          vis.material.uniforms.uSurge.value = propsRef.current.surgeActive ? 1 : 0;

          let texDirty = false;
          for (let i = 0; i < vis.aliveFlags.length; i++) {
            if (vis.localImpacts[i] > 0.005) {
              vis.localImpacts[i] = Math.max(0, vis.localImpacts[i] - dt * 6.5);
              writeTileTexel(vis, i);
              texDirty = true;
            }
            if (vis.remotePulses[i] > 0.005) {
              vis.remotePulses[i] = Math.max(0, vis.remotePulses[i] - dt * 1.65);
              writeTileTexel(vis, i);
              texDirty = true;
            }
          }
          if (texDirty) vis.stateTex.needsUpdate = true;
        }

        // Core reveal & final stretch animation
        coreMat.uniforms.uTime.value = tSec;
        if (coreRevealTimer >= 0) {
          coreRevealTimer += dt;
          const progress = Math.min(1, coreRevealTimer / 3.8);
          coreMat.uniforms.uReveal.value = progress;
          const coreScale = 1 + progress * 2.1;
          coreMesh.scale.setScalar(coreScale);
          haloSprite.visible = !isLite;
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
          haloSprite.visible = !isLite && activeLayerIdx >= 4;
          const haloBase = propsRef.current.finalStretch ? 3.2 : 2.15;
          haloSprite.scale.setScalar(haloBase * stretchPulse);
          haloMat.opacity = propsRef.current.finalStretch ? 0.9 : 0.45;
        }

        // Smooth camera view reset on double-tap empty space
        if (resettingCamera) {
          const ease = Math.min(1, dt * 7.5);
          sphereGroup.rotation.x += (0 - sphereGroup.rotation.x) * ease;
          // Shortest angular path around Y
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
        } else if (!isRotating && !isPaintDragging) {
          // Only /screen auto-rotates slowly; player page (/) never auto-rotates
          if (propsRef.current.screenMode && !isReduced) {
            sphereGroup.rotation.y += 0.15 * dt;
          }
          // Smooth inertia decay after player drag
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

        // Camera position + subtle /screen drift + light screen shake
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
        renderer.domElement.removeEventListener("pointerdown", handlePointerDown);
        renderer.domElement.removeEventListener("pointermove", handlePointerMove);
        renderer.domElement.removeEventListener("pointerup", handlePointerUp);
        renderer.domElement.removeEventListener("pointercancel", handlePointerUp);
        renderer.domElement.removeEventListener("wheel", handleWheel);
        floorGlowTex.dispose();
        floorGlowGeo.dispose();
        floorGlowMat.dispose();
        dustTex.dispose();
        dustGeo.dispose();
        dustMat.dispose();
        glowTex.dispose();
        shardGeo.dispose();
        shardMat.dispose();
        coreGeo.dispose();
        coreMat.dispose();
        rippleGeo.dispose();
        rippleMat.dispose();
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
        }
        renderer.dispose();
      };
    }, []);

    return (
      <div className={`relative w-full h-full select-none overflow-hidden ${className}`}>
        {/* Calm radial gradient backdrop that smoothly shifts colour to match the current layer */}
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
        {/* Soft ambient floor aura reflection behind WebGL canvas (hidden in Lite mode) */}
        {!liteMode && (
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
        )}
        <div ref={containerRef} className="relative z-10 w-full h-full" />
      </div>
    );
  }
);
