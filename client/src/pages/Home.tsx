import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  COMBO_MILESTONES,
  COMBO_WINDOW_MS,
  CORE_CELL_INDEX,
  CORE_LAYER,
  INK_TANK_MAX,
  INK_TANK_REFILL_INTERVAL_MS,
  MAX_TAPS_PER_SECOND,
  SHELL_LAYERS,
  SHOCKWAVE_BREAK_COUNT,
  STAMP_COIN_COST,
  STAMP_PRICE_PENCE,
  TOTAL_SHELL_CELLS,
  base64ToUint8,
  computeCurrentLayer,
  countRemainingInLayer,
  createInitialCellHp,
  formatGbp,
  getLayerForCell,
  getNearestCellsInLayer,
  type BatchDrawStrokeInput,
  type BatchEraseOpInput,
  type DrawBrushSize,
  type DrawStrokeItem,
  type LastSecretReveal,
  type LayerKey,
  type PublicSecretTile,
} from "@shared/strata";
import {
  Coins,
  Diamond,
  Hammer,
  Paintbrush,
  Sparkles,
  User,
  Volume2,
  VolumeX,
  Waves,
  WifiOff,
  Wrench,
  Zap,
} from "lucide-react";
import {
  SphereCanvas,
  type ActiveStampInfo,
  type SphereCanvasHandle,
} from "@/strata/SphereCanvas";
import { soundEngine } from "@/strata/soundEngine";
import {
  getOrCreateDeviceId,
  getStoredNickname,
  getStoredPrefs,
  loadPendingBatches,
  makeBatchId,
  savePendingBatches,
  saveStoredPrefs,
  setStoredNickname,
  triggerHaptic,
  type PendingBatchPayload,
  type QueuedTap,
  type SharPrefs,
} from "@/strata/clientApi";
import { WorkshopSheet } from "@/strata/WorkshopSheet";
import { GraffitiDrawer, type PreparedStamp } from "@/strata/GraffitiDrawer";
import {
  CoreRevealOverlay,
  ProfileModal,
  SettingsModal,
} from "@/strata/PlayerModals";

interface RoundMeta {
  id: number;
  status: "waiting" | "active" | "paused" | "completed";
  currentLayer: number;
  version: number;
  layerMaxHp: number[];
  coreHp: number;
  coreMaxHp: number;
  prizeText: string;
  charityName: string;
  surgeRemainingMs: number;
  surgeByNickname: string | null;
  simEnabled: boolean;
  prizeDrawStartedAt: number;
  winner: {
    nickname: string | null;
    isMe: boolean;
    claimCode: string | null;
    prizeChoice: "keep" | "charity" | "split" | null;
    prizeDelivered: boolean;
  } | null;
}

const HEX_CLIP_STYLE: React.CSSProperties = {
  clipPath: "polygon(50% 2%, 95% 26%, 95% 74%, 50% 98%, 5% 74%, 5% 26%)",
};

function pointToSegDistSq(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 0.0001) {
    const ox = px - x1;
    const oy = py - y1;
    return ox * ox + oy * oy;
  }
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  const projX = x1 + t * dx;
  const projY = y1 + t * dy;
  const ox = px - projX;
  const oy = py - projY;
  return ox * ox + oy * oy;
}

function strokeHitByEraser(
  points: number[],
  ex: number,
  ey: number,
  radius: number
): boolean {
  const rSq = radius * radius;
  if (points.length < 2) return false;
  if (points.length === 2) {
    const dx = points[0] - ex;
    const dy = points[1] - ey;
    return dx * dx + dy * dy <= rSq;
  }
  for (let i = 2; i < points.length; i += 2) {
    if (
      pointToSegDistSq(ex, ey, points[i - 2], points[i - 1], points[i], points[i + 1]) <= rSq
    ) {
      return true;
    }
  }
  return false;
}

