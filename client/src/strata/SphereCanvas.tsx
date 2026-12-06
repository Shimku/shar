import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
} from "react";
import * as THREE from "three";
import {
  CORE_CELL_INDEX,
  CORE_LAYER,
  GRAFFITI_PALETTE,
  SHELL_LAYERS,
  TOTAL_SHELL_CELLS,
  getAllCellCoords,
  getLayerForCell,
} from "@shared/strata";

export interface SphereCanvasHandle {
  syncState: (
    cellHp: Uint8Array,
    graffiti: Uint8Array,
    layerMaxHp: number[],
    currentLayer: number,
    coreHp: number,
    coreMaxHp: number,
    emitRemoteParticles?: boolean
  ) => void;
  triggerTapImpact: (cellIndex: number, layerIndex: number) => void;
  triggerBreakEffect: (cellIndex: number, layerIndex: number) => void;
  triggerShockwave: (cellIndex: number) => void;
  triggerLayerCollapse: (layerIndex: number) => void;
  triggerCoreReveal: () => void;
}

export interface SphereCanvasProps {
  onCellTap?: (cellIndex: number) => void;
  interactive?: boolean;
  liteMode?: boolean;
  reducedMotion?: boolean;
  surgeActive?: boolean;
  finalStretch?: boolean;
  screenMode?: boolean;
  onAutoLiteMode?: () => void;
  className?: string;
}

const PALETTE_RGB: [number, number, number][] = [
  [0, 0, 0],
  ...GRAFFITI_PALETTE.map(
    (p) => [p.rgb[0] / 255, p.rgb[1] / 255, p.rgb[2] / 255] as [number, number, number]
  ),
];