export default function Home() {
  const deviceId = useMemo(() => getOrCreateDeviceId(), []);
  const sphereRef = useRef<SphereCanvasHandle | null>(null);

  // Authoritative + optimistic state refs
  const cellHpRef = useRef<Uint8Array>(createInitialCellHp([1, 2, 3, 4, 5]));
  const activeStampsRef = useRef<ActiveStampInfo[]>([]);
  const strokesByCellRef = useRef<Map<number, DrawStrokeItem[]>>(new Map());
  const strokeByIdRef = useRef<Map<number, DrawStrokeItem>>(new Map());
  const practiceHpRef = useRef<Uint8Array>(createInitialCellHp([1, 2, 3, 4, 5]));
  const practiceCoreHpRef = useRef<number>(60);

  const [prefs, setPrefs] = useState<SharPrefs>(() => getStoredPrefs());
  const [nickname, setNickname] = useState<string>(() => getStoredNickname());
  const [round, setRound] = useState<RoundMeta>({
    id: 0,
    status: "active",
    currentLayer: 0,
    version: 0,
    layerMaxHp: [1, 2, 3, 4, 5],
    coreHp: 60,
    coreMaxHp: 60,
    prizeText: "",
    charityName: "Charity",
    surgeRemainingMs: 0,
    surgeByNickname: null,
    simEnabled: false,
    prizeDrawStartedAt: 0,
    winner: null,
  });
  const roundRef = useRef(round);
  roundRef.current = round;

  const [layerRemaining, setLayerRemaining] = useState(SHELL_LAYERS[0].cellCount);
  const [coins, setCoins] = useState(0);
  const [gems, setGems] = useState(0);
  const [secretReveal, setSecretReveal] = useState<LastSecretReveal | null>(null);
  const [gemFlyKey, setGemFlyKey] = useState(0);
  const secretsRef = useRef<PublicSecretTile[]>([]);
  const hiddenSecretsRef = useRef<Set<number>>(new Set());
  const lastRevealAtRef = useRef(0);
  const [myTaps, setMyTaps] = useState(0);
  const [chiselCharges, setChiselCharges] = useState(0);
  const [shockwaveCharges, setShockwaveCharges] = useState(0);
  const [charityTotalPence, setCharityTotalPence] = useState(0);
  const [oddCooldownMs, setOddCooldownMs] = useState(0);

  // Targeted power-up arming state
  const [armedTool, setArmedTool] = useState<"chisel" | "shockwave" | null>(null);

  // Ink tank (100 units max, refills over 30s -> 1 unit / 300ms)
  const [inkTank, setInkTank] = useState<number>(INK_TANK_MAX);
  const inkTankRef = useRef<number>(INK_TANK_MAX);
  const inkLastTickAtRef = useRef<number>(Date.now());
  const isDrawingRef = useRef<boolean>(false);
  const [refillBusy, setRefillBusy] = useState(false);
  const recentLocalCellsRef = useRef<Map<number, number>>(new Map());

  // UI modes & sheets
  const [mode, setMode] = useState<"play" | "draw">("play");
  const [drawTool, setDrawTool] = useState<"brush" | "stamp">("brush");
  const [selectedColor, setSelectedColor] = useState(1);
  const [brushSize, setBrushSize] = useState<DrawBrushSize>(1);
  const [rotateLock, setRotateLock] = useState(false);
  const [preparedStamp, setPreparedStamp] = useState<PreparedStamp | null>(null);
  const [stampTargetCell, setStampTargetCell] = useState<number | null>(null);
  const [stampBusy, setStampBusy] = useState(false);

  const [toolsOpen, setToolsOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Network health & offline practice
  const [reconnecting, setReconnecting] = useState(false);
  const [offlinePractice, setOfflinePractice] = useState(false);
  const offlineSinceRef = useRef<number | null>(null);
  const backoffMsRef = useRef<number>(1000);

  // Core reveal cinematic
  const [showCoreCinematic, setShowCoreCinematic] = useState(false);
  const revealedRoundIdRef = useRef<number>(0);

  // Minimal floating toast
  const [toastText, setToastText] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const pushToast = useCallback((msg: string) => {
    setToastText(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastText(null), 2200);
  }, []);

  // Disarm automatically if charges run out or leaving Play mode
  useEffect(() => {
    if (armedTool === "chisel" && chiselCharges <= 0) setArmedTool(null);
    if (armedTool === "shockwave" && shockwaveCharges <= 0) setArmedTool(null);
  }, [armedTool, chiselCharges, shockwaveCharges]);

  useEffect(() => {
    if (mode !== "play" && armedTool !== null) setArmedTool(null);
    if (mode !== "draw") {
      isDrawingRef.current = false;
      soundEngine.setBrushLoopActive(false);
    }
  }, [mode, armedTool]);

  // Sync audio mute
  useEffect(() => {
    soundEngine.setMuted(!prefs.soundEnabled);
    soundEngine.setMasterVolume(0.85);
  }, [prefs.soundEnabled]);

  // Ambient layer crossfade
  useEffect(() => {
    if (!prefs.soundEnabled) return;
    const key: LayerKey | null =
      round.currentLayer < SHELL_LAYERS.length
        ? SHELL_LAYERS[round.currentLayer].key
        : round.currentLayer === 5
        ? "core"
        : null;
    soundEngine.setAmbientLayer(key);
  }, [round.currentLayer, prefs.soundEnabled]);

  // Smooth ink tank refill over 30s (1 unit / 300ms when not actively drawing)
  useEffect(() => {
    const id = window.setInterval(() => {
      const now = Date.now();
      const dt = now - inkLastTickAtRef.current;
      inkLastTickAtRef.current = now;
      if (isDrawingRef.current) return;
      if (inkTankRef.current >= INK_TANK_MAX) return;
      const gained = dt / INK_TANK_REFILL_INTERVAL_MS;
      const next = Math.min(INK_TANK_MAX, inkTankRef.current + gained);
      inkTankRef.current = next;
      setInkTank(Math.floor(next));
    }, 180);
    return () => window.clearInterval(id);
  }, []);

  // Local tap & freehand stroke batching buffers
  const stagedTapsRef = useRef<QueuedTap[]>([]);
  const stagedStrokesRef = useRef<BatchDrawStrokeInput[]>([]);
  const stagedEraseOpsRef = useRef<BatchEraseOpInput[]>([]);
  const pendingBatchesRef = useRef<PendingBatchPayload[]>(loadPendingBatches());
  const flushingRef = useRef(false);
  const localRateTimesRef = useRef<number[]>([]);
  const localLastTapAtRef = useRef<number>(0);
  const localComboRef = useRef<number>(0);
  const prevLayerRef = useRef<number>(0);

  const updatePrefs = useCallback((patch: Partial<SharPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveStoredPrefs(next);
      return next;
    });
  }, []);

  const refreshLayerRemaining = useCallback((hp: Uint8Array, layerIdx: number, coreHp: number) => {
    if (layerIdx < SHELL_LAYERS.length) {
      setLayerRemaining(countRemainingInLayer(hp, layerIdx));
    } else if (layerIdx === 5) {
      setLayerRemaining(coreHp);
    } else {
      setLayerRemaining(0);
    }
  }, []);

  const stampsWithSecrets = useCallback((): ActiveStampInfo[] => {
    const extra: ActiveStampInfo[] = secretsRef.current.map((s) => ({
      id: -200000 - s.cellIndex,
      cellIndex: s.cellIndex,
      layerIndex: s.layerIndex,
      nickname: s.finderNickname || "Secret",
      imageUrl: s.memeUrl,
    }));
    return [...activeStampsRef.current, ...extra];
  }, []);

  const rebuildStrokesByCell = useCallback(() => {
    const map = new Map<number, DrawStrokeItem[]>();
    strokeByIdRef.current.forEach((s) => {
      if (s.erased) return;
      const list = map.get(s.cellIndex);
      if (list) list.push(s);
      else map.set(s.cellIndex, [s]);
    });
    strokesByCellRef.current = map;
  }, []);

  const applyServerState = useCallback(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (data: any) => {
      if (!data?.round) return;
      const srvRound = data.round as RoundMeta;
      const sync = data.sync;

      let strokesDirty: Set<number> | "all" | null = null;

      if (sync?.mode === "snapshot" && sync.cellHpB64) {
        cellHpRef.current = base64ToUint8(sync.cellHpB64);
        strokeByIdRef.current.clear();
        if (Array.isArray(sync.drawStrokes)) {
          for (const st of sync.drawStrokes as DrawStrokeItem[]) {
            if (!st.erased) strokeByIdRef.current.set(st.id, st);
          }
        }
        rebuildStrokesByCell();
        strokesDirty = "all";
      } else if (sync?.mode === "delta") {
        if (Array.isArray(sync.hpChanges)) {
          for (const [idx, val] of sync.hpChanges as [number, number][]) {
            if (idx >= 0 && idx < TOTAL_SHELL_CELLS) cellHpRef.current[idx] = val;
          }
        }
        if (Array.isArray(sync.drawStrokeChanges) && sync.drawStrokeChanges.length > 0) {
          const dirty = new Set<number>();
          for (const st of sync.drawStrokeChanges as DrawStrokeItem[]) {
            dirty.add(st.cellIndex);
            if (st.erased) {
              strokeByIdRef.current.delete(st.id);
            } else {
              strokeByIdRef.current.set(st.id, st);
            }
          }
          rebuildStrokesByCell();
          strokesDirty = dirty;
        }
      }

      if (Array.isArray(data.activeStamps)) {
        activeStampsRef.current = data.activeStamps as ActiveStampInfo[];
      }
      if (Array.isArray(data.secrets)) {
        secretsRef.current = data.secrets as PublicSecretTile[];
      }
      if (Array.isArray(data.hiddenSecretCells)) {
        hiddenSecretsRef.current = new Set(data.hiddenSecretCells as number[]);
      }
      const reveal = data.lastSecretReveal as LastSecretReveal | null | undefined;
      if (reveal && reveal.at > lastRevealAtRef.current) {
        lastRevealAtRef.current = reveal.at;
        setSecretReveal(reveal);
        soundEngine.playUiEvent("secret_reveal");
        window.setTimeout(() => setSecretReveal(null), 2000);
      }

      // Layer collapse feedback
      if (
        prevLayerRef.current < srvRound.currentLayer &&
        prevLayerRef.current < SHELL_LAYERS.length &&
        srvRound.id === roundRef.current.id
      ) {
        const brokenIdx = prevLayerRef.current;
        sphereRef.current?.triggerLayerCollapse(brokenIdx);
        soundEngine.playCollapse(SHELL_LAYERS[brokenIdx].key);
        window.setTimeout(() => {
          soundEngine.playUiEvent("layer_revealed");
        }, 260);
        triggerHaptic([30, 40, 60], prefs.hapticsEnabled);
      }
      prevLayerRef.current = srvRound.currentLayer;

      // Core reveal cinematic
      if (
        srvRound.status === "completed" &&
        srvRound.id > 0 &&
        revealedRoundIdRef.current !== srvRound.id
      ) {
        revealedRoundIdRef.current = srvRound.id;
        setShowCoreCinematic(true);
        sphereRef.current?.triggerCoreReveal();
        soundEngine.playCoreReveal();
        triggerHaptic([50, 60, 120], prefs.hapticsEnabled);
        window.setTimeout(() => setShowCoreCinematic(false), 4000);
      }

      setRound(srvRound);
      if (typeof data.charityTotalPence === "number") {
        setCharityTotalPence(data.charityTotalPence);
      }

      if (!offlinePractice) {
        const nowTs = Date.now();
        const ignoreLocalSet = new Set<number>();
        recentLocalCellsRef.current.forEach((ts, idx) => {
          if (nowTs - ts <= 3000) ignoreLocalSet.add(idx);
          else recentLocalCellsRef.current.delete(idx);
        });
        sphereRef.current?.syncState(
          cellHpRef.current,
          srvRound.layerMaxHp,
          srvRound.currentLayer,
          srvRound.coreHp,
          srvRound.coreMaxHp,
          true,
          stampsWithSecrets(),
          ignoreLocalSet
        );
        if (strokesDirty) {
          sphereRef.current?.syncDrawStrokes(strokesByCellRef.current, strokesDirty);
        }
        refreshLayerRemaining(cellHpRef.current, srvRound.currentLayer, srvRound.coreHp);
      }

      if (data.player) {
        setNickname(data.player.nickname);
        setStoredNickname(data.player.nickname);
        const noPending =
          stagedTapsRef.current.length === 0 &&
          stagedStrokesRef.current.length === 0 &&
          stagedEraseOpsRef.current.length === 0 &&
          pendingBatchesRef.current.length === 0;

        if (noPending) {
          setMyTaps(data.player.taps);
          setCoins(data.player.coins);
          if (typeof data.player.gems === "number") {
            setGems((prev) => {
              if (data.player.gems > prev) {
                setGemFlyKey((k) => k + 1);
                soundEngine.playUiEvent("gem_collected");
              }
              return data.player.gems;
            });
          }
          localComboRef.current = data.player.combo;
          setChiselCharges(data.player.chiselCharges ?? 0);
          setShockwaveCharges(data.player.shockwaveCharges ?? 0);
          if (!isDrawingRef.current && typeof data.player.paintTank === "number") {
            inkTankRef.current = data.player.paintTank;
            setInkTank(data.player.paintTank);
          }
        } else {
          setCoins((c) => Math.max(c, data.player.coins));
          setMyTaps((t) => Math.max(t, data.player.taps));
        }

        if (typeof data.player.oddCooldownRemainingMs === "number") {
          setOddCooldownMs(data.player.oddCooldownRemainingMs);
        }
        if (Array.isArray(data.player.toasts) && data.player.toasts.length > 0) {
          pushToast(data.player.toasts[data.player.toasts.length - 1]);
        }
      }

      if (Array.isArray(data.shockwaveCells) && data.shockwaveCells.length > 0) {
        sphereRef.current?.triggerShockwave(data.shockwaveCells[0]);
      }
    },
    [offlinePractice, prefs.hapticsEnabled, pushToast, rebuildStrokesByCell, refreshLayerRemaining, stampsWithSecrets]
  );

  // Flush queued batches (idempotent, persisted in localStorage)
  const flushQueue = useCallback(async () => {
    if (flushingRef.current) return;

    if (
      stagedTapsRef.current.length > 0 ||
      stagedStrokesRef.current.length > 0 ||
      stagedEraseOpsRef.current.length > 0
    ) {
      const nextBatch: PendingBatchPayload = {
        batchId: makeBatchId(),
        roundId: roundRef.current.id || undefined,
        taps: stagedTapsRef.current.splice(0, 24),
        drawStrokes: stagedStrokesRef.current.splice(0, 16),
        eraseOps: stagedEraseOpsRef.current.splice(0, 24),
      };
      pendingBatchesRef.current.push(nextBatch);
      savePendingBatches(pendingBatchesRef.current);
    }

    if (pendingBatchesRef.current.length === 0) return;
    flushingRef.current = true;

    try {
      while (pendingBatchesRef.current.length > 0) {
        const head = pendingBatchesRef.current[0];
        const res = await fetch("/api/strata/batch", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            roundId: head.roundId ?? (roundRef.current.id || undefined),
            deviceId,
            nickname,
            batchId: head.batchId,
            sinceVersion: roundRef.current.version || undefined,
            taps: head.taps,
            drawStrokes: head.drawStrokes,
            eraseOps: head.eraseOps,
          }),
        });

        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();

        pendingBatchesRef.current.shift();
        savePendingBatches(pendingBatchesRef.current);

        offlineSinceRef.current = null;
        backoffMsRef.current = 1000;
        setReconnecting(false);
        setOfflinePractice(false);

        applyServerState(data);
      }
    } catch {
      const now = Date.now();
      if (offlineSinceRef.current === null) offlineSinceRef.current = now;
      setReconnecting(true);
      if (now - offlineSinceRef.current >= 10_000) {
        setOfflinePractice(true);
      }
      backoffMsRef.current = Math.min(8000, backoffMsRef.current * 1.5);
    } finally {
      flushingRef.current = false;
    }
  }, [applyServerState, deviceId, nickname]);

  // 700ms batch flush loop
  useEffect(() => {
    const id = window.setInterval(() => {
      void flushQueue();
    }, 700);
    return () => window.clearInterval(id);
  }, [flushQueue]);

  // ~1s HTTP polling loop with exponential backoff + jitter
  useEffect(() => {
    let cancelled = false;
    let timerId: number | null = null;

    const poll = async () => {
      if (cancelled) return;
      try {
        const params = new URLSearchParams({ deviceId, nickname });
        if (roundRef.current.id > 0) {
          params.set("roundId", String(roundRef.current.id));
          params.set("sinceVersion", String(roundRef.current.version));
        }
        const res = await fetch(`/api/strata/state?${params.toString()}`, {
          cache: "no-store",
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (cancelled) return;

        offlineSinceRef.current = null;
        backoffMsRef.current = 1000;
        setReconnecting(false);
        if (offlinePractice) {
          setOfflinePractice(false);
          pushToast("Reconnected");
        }
        applyServerState(data);
        if (pendingBatchesRef.current.length > 0) {
          void flushQueue();
        }
      } catch {
        if (cancelled) return;
        const now = Date.now();
        if (offlineSinceRef.current === null) offlineSinceRef.current = now;
        setReconnecting(true);
        if (now - offlineSinceRef.current >= 10_000 && !offlinePractice) {
          setOfflinePractice(true);
          practiceHpRef.current = new Uint8Array(cellHpRef.current);
          practiceCoreHpRef.current = Math.max(10, roundRef.current.coreHp || 60);
        }
        backoffMsRef.current = Math.min(8000, Math.round(backoffMsRef.current * 1.5));
      }

      if (!cancelled) {
        const jitter = Math.floor(Math.random() * 250);
        const delay = offlineSinceRef.current ? backoffMsRef.current + jitter : 1000 + jitter;
        timerId = window.setTimeout(poll, delay);
      }
    };

    void poll();
    return () => {
      cancelled = true;
      if (timerId) window.clearTimeout(timerId);
    };
  }, [applyServerState, deviceId, flushQueue, nickname, offlinePractice, pushToast]);

  // Combo decay timer
  useEffect(() => {
    const t = window.setInterval(() => {
      if (localComboRef.current > 0 && Date.now() - localLastTapAtRef.current > COMBO_WINDOW_MS) {
        localComboRef.current = 0;
      }
    }, 250);
    return () => window.clearInterval(t);
  }, []);

  // Freehand draw callbacks
  const handleDrawActiveChange = useCallback((active: boolean) => {
    if (active) soundEngine.unlock();
    isDrawingRef.current = active;
    soundEngine.setBrushLoopActive(active);
  }, []);

  const handleInkConsume = useCallback((amount: number) => {
    const next = Math.max(0, inkTankRef.current - amount);
    inkTankRef.current = next;
    setInkTank(Math.floor(next));
  }, []);

  const handleStrokeComplete = useCallback(
    (stroke: BatchDrawStrokeInput) => {
      if (offlinePractice || roundRef.current.status !== "active") return;
      stagedStrokesRef.current.push(stroke);
    },
    [offlinePractice]
  );

  const handleEraseStroke = useCallback(
    (op: BatchEraseOpInput) => {
      if (offlinePractice || roundRef.current.status !== "active") return;
      const cellStrokes = strokesByCellRef.current.get(op.cellIndex);
      if (cellStrokes && cellStrokes.length > 0) {
        let removedAny = false;
        const kept: DrawStrokeItem[] = [];
        for (const st of cellStrokes) {
          if (st.deviceId === deviceId && strokeHitByEraser(st.points, op.x, op.y, op.radius)) {
            removedAny = true;
            if (st.id > 0) strokeByIdRef.current.delete(st.id);
          } else {
            kept.push(st);
          }
        }
        if (removedAny) {
          if (kept.length > 0) strokesByCellRef.current.set(op.cellIndex, kept);
          else strokesByCellRef.current.delete(op.cellIndex);
          sphereRef.current?.syncDrawStrokes(strokesByCellRef.current, new Set([op.cellIndex]));
        }
      }
      stagedEraseOpsRef.current.push(op);
    },
    [deviceId, offlinePractice]
  );

  const handleRefillInk = useCallback(async () => {
    soundEngine.unlock();
    setRefillBusy(true);
    try {
      const res = await fetch("/api/strata/paint/refill", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceId }),
      });
      const data = await res.json();
      if (!data.ok) {
        pushToast(data.error || "Not enough coins");
        return;
      }
      soundEngine.playUiEvent("refuel_success");
      setCoins(data.coins);
      inkTankRef.current = data.paintTank ?? INK_TANK_MAX;
      setInkTank(inkTankRef.current);
      if (typeof data.charityTotalPence === "number") {
        setCharityTotalPence(data.charityTotalPence);
      }
      pushToast("Ink full");
    } catch {
      pushToast("Offline");
    } finally {
      setRefillBusy(false);
    }
  }, [deviceId, pushToast]);

  // Instant single-tile image stamp (no approval queue, works on ANY exposed intact tile)
  const submitSingleTileStamp = useCallback(
    async (method: "coins" | "demo_paid") => {
      if (stampTargetCell === null || !preparedStamp) return;
      soundEngine.unlock();
      setStampBusy(true);
      try {
        const res = await fetch("/api/strata/stamp", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            deviceId,
            centerCellIndex: stampTargetCell,
            previewDataUrl: preparedStamp.previewDataUrl,
            method,
          }),
        });
        const data = await res.json();
        if (!data.ok) {
          pushToast(data.error || "Could not stamp");
          return;
        }
        soundEngine.playUiEvent("stamp_placed");
        if (data.stamp) {
          const nextStamps = [
            ...activeStampsRef.current.filter((s) => s.cellIndex !== data.stamp.cellIndex),
            data.stamp as ActiveStampInfo,
          ];
          activeStampsRef.current = nextStamps;
          sphereRef.current?.syncState(
            cellHpRef.current,
            roundRef.current.layerMaxHp,
            roundRef.current.currentLayer,
            roundRef.current.coreHp,
            roundRef.current.coreMaxHp,
            false,
            activeStampsRef.current
          );
        }
        setPreparedStamp(null);
        setStampTargetCell(null);
        if (typeof data.coins === "number") setCoins(data.coins);
        if (typeof data.charityTotalPence === "number") {
          setCharityTotalPence(data.charityTotalPence);
        }
        pushToast("Stamped");
      } catch {
        pushToast("Offline");
      } finally {
        setStampBusy(false);
      }
    },
    [deviceId, preparedStamp, pushToast, stampTargetCell]
  );

  const handleStampTilePick = useCallback(
    (cellIndex: number) => {
      soundEngine.unlock();
      if (offlinePractice || roundRef.current.status !== "active") return;
      if (cellIndex >= TOTAL_SHELL_CELLS || cellHpRef.current[cellIndex] <= 0) return;
      if (!preparedStamp) {
        pushToast("Choose image first");
        return;
      }
      setStampTargetCell(cellIndex);
    },
    [offlinePractice, preparedStamp, pushToast]
  );

  // Execute Play-mode tap or targeted armed power-up on player's chosen tile
  const handleCellTap = useCallback(
    (cellIndex: number) => {
      soundEngine.unlock();
      const curRound = roundRef.current;

      // Offline practice mode
      if (offlinePractice) {
        const pHp = practiceHpRef.current;
        const pLayer = computeCurrentLayer(pHp, practiceCoreHpRef.current);
        if (cellIndex === CORE_CELL_INDEX && pLayer === 5) {
          practiceCoreHpRef.current = Math.max(0, practiceCoreHpRef.current - 1);
          soundEngine.playTap("core");
          sphereRef.current?.triggerTapImpact(CORE_CELL_INDEX, 5);
          if (practiceCoreHpRef.current === 0) {
            practiceHpRef.current = createInitialCellHp([1, 2, 3, 4, 5]);
            practiceCoreHpRef.current = 60;
          }
        } else if (cellIndex < TOTAL_SHELL_CELLS && pHp[cellIndex] > 0) {
          const lDef = getLayerForCell(cellIndex);
          pHp[cellIndex] = Math.max(0, pHp[cellIndex] - 1);
          if (pHp[cellIndex] === 0) {
            soundEngine.playBreak(lDef.key);
            sphereRef.current?.triggerBreakEffect(cellIndex, lDef.index);
          } else {
            soundEngine.playTap(lDef.key);
            sphereRef.current?.triggerTapImpact(cellIndex, lDef.index);
          }
        }
        const nextLayer = computeCurrentLayer(pHp, practiceCoreHpRef.current);
        sphereRef.current?.syncState(
          pHp,
          [1, 2, 3, 4, 5],
          nextLayer,
          practiceCoreHpRef.current,
          60,
          false,
          []
        );
        refreshLayerRemaining(pHp, nextLayer, practiceCoreHpRef.current);
        triggerHaptic(10, prefs.hapticsEnabled);
        return;
      }

      if (curRound.status !== "active") {
        pushToast(
          curRound.status === "waiting"
            ? "Waiting to start"
            : curRound.status === "paused"
            ? "Paused"
            : "Round complete"
        );
        return;
      }

      if (cellIndex < TOTAL_SHELL_CELLS) {
        const tappedLayer = getLayerForCell(cellIndex);
        if (tappedLayer.index !== curRound.currentLayer) {
          soundEngine.playUiEvent("locked_tap");
          sphereRef.current?.triggerTapImpact(cellIndex, tappedLayer.index);
          triggerHaptic(6, prefs.hapticsEnabled);
          return;
        }
      }

      const now = Date.now();
      localRateTimesRef.current = localRateTimesRef.current.filter((t) => now - t < 1000);
      if (localRateTimesRef.current.length >= MAX_TAPS_PER_SECOND) return;
      localRateTimesRef.current.push(now);

      // Optimistic combo & coin update
      if (now - localLastTapAtRef.current <= COMBO_WINDOW_MS) {
        localComboRef.current += 1;
      } else {
        localComboRef.current = 1;
      }
      localLastTapAtRef.current = now;
      setMyTaps((t) => {
        const next = t + 1;
        if (next % 5 === 0) setCoins((c) => c + 1);
        return next;
      });
      const milestone = COMBO_MILESTONES[localComboRef.current];
      if (milestone) {
        setCoins((c) => c + milestone);
        pushToast(`+${milestone} coins`);
      }

      const surgeLive = curRound.surgeRemainingMs > 0;
      const useChisel = armedTool === "chisel" && chiselCharges > 0;
      const useShockwave = armedTool === "shockwave" && shockwaveCharges > 0;

      if (useChisel) {
        setChiselCharges((c) => Math.max(0, c - 1));
        soundEngine.playUiEvent("sweep_activate");
      } else if (useShockwave) {
        setShockwaveCharges((c) => Math.max(0, c - 1));
        setArmedTool(null); // one use -> disarm immediately
        soundEngine.playUiEvent("blast_hit");
      }

      if (cellIndex === CORE_CELL_INDEX && curRound.currentLayer === 5) {
        const step = useShockwave ? 7 : useChisel || surgeLive ? 4 : 1;
        const nextCoreHp = Math.max(0, curRound.coreHp - step);
        setRound((r) => ({ ...r, coreHp: nextCoreHp }));
        sphereRef.current?.triggerTapImpact(CORE_CELL_INDEX, 5);
        if (!useChisel && !useShockwave) soundEngine.playTap("core");
        triggerHaptic(useShockwave ? [18, 25, 22] : 14, prefs.hapticsEnabled);
      } else if (cellIndex < TOTAL_SHELL_CELLS && cellHpRef.current[cellIndex] > 0) {
        const lDef = getLayerForCell(cellIndex);
        let targetCells = [cellIndex];
        let instantBreak = surgeLive || useChisel || useShockwave;

        if (useShockwave) {
          targetCells = getNearestCellsInLayer(cellIndex, SHOCKWAVE_BREAK_COUNT).filter(
            (c) => cellHpRef.current[c] > 0
          );
          sphereRef.current?.triggerShockwave(cellIndex);
        }

        let anyBroke = false;
        for (const cIdx of targetCells) {
          recentLocalCellsRef.current.set(cIdx, now);
          const isHiddenSecret = hiddenSecretsRef.current.has(cIdx);
          const knownSecret = secretsRef.current.find((s) => s.cellIndex === cIdx);
          if (isHiddenSecret && !instantBreak) {
            hiddenSecretsRef.current.delete(cIdx);
            soundEngine.playUiEvent("secret_reveal");
            sphereRef.current?.triggerTapImpact(cIdx, lDef.index);
            continue;
          }
          if (knownSecret && !instantBreak && knownSecret.extraHits + 1 < 3) {
            knownSecret.extraHits += 1;
            sphereRef.current?.triggerTapImpact(cIdx, lDef.index);
            continue;
          }
          const nextHp = instantBreak ? 0 : Math.max(0, cellHpRef.current[cIdx] - 1);
          cellHpRef.current[cIdx] = nextHp;
          if (nextHp === 0) {
            anyBroke = true;
            strokesByCellRef.current.delete(cIdx);
            sphereRef.current?.triggerBreakEffect(cIdx, lDef.index);
          } else {
            sphereRef.current?.triggerTapImpact(cIdx, lDef.index);
          }
        }

        if (anyBroke) {
          soundEngine.playBreak(lDef.key);
          triggerHaptic(18, prefs.hapticsEnabled);
        } else {
          soundEngine.playTap(lDef.key);
          triggerHaptic(8, prefs.hapticsEnabled);
        }

        const nextLayer = computeCurrentLayer(cellHpRef.current, curRound.coreHp);
        sphereRef.current?.syncState(
          cellHpRef.current,
          curRound.layerMaxHp,
          nextLayer,
          curRound.coreHp,
          curRound.coreMaxHp,
          false,
          stampsWithSecrets()
        );
        refreshLayerRemaining(cellHpRef.current, nextLayer, curRound.coreHp);
      }

      stagedTapsRef.current.push({
        cellIndex,
        ts: now,
        useChisel,
        useShockwave,
      });
    },
    [
      armedTool,
      chiselCharges,
      offlinePractice,
      prefs.hapticsEnabled,
      pushToast,
      refreshLayerRemaining,
      shockwaveCharges,
      stampsWithSecrets,
    ]
  );

  const toggleArmTool = (tool: "chisel" | "shockwave") => {
    soundEngine.unlock();
    soundEngine.playUiEvent("ui_tick");
    if (mode !== "play") setMode("play");
    setArmedTool((prev) => (prev === tool ? null : tool));
  };

  const currentLayerDef =
    round.currentLayer < SHELL_LAYERS.length
      ? SHELL_LAYERS[round.currentLayer]
      : CORE_LAYER;

  const layerTotal =
    round.currentLayer < SHELL_LAYERS.length
      ? SHELL_LAYERS[round.currentLayer].cellCount
      : Math.max(1, round.coreMaxHp);
  const progressPct = Math.max(
    0,
    Math.min(100, Math.round(((layerTotal - layerRemaining) / layerTotal) * 100))
  );

  const hasQuickPowerups = chiselCharges > 0 || shockwaveCharges > 0;
  const anyModalOpen = toolsOpen || profileOpen || settingsOpen || stampTargetCell !== null;
  const interactionMode: "play" | "draw" | "stamp" =
    mode === "play" ? "play" : drawTool === "stamp" ? "stamp" : "draw";
  const surgeSecs = Math.ceil(round.surgeRemainingMs / 1000);

  return (
    <div className="flex flex-col w-full h-[100dvh] overflow-hidden select-none bg-[#060910]">
      {/* TOP BAR: Single compact row, reserved height, NEVER overlaps sphere */}
      <header className="shrink-0 z-20 w-full max-w-xl mx-auto px-3 pt-2.5 pb-1.5">
        <div className="flex items-center justify-between gap-2">
          {/* 1. Player name pill */}
          <button
            type="button"
            onClick={() => setProfileOpen(true)}
            className="min-h-[40px] px-2.5 rounded-full strata-glass flex items-center gap-1.5 text-xs text-slate-200 hover:bg-white/10 transition max-w-[118px] shrink-0"
          >
            <User className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span className="truncate font-medium">{nickname}</span>
          </button>

          {/* 2. Layer name with tiles-left bar */}
          <div className="flex-1 min-w-0 max-w-[175px] flex flex-col justify-center px-1">
            <div className="flex items-center justify-between gap-1.5 text-[11px] leading-none mb-1.5">
              <span className="flex items-center gap-1.5 font-medium text-white truncate">
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: currentLayerDef.accentHex }}
                />
                {round.currentLayer === 6 ? "Core" : currentLayerDef.name}
              </span>
              <span className="text-slate-400 tabular-nums shrink-0">{layerRemaining}</span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${progressPct}%`,
                  backgroundColor: currentLayerDef.accentHex,
                }}
              />
            </div>
          </div>

          {/* 3. Coins + 4. Sound toggle */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                soundEngine.unlock();
                setToolsOpen(true);
              }}
              aria-label="Coins"
              className="min-h-[40px] px-2.5 rounded-full strata-glass flex items-center gap-1 text-xs font-medium text-amber-300 tabular-nums hover:bg-white/10 transition"
            >
              <Coins className="w-3.5 h-3.5" />
              {coins}
            </button>
            <div
              className="min-h-[40px] px-2.5 rounded-full strata-glass flex items-center gap-1 text-xs font-medium text-white tabular-nums"
              aria-label="Gems"
            >
              <Diamond className="w-3.5 h-3.5 text-[#D71921]" />
              {gems}
            </div>

            <button
              type="button"
              onClick={() => {
                soundEngine.unlock();
                updatePrefs({ soundEnabled: !prefs.soundEnabled });
              }}
              aria-label={prefs.soundEnabled ? "Mute" : "Sound"}
              className="min-w-[40px] min-h-[40px] rounded-full strata-glass flex items-center justify-center text-slate-300 hover:text-white transition"
            >
              {prefs.soundEnabled ? (
                <Volume2 className="w-4 h-4" />
              ) : (
                <VolumeX className="w-4 h-4 text-slate-500" />
              )}
            </button>
          </div>
        </div>
      </header>

      {/* FREE SPACE: Sphere fits into exact remaining area between top bar and bottom bar */}
      <main className="relative flex-1 min-h-0 w-full overflow-hidden">
        <SphereCanvas
          ref={sphereRef}
          interactionMode={interactionMode}
          rotateLock={rotateLock}
          armedTool={armedTool}
          drawColorIdx={selectedColor}
          drawBrushSize={brushSize}
          myDeviceId={deviceId}
          getRemainingInk={() => inkTankRef.current}
          onInkConsume={handleInkConsume}
          onDrawActiveChange={handleDrawActiveChange}
          onStrokeComplete={handleStrokeComplete}
          onEraseStroke={handleEraseStroke}
          onCellTap={handleCellTap}
          onStampTilePick={handleStampTilePick}
          interactive={!anyModalOpen}
          reducedMotion={prefs.reducedMotion}
          surgeActive={round.surgeRemainingMs > 0}
          finalStretch={round.currentLayer === 5}
        />

        {/* Minimal transient pills only when active */}
        {(reconnecting || offlinePractice || round.surgeRemainingMs > 0) && (
          <div className="pointer-events-none absolute top-2 inset-x-0 z-10 flex flex-wrap items-center justify-center gap-1.5 px-3">
            {offlinePractice ? (
              <div className="rounded-full bg-slate-900/90 border border-amber-400/35 px-3 py-1 text-xs text-amber-200 flex items-center gap-1.5">
                <WifiOff className="w-3.5 h-3.5" />
                Offline
              </div>
            ) : reconnecting ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 border border-amber-400/30 px-2.5 py-1 text-[11px] text-amber-200">
                <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
                Reconnecting
              </span>
            ) : null}

            {round.surgeRemainingMs > 0 && (
              <div className="rounded-full bg-amber-400/20 border border-amber-300/40 px-3 py-1 text-xs text-amber-200 font-medium flex items-center gap-1.5 tabular-nums">
                <Zap className="w-3.5 h-3.5" />
                Surge · {surgeSecs}s
              </div>
            )}
          </div>
        )}

        {/* Floating Toast */}
        {secretReveal && (
          <div className="pointer-events-none absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 bg-black/55">
            <img
              src={secretReveal.memeUrl}
              alt=""
              className="w-40 h-40 object-cover rounded-2xl border border-white"
            />
            <p className="text-sm text-white">{secretReveal.finderNickname} found a secret</p>
          </div>
        )}

        {gemFlyKey > 0 && (
          <div
            key={gemFlyKey}
            className="pointer-events-none absolute left-1/2 top-1/2 z-30 gem-fly"
          >
            <Diamond className="w-8 h-8 text-[#D71921]" />
          </div>
        )}

        {toastText && (
          <div className="pointer-events-none absolute top-3 inset-x-0 z-20 flex justify-center px-4">
            <div className="rounded-full bg-white text-slate-950 px-3.5 py-1.5 text-xs font-medium shadow-lg">
              {toastText}
            </div>
          </div>
        )}
      </main>

      {/* BOTTOM BAR: Reserved height, NEVER overlaps sphere */}
      <footer className="shrink-0 z-20 w-full max-w-xl mx-auto px-3 pt-1.5 pb-2.5 flex flex-col gap-2">
        {mode === "draw" && (
          <GraffitiDrawer
            tool={drawTool}
            onToolChange={setDrawTool}
            selectedColor={selectedColor}
            onSelectColor={setSelectedColor}
            brushSize={brushSize}
            onBrushSizeChange={setBrushSize}
            rotateLock={rotateLock}
            onToggleRotateLock={() => setRotateLock((v) => !v)}
            inkTank={inkTank}
            coins={coins}
            refillBusy={refillBusy}
            onRefillInk={() => void handleRefillInk()}
            preparedStamp={preparedStamp}
            onStampPrepared={setPreparedStamp}
            onToast={pushToast}
          />
        )}

        {/* Targeted owned power-up arm/disarm buttons */}
        {hasQuickPowerups && (
          <div className="flex items-center justify-center gap-2">
            {chiselCharges > 0 && (
              <button
                type="button"
                onClick={() => toggleArmTool("chisel")}
                className={`min-h-[42px] px-4 rounded-full text-xs font-medium flex items-center gap-1.5 shadow-lg backdrop-blur-md transition tabular-nums border ${
                  armedTool === "chisel"
                    ? "bg-sky-400 text-slate-950 border-sky-200 ring-2 ring-sky-300/70 shadow-sky-400/35"
                    : "bg-sky-400/15 hover:bg-sky-400/25 border-sky-300/40 text-sky-100"
                }`}
              >
                <Hammer className="w-3.5 h-3.5" />
                <span>Chisel</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                    armedTool === "chisel"
                      ? "bg-slate-950 text-sky-300"
                      : "bg-sky-300 text-slate-950"
                  }`}
                >
                  {chiselCharges}
                </span>
              </button>
            )}
            {shockwaveCharges > 0 && (
              <button
                type="button"
                onClick={() => toggleArmTool("shockwave")}
                className={`min-h-[42px] px-4 rounded-full text-xs font-medium flex items-center gap-1.5 shadow-lg backdrop-blur-md transition tabular-nums border ${
                  armedTool === "shockwave"
                    ? "bg-amber-400 text-slate-950 border-amber-200 ring-2 ring-amber-300/70 shadow-amber-400/35"
                    : "bg-amber-400/15 hover:bg-amber-400/25 border-amber-300/40 text-amber-100"
                }`}
              >
                <Waves className="w-3.5 h-3.5" />
                <span>Shockwave</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                    armedTool === "shockwave"
                      ? "bg-slate-950 text-amber-300"
                      : "bg-amber-300 text-slate-950"
                  }`}
                >
                  {shockwaveCharges}
                </span>
              </button>
            )}
          </div>
        )}

        <div className="flex items-center justify-between gap-2">
          {/* Play / Draw Toggle */}
          <div className="flex items-center rounded-2xl strata-glass p-1">
            <button
              type="button"
              onClick={() => setMode("play")}
              className={`min-h-[44px] px-4 rounded-xl text-xs font-medium flex items-center gap-1.5 transition ${
                mode === "play"
                  ? "bg-white text-slate-950 shadow-sm"
                  : "text-slate-300 hover:text-white"
              }`}
            >
              <Sparkles className="w-4 h-4" />
              Play
            </button>
            <button
              type="button"
              onClick={() => setMode("draw")}
              className={`min-h-[44px] px-4 rounded-xl text-xs font-medium flex items-center gap-1.5 transition ${
                mode === "draw"
                  ? "bg-white text-slate-950 shadow-sm"
                  : "text-slate-300 hover:text-white"
              }`}
            >
              <Paintbrush className="w-4 h-4" />
              Draw
            </button>
          </div>

          {/* Tools Button */}
          <button
            type="button"
            onClick={() => {
              soundEngine.unlock();
              setToolsOpen(true);
            }}
            className="flex-1 min-h-[52px] rounded-2xl strata-glass border-amber-400/25 hover:bg-white/10 px-4 flex items-center justify-center gap-2 text-sm font-medium text-white transition"
          >
            <Wrench className="w-4 h-4 text-amber-300" />
            Tools
          </button>
        </div>
      </footer>

      {/* Instant Single-Tile Stamp Modal */}
      {stampTargetCell !== null && preparedStamp && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs">
          <div className="w-full max-w-xs rounded-3xl strata-glass border border-white/15 p-5 shadow-2xl">
            <div className="flex items-center gap-3.5 mb-4">
              <div
                className="w-14 h-14 bg-white/10 p-0.5 shrink-0 flex items-center justify-center"
                style={HEX_CLIP_STYLE}
              >
                <img
                  src={preparedStamp.previewDataUrl}
                  alt="Stamp preview"
                  className="w-full h-full object-cover"
                  style={HEX_CLIP_STYLE}
                />
              </div>
              <h3 className="text-base font-medium text-white">Place stamp</h3>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={stampBusy || coins < STAMP_COIN_COST}
                onClick={() => void submitSingleTileStamp("coins")}
                className="min-h-[46px] rounded-xl bg-white/10 hover:bg-white/15 text-white text-sm font-medium disabled:opacity-40 flex items-center justify-center gap-1.5 tabular-nums"
              >
                <Coins className="w-4 h-4 text-amber-300" />
                {STAMP_COIN_COST}
              </button>
              <button
                type="button"
                disabled={stampBusy}
                onClick={() => void submitSingleTileStamp("demo_paid")}
                className="min-h-[46px] rounded-xl bg-amber-400/20 hover:bg-amber-400/30 border border-amber-400/35 text-amber-200 text-sm font-medium flex items-center justify-center tabular-nums"
              >
                {formatGbp(STAMP_PRICE_PENCE)}
              </button>
            </div>

            <button
              type="button"
              onClick={() => setStampTargetCell(null)}
              className="mt-2.5 w-full min-h-[40px] rounded-xl bg-white/5 hover:bg-white/10 text-xs text-slate-300"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Modals & Sheets */}
      <WorkshopSheet
        open={toolsOpen}
        onClose={() => setToolsOpen(false)}
        deviceId={deviceId}
        coins={coins}
        chiselCharges={chiselCharges}
        shockwaveCharges={shockwaveCharges}
        charityTotalPence={charityTotalPence}
        charityName={round.charityName}
        oddCooldownRemainingMs={oddCooldownMs}
        onStateChanged={(patch) => {
          if (patch.coins !== undefined) setCoins(patch.coins);
          if (patch.chiselCharges !== undefined) setChiselCharges(patch.chiselCharges);
          if (patch.shockwaveCharges !== undefined) setShockwaveCharges(patch.shockwaveCharges);
          if (patch.charityTotalPence !== undefined) setCharityTotalPence(patch.charityTotalPence);
          if (patch.surgeRemainingMs !== undefined) {
            setRound((r) => ({ ...r, surgeRemainingMs: patch.surgeRemainingMs! }));
          }
        }}
        onToast={pushToast}
      />

      <ProfileModal
        open={profileOpen}
        onClose={() => setProfileOpen(false)}
        deviceId={deviceId}
        nickname={nickname}
        onNicknameUpdated={(nick) => {
          setNickname(nick);
          setStoredNickname(nick);
        }}
        onOpenSettings={() => {
          setProfileOpen(false);
          setSettingsOpen(true);
        }}
        onToast={pushToast}
      />

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        prefs={prefs}
        onUpdatePrefs={updatePrefs}
      />

      <CoreRevealOverlay
        showCinematic={showCoreCinematic}
        winner={round.winner}
        prizeText={round.prizeText}
        myTaps={myTaps}
        myGems={gems}
        prizeDrawStartedAt={round.prizeDrawStartedAt}
        deviceId={deviceId}
        onChoiceSaved={(choice) =>
          setRound((r) =>
            r.winner ? { ...r, winner: { ...r.winner, prizeChoice: choice } } : r
          )
        }
        onToast={pushToast}
      />
    </div>
  );
}