const TILE_VERT = /* glsl */ `
  attribute float aDamage;
  attribute vec3 aPaintColor;
  attribute float aPaintMix;
  attribute float aImpact;

  varying vec3 vNormalWorld;
  varying vec3 vViewDir;
  varying vec2 vLocalPos;
  varying float vDamage;
  varying vec3 vPaintColor;
  varying float vPaintMix;
  varying float vImpact;

  void main() {
    vDamage = aDamage;
    vPaintColor = aPaintColor;
    vPaintMix = aPaintMix;
    vImpact = aImpact;
    vLocalPos = position.xz;

    vec3 pos = position;
    // Slight inward press on tap impact
    pos.y -= aImpact * 0.045;

    vec4 worldPos = modelMatrix * instanceMatrix * vec4(pos, 1.0);
    mat3 instNormalMat = mat3(modelMatrix) * mat3(instanceMatrix);
    vNormalWorld = normalize(instNormalMat * normal);
    vViewDir = normalize(cameraPosition - worldPos.xyz);

    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const TILE_FRAG = /* glsl */ `
  uniform int uLayerType;
  uniform float uTime;
  uniform float uLiteMode;
  uniform float uSurge;

  varying vec3 vNormalWorld;
  varying vec3 vViewDir;
  varying vec2 vLocalPos;
  varying float vDamage;
  varying vec3 vPaintColor;
  varying float vPaintMix;
  varying float vImpact;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float crackPattern(vec2 p, float dmg) {
    if (dmg <= 0.01) return 0.0;
    vec2 q = p * 7.5;
    float a = atan(q.y, q.x);
    float r = length(q);
    float branch1 = abs(sin(a * 3.0 + sin(r * 2.2) * 0.7));
    float branch2 = abs(sin(a * 5.0 - r * 1.4));
    float ring = abs(fract(r * 0.7) - 0.5);
    float line = min(branch1, mix(branch2, ring, 0.35));
    float width = mix(0.025, 0.14, dmg);
    float mask = smoothstep(width, width * 0.15, line);
    float reach = smoothstep(mix(0.3, 2.2, dmg), 0.1, r);
    return clamp(mask * reach * (0.45 + dmg * 0.85), 0.0, 1.0);
  }

  void main() {
    vec3 N = normalize(vNormalWorld);
    vec3 V = normalize(vViewDir);
    vec3 L1 = normalize(vec3(0.65, 0.85, 0.6));
    vec3 L2 = normalize(vec3(-0.7, -0.35, -0.5));

    float NdotL1 = max(dot(N, L1), 0.0);
    float NdotL2 = max(dot(N, L2), 0.0);
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.6);
    vec3 H1 = normalize(L1 + V);
    float spec = pow(max(dot(N, H1), 0.0), 36.0);

    vec3 baseCol = vec3(0.6);
    float alpha = 1.0;
    vec3 crackCol = vec3(0.05);
    vec3 emissive = vec3(0.0);

    if (uLayerType == 0) {
      // Glass: frosted translucent pale cyan with bright fresnel edges
      baseCol = vec3(0.56, 0.88, 0.96);
      float frost = hash21(floor(vLocalPos * 42.0)) * 0.06;
      baseCol += frost;
      emissive = vec3(0.35, 0.85, 0.98) * fresnel * (uLiteMode > 0.5 ? 0.35 : 0.95);
      spec = pow(max(dot(N, H1), 0.0), 64.0) * 0.9;
      crackCol = vec3(0.92, 0.99, 1.0);
      alpha = mix(0.76, 0.94, max(fresnel, vPaintMix));
    } else if (uLayerType == 1) {
      // Ice: milky blue-white with faint internal cracks
      baseCol = vec3(0.84, 0.92, 0.98);
      float internalCrack = crackPattern(vLocalPos * 1.15 + vec2(0.15, -0.1), 0.35) * 0.22;
      baseCol = mix(baseCol, vec3(0.58, 0.78, 0.96), internalCrack);
      emissive = vec3(0.45, 0.72, 0.95) * fresnel * (uLiteMode > 0.5 ? 0.2 : 0.48);
      spec = pow(max(dot(N, H1), 0.0), 42.0) * 0.55;
      crackCol = vec3(0.42, 0.65, 0.88);
    } else if (uLayerType == 2) {
      // Stone: warm grey, rough, matte
      float grain = hash21(floor(vLocalPos * 36.0)) * 0.1 - 0.05;
      baseCol = vec3(0.56, 0.53, 0.49) + grain;
      spec = pow(max(dot(N, H1), 0.0), 8.0) * 0.06;
      crackCol = vec3(0.13, 0.12, 0.11);
    } else if (uLayerType == 3) {
      // Metal: brushed gunmetal with sharp specular highlights
      float brush = sin(vLocalPos.x * 95.0 + vLocalPos.y * 12.0) * 0.035;
      baseCol = vec3(0.34, 0.38, 0.44) + brush;
      spec = pow(max(dot(N, H1), 0.0), 78.0) * 1.15;
      emissive = vec3(0.45, 0.55, 0.68) * fresnel * (uLiteMode > 0.5 ? 0.18 : 0.42);
      crackCol = vec3(0.08, 0.09, 0.12);
    } else {
      // Crystal: deep violet, faceted, inner glow
      baseCol = vec3(0.42, 0.18, 0.78);
      float pulse = 0.82 + 0.18 * sin(uTime * 2.2);
      emissive = vec3(0.55, 0.22, 0.95) * (0.28 + fresnel * 0.72) * pulse * (uLiteMode > 0.5 ? 0.45 : 1.0);
      spec = pow(max(dot(N, H1), 0.0), 56.0) * 0.85;
      crackCol = vec3(0.93, 0.78, 1.0);
    }

    // Apply vivid graffiti tint (always visible even in Lite mode)
    if (vPaintMix > 0.01) {
      baseCol = mix(baseCol, vPaintColor, vPaintMix * 0.82);
    }

    vec3 lit = baseCol * (0.28 + NdotL1 * 0.74 + NdotL2 * 0.26) + vec3(spec) + emissive;

    // Damage cracks
    float crack = crackPattern(vLocalPos, vDamage);
    if (crack > 0.01) {
      lit = mix(lit, crackCol, crack * 0.88);
    }

    // Subtle tap impact flash
    if (vImpact > 0.01) {
      lit += vec3(0.35, 0.42, 0.52) * vImpact;
    }

    // Subtle warm golden rim during Crowd Surge
    if (uSurge > 0.01 && uLiteMode < 0.5) {
      lit += vec3(1.0, 0.74, 0.24) * fresnel * 0.45 * uSurge;
    }

    gl_FragColor = vec4(lit, alpha);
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

    // Glowing fracture lines when core is damaged or revealing
    float crackLine = abs(sin(vPos.x * 11.0 + vPos.y * 9.0) * sin(vPos.z * 11.0 - vPos.y * 7.0));
    float crackMask = smoothstep(0.14, 0.02, crackLine) * clamp(uDamage + uReveal * 1.4, 0.0, 1.0);
    col = mix(col, vec3(1.0, 0.99, 0.92) * 1.6, crackMask);
    col += vec3(1.0, 0.95, 0.78) * uReveal * 1.3;

    gl_FragColor = vec4(col, 1.0);
  }
`;

function createGlowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, "rgba(255, 232, 160, 0.95)");
  grad.addColorStop(0.28, "rgba(251, 191, 36, 0.52)");
  grad.addColorStop(0.6, "rgba(245, 158, 11, 0.14)");
  grad.addColorStop(1, "rgba(245, 158, 11, 0.0)");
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

export const SphereCanvas = forwardRef<SphereCanvasHandle, SphereCanvasProps>(
  function SphereCanvas(
    {
      onCellTap,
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
    const propsRef = useRef({
      onCellTap,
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
    }));

    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(
        42,
        Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
        0.1,
        50
      );
      let cameraDist = propsRef.current.screenMode ? 5.65 : 6.15;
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

      const allCoords = getAllCellCoords();
      const dummy = new THREE.Object3D();
      const upVec = new THREE.Vector3(0, 1, 0);
      const normalVec = new THREE.Vector3();

      // Store per-layer instanced meshes and buffers
      interface LayerVisual {
        mesh: THREE.InstancedMesh;
        material: THREE.ShaderMaterial;
        damageAttr: THREE.InstancedBufferAttribute;
        paintColorAttr: THREE.InstancedBufferAttribute;
        paintMixAttr: THREE.InstancedBufferAttribute;
        impactAttr: THREE.InstancedBufferAttribute;
        baseMatrices: Float32Array;
        aliveFlags: Uint8Array;
      }

      const layerVisuals: LayerVisual[] = [];

      for (const layer of SHELL_LAYERS) {
        // Rounded hexagonal/beveled tile per layer; Crystal uses sharp 6-sided facets
        const sides = layer.index === 4 ? 6 : layer.index === 2 ? 7 : 8;
        const thickness = layer.index === 0 ? 0.055 : layer.index === 4 ? 0.095 : 0.075;
        const geo = new THREE.CylinderGeometry(
          layer.tileRadius * 0.92,
          layer.tileRadius * 0.84,
          thickness,
          sides,
          1
        );

        const damageArr = new Float32Array(layer.cellCount);
        const paintColArr = new Float32Array(layer.cellCount * 3);
        const paintMixArr = new Float32Array(layer.cellCount);
        const impactArr = new Float32Array(layer.cellCount);

        const damageAttr = new THREE.InstancedBufferAttribute(damageArr, 1);
        const paintColorAttr = new THREE.InstancedBufferAttribute(paintColArr, 3);
        const paintMixAttr = new THREE.InstancedBufferAttribute(paintMixArr, 1);
        const impactAttr = new THREE.InstancedBufferAttribute(impactArr, 1);

        geo.setAttribute("aDamage", damageAttr);
        geo.setAttribute("aPaintColor", paintColorAttr);
        geo.setAttribute("aPaintMix", paintMixAttr);
        geo.setAttribute("aImpact", impactAttr);

        const mat = new THREE.ShaderMaterial({
          vertexShader: TILE_VERT,
          fragmentShader: TILE_FRAG,
          transparent: layer.index === 0,
          depthWrite: true,
          uniforms: {
            uLayerType: { value: layer.index },
            uTime: { value: 0 },
            uLiteMode: { value: propsRef.current.liteMode ? 1 : 0 },
            uSurge: { value: 0 },
          },
        });

        const mesh = new THREE.InstancedMesh(geo, mat, layer.cellCount);
        mesh.frustumCulled = false;

        const baseMatrices = new Float32Array(layer.cellCount * 16);
        const aliveFlags = new Uint8Array(layer.cellCount);
        aliveFlags.fill(1);

        for (let i = 0; i < layer.cellCount; i++) {
          const c = allCoords[layer.startIndex + i];
          normalVec.set(c.nx, c.ny, c.nz);
          dummy.position.set(c.nx * layer.radius, c.ny * layer.radius, c.nz * layer.radius);
          dummy.quaternion.setFromUnitVectors(upVec, normalVec);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          mesh.setMatrixAt(i, dummy.matrix);
          baseMatrices.set(dummy.matrix.elements, i * 16);
        }
        mesh.instanceMatrix.needsUpdate = true;
        sphereGroup.add(mesh);

        layerVisuals.push({
          mesh,
          material: mat,
          damageAttr,
          paintColorAttr,
          paintMixAttr,
          impactAttr,
          baseMatrices,
          aliveFlags,
        });
      }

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

      const glowTex = createGlowTexture();
      const haloMat = new THREE.SpriteMaterial({
        map: glowTex,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        opacity: 0.72,
      });
      const haloSprite = new THREE.Sprite(haloMat);
      haloSprite.scale.set(2.4, 2.4, 1);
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
      const rippleGeo = new THREE.RingGeometry(0.15, 0.25, 36);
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
          0: [0xa5f3fc, 0xe0f2fe, 0x38bdf8], // Glass sharp shards
          1: [0xf0f9ff, 0xbae6fd, 0xffffff], // Ice white chips
          2: [0xa8a29e, 0x78716c, 0xd6d3d1], // Stone dust & chunks
          3: [0xfbbf24, 0xfef3c7, 0x94a3b8], // Metal sparks
          4: [0xc084fc, 0x8b5cf6, 0xf5d0fe], // Crystal glowing fragments
        };
        const palette = baseColors[layerIndex] ?? baseColors[0];

        for (let k = 0; k < count; k++) {
          const p = particles[nextParticleCursor];
          nextParticleCursor = (nextParticleCursor + 1) % MAX_PARTICLES;

          const speed =
            layerIndex === 3
              ? 2.4 + Math.random() * 2.2 // fast sparks
              : layerIndex === 2
              ? 0.9 + Math.random() * 1.1 // heavy stone chunks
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

      // Local mirror of last known HP & layer so we can detect remote breaks & collapses
      const prevHp = new Uint8Array(TOTAL_SHELL_CELLS);
      prevHp.fill(1);
      let activeLayerIdx = 0;
      let screenShake = 0;
      let coreRevealTimer = -1;

      const tmpMat = new THREE.Matrix4();

      apiRef.current = {
        syncState(
          cellHp,
          graffiti,
          layerMaxHp,
          currentLayer,
          coreHp,
          coreMaxHp,
          emitRemoteParticles = false
        ) {
          activeLayerIdx = currentLayer;
          coreMat.uniforms.uDamage.value =
            coreMaxHp > 0 ? Math.max(0, Math.min(1, 1 - coreHp / coreMaxHp)) : 0;

          let particleBudget = propsRef.current.liteMode ? 2 : 6;

          for (const layer of SHELL_LAYERS) {
            const vis = layerVisuals[layer.index];
            const maxHp = Math.max(1, layerMaxHp[layer.index] ?? layer.baseHp);
            let matrixDirty = false;
            let damageDirty = false;
            let paintDirty = false;

            const dmgArr = vis.damageAttr.array as Float32Array;
            const pColArr = vis.paintColorAttr.array as Float32Array;
            const pMixArr = vis.paintMixAttr.array as Float32Array;

            for (let i = 0; i < layer.cellCount; i++) {
              const gIdx = layer.startIndex + i;
              const hp = cellHp[gIdx];
              const wasAlive = vis.aliveFlags[i] === 1;
              const isAlive = hp > 0;

              if (wasAlive && !isAlive) {
                vis.aliveFlags[i] = 0;
                vis.mesh.setMatrixAt(i, zeroMatrix);
                matrixDirty = true;
                if (emitRemoteParticles && prevHp[gIdx] > 0 && particleBudget > 0) {
                  spawnBurst(gIdx, layer.index, propsRef.current.liteMode ? 3 : 6);
                  particleBudget--;
                }
              } else if (!wasAlive && isAlive) {
                vis.aliveFlags[i] = 1;
                tmpMat.fromArray(vis.baseMatrices, i * 16);
                vis.mesh.setMatrixAt(i, tmpMat);
                matrixDirty = true;
              }
              prevHp[gIdx] = hp;

              const nextDmg = isAlive ? Math.max(0, Math.min(1, 1 - hp / maxHp)) : 1;
              if (Math.abs(dmgArr[i] - nextDmg) > 0.005) {
                dmgArr[i] = nextDmg;
                damageDirty = true;
              }

              const pIdx = graffiti[gIdx];
              const targetMix = pIdx > 0 && pIdx <= 16 ? 1 : 0;
              const rgb = PALETTE_RGB[pIdx] ?? PALETTE_RGB[0];
              if (
                Math.abs(pMixArr[i] - targetMix) > 0.01 ||
                Math.abs(pColArr[i * 3] - rgb[0]) > 0.01 ||
                Math.abs(pColArr[i * 3 + 1] - rgb[1]) > 0.01 ||
                Math.abs(pColArr[i * 3 + 2] - rgb[2]) > 0.01
              ) {
                pMixArr[i] = targetMix;
                pColArr[i * 3] = rgb[0];
                pColArr[i * 3 + 1] = rgb[1];
                pColArr[i * 3 + 2] = rgb[2];
                paintDirty = true;
              }
            }

            if (matrixDirty) vis.mesh.instanceMatrix.needsUpdate = true;
            if (damageDirty) vis.damageAttr.needsUpdate = true;
            if (paintDirty) {
              vis.paintColorAttr.needsUpdate = true;
              vis.paintMixAttr.needsUpdate = true;
            }
          }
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
          (vis.impactAttr.array as Float32Array)[local] = 1.0;
          vis.impactAttr.needsUpdate = true;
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
      };

      // Interaction: drag rotation, pinch zoom, and crisp raycast tap
      const raycaster = new THREE.Raycaster();
      const pointerNdc = new THREE.Vector2();
      const activePointers = new Map<number, { x: number; y: number }>();
      let dragStartX = 0;
      let dragStartY = 0;
      let lastX = 0;
      let lastY = 0;
      let downTime = 0;
      let movedDist = 0;
      let isDragging = false;
      let prevPinchDist = 0;
      let velRotX = 0;
      let velRotY = 0;

      const handlePointerDown = (e: PointerEvent) => {
        if (!propsRef.current.interactive) return;
        renderer.domElement.setPointerCapture(e.pointerId);
        activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

        if (activePointers.size === 1) {
          isDragging = true;
          dragStartX = e.clientX;
          dragStartY = e.clientY;
          lastX = e.clientX;
          lastY = e.clientY;
          downTime = performance.now();
          movedDist = 0;
        } else if (activePointers.size === 2) {
          isDragging = false;
          const pts = Array.from(activePointers.values());
          prevPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        }
      };

      const handlePointerMove = (e: PointerEvent) => {
        if (!propsRef.current.interactive) return;
        if (!activePointers.has(e.pointerId)) return;
        activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

        if (activePointers.size === 2) {
          const pts = Array.from(activePointers.values());
          const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
          if (prevPinchDist > 0) {
            const delta = (prevPinchDist - dist) * 0.012;
            cameraDist = Math.max(4.2, Math.min(7.8, cameraDist + delta));
          }
          prevPinchDist = dist;
          return;
        }

        if (isDragging) {
          const dx = e.clientX - lastX;
          const dy = e.clientY - lastY;
          lastX = e.clientX;
          lastY = e.clientY;
          movedDist = Math.max(movedDist, Math.hypot(e.clientX - dragStartX, e.clientY - dragStartY));

          if (movedDist > 5) {
            sphereGroup.rotation.y += dx * 0.0075;
            sphereGroup.rotation.x = Math.max(
              -1.45,
              Math.min(1.45, sphereGroup.rotation.x + dy * 0.0075)
            );
            velRotY = dx * 0.006;
            velRotX = dy * 0.006;
          }
        }
      };

      const handlePointerUp = (e: PointerEvent) => {
        if (!propsRef.current.interactive) return;
        const wasSingle = activePointers.size === 1;
        activePointers.delete(e.pointerId);
        if (activePointers.size < 2) prevPinchDist = 0;

        if (wasSingle && isDragging) {
          isDragging = false;
          const dt = performance.now() - downTime;
          if (movedDist < 12 && dt < 350 && propsRef.current.onCellTap) {
            const rect = renderer.domElement.getBoundingClientRect();
            pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
            pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
            raycaster.setFromCamera(pointerNdc, camera);

            if (activeLayerIdx >= 0 && activeLayerIdx < SHELL_LAYERS.length) {
              const vis = layerVisuals[activeLayerIdx];
              const hits = raycaster.intersectObject(vis.mesh, false);
              if (hits.length > 0 && hits[0].instanceId !== undefined) {
                const instId = hits[0].instanceId;
                if (vis.aliveFlags[instId] === 1) {
                  const globalIdx = SHELL_LAYERS[activeLayerIdx].startIndex + instId;
                  propsRef.current.onCellTap(globalIdx);
                }
              }
            } else if (activeLayerIdx === 5) {
              const hits = raycaster.intersectObject(coreMesh, false);
              if (hits.length > 0) {
                propsRef.current.onCellTap(CORE_CELL_INDEX);
              }
            }
          }
        }
      };

      const handleWheel = (e: WheelEvent) => {
        if (!propsRef.current.interactive) return;
        e.preventDefault();
        cameraDist = Math.max(4.2, Math.min(7.8, cameraDist + e.deltaY * 0.003));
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

        // Auto Lite mode detector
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

        // Update uniforms & impact decay
        for (const vis of layerVisuals) {
          vis.material.uniforms.uTime.value = tSec;
          vis.material.uniforms.uLiteMode.value = isLite ? 1 : 0;
          vis.material.uniforms.uSurge.value = propsRef.current.surgeActive ? 1 : 0;

          const imp = vis.impactAttr.array as Float32Array;
          let impDirty = false;
          for (let i = 0; i < imp.length; i++) {
            if (imp[i] > 0.005) {
              imp[i] = Math.max(0, imp[i] - dt * 6.5);
              impDirty = true;
            }
          }
          if (impDirty) vis.impactAttr.needsUpdate = true;
        }

        // Core reveal & final stretch tension animation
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
          haloSprite.visible = !isLite;
          const haloBase = propsRef.current.finalStretch ? 3.2 : 2.25;
          haloSprite.scale.setScalar(haloBase * stretchPulse);
          haloMat.opacity = propsRef.current.finalStretch ? 0.92 : 0.68;
        }

        // Gentle auto rotation & drag inertia
        if (!isDragging && !isReduced) {
          const autoSpeed = propsRef.current.screenMode ? 0.16 : 0.11;
          sphereGroup.rotation.y += autoSpeed * dt + velRotY;
          sphereGroup.rotation.x = Math.max(
            -1.45,
            Math.min(1.45, sphereGroup.rotation.x + velRotX)
          );
          velRotX *= 0.92;
          velRotY *= 0.92;
        }

        // Camera position + optional screen drift + light screen shake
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
          propsRef.current.screenMode && !isReduced ? Math.sin(tSec * 0.25) * 0.32 : 0;
        const driftY =
          propsRef.current.screenMode && !isReduced ? Math.cos(tSec * 0.2) * 0.18 : 0;
        camera.position.set(driftX + shakeX, driftY + shakeY, cameraDist);
        camera.lookAt(0, 0, 0);

        // Update particles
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

        // Update shockwave ripple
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
        glowTex.dispose();
        shardGeo.dispose();
        shardMat.dispose();
        coreGeo.dispose();
        coreMat.dispose();
        rippleGeo.dispose();
        rippleMat.dispose();
        for (const v of layerVisuals) {
          v.mesh.geometry.dispose();
          v.material.dispose();
        }
        renderer.dispose();
      };
    }, []);

    return <div ref={containerRef} className={`w-full h-full select-none ${className}`} />;
  }
);
