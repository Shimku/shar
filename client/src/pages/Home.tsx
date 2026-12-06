import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  COMBO_MILESTONES,
  COMBO_WINDOW_MS,
  CORE_CELL_INDEX,
  CORE_LAYER,
  INK_TANK_MAX,
  PLAYER_POLL_MS,
  INK_TANK_REFILL_INTERVAL_MS,
  MAX_TAPS_PER_SECOND,
  SWEEP_DURATION_MS,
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
  HelpCircle,
  Paintbrush,
  User,
  Volume2,
  VolumeX,
  WifiOff,
  Wrench,
  X,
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
import { startSyncLoop } from "@/strata/syncLoop";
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
  const [howToOpen, setHowToOpen] = useState(false);
  const [sweepUntil, setSweepUntil] = useState(0);
  const sweepUntilRef = useRef(0);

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
    if (armedTool === "chisel" && chiselCharges <= 0 && sweepUntilRef.current <= Date.now()) {
      setArmedTool(null);
    }
    if (armedTool === "shockwave" && shockwaveCharges <= 0) setArmedTool(null);
  }, [armedTool, chiselCharges, shockwaveCharges]);

  useEffect(() => {
    if (sweepUntil <= 0) return;
    const left = sweepUntil - Date.now();
    if (left <= 0) {
      sweepUntilRef.current = 0;
      setSweepUntil(0);
      if (mode === "play") setRotateLock(false);
      return;
    }
    const t = window.setTimeout(() => {
      sweepUntilRef.current = 0;
      setSweepUntil(0);
      if (mode === "play") setRotateLock(false);
    }, left);
    return () => window.clearTimeout(t);
  }, [sweepUntil, mode]);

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
      setInkTank(next);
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

      const startedAt =
        Number(srvRound.prizeDrawStartedAt || 0) ||
        Number(
          (srvRound as { prizeDraw?: { startedAt?: number } }).prizeDraw?.startedAt || 0
        );
      if (startedAt > 0 && roundRef.current.prizeDrawStartedAt === 0) {
        soundEngine.playUiEvent("prize_draw");
      }
      setRound({ ...srvRound, prizeDrawStartedAt: startedAt });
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

  const seenRemoteTapsRef = useRef<Set<string>>(new Set());

  const applyRecentTaps = useCallback(
    (taps: { cellIndex: number; deviceId: string; ts: number }[] | undefined) => {
      if (!Array.isArray(taps) || taps.length === 0) return;
      const now = Date.now();
      for (const tap of taps) {
        if (tap.deviceId === deviceId) continue;
        if (now - tap.ts > 2500) continue;
        const key = `${tap.deviceId}:${tap.ts}:${tap.cellIndex}`;
        if (seenRemoteTapsRef.current.has(key)) continue;
        seenRemoteTapsRef.current.add(key);
        if (tap.cellIndex >= 0 && tap.cellIndex < TOTAL_SHELL_CELLS) {
          const layer = getLayerForCell(tap.cellIndex);
          sphereRef.current?.triggerTapImpact(tap.cellIndex, layer.index);
        }
      }
      if (seenRemoteTapsRef.current.size > 80) {
        seenRemoteTapsRef.current = new Set(Array.from(seenRemoteTapsRef.current).slice(-40));
      }
    },
    [deviceId]
  );

  // Flush queued batches (idempotent, persisted in localStorage)
  const flushQueue = useCallback(async () => {
    if (flushingRef.current) return false;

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

    if (pendingBatchesRef.current.length === 0) return false;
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
        applyRecentTaps(data.recentTaps);
      }
      return true;
    } catch (err) {
      const now = Date.now();
      if (offlineSinceRef.current === null) offlineSinceRef.current = now;
      setReconnecting(true);
      if (now - offlineSinceRef.current >= 10_000) {
        setOfflinePractice(true);
      }
      backoffMsRef.current = Math.min(8000, backoffMsRef.current * 1.5);
      throw err;
    } finally {
      flushingRef.current = false;
    }
  }, [applyRecentTaps, applyServerState, deviceId, nickname]);

  // 400ms poll: batch taps when pending, otherwise GET state. Never overlaps.
  useEffect(() => {
    return startSyncLoop({
      intervalMs: PLAYER_POLL_MS,
      pauseWhenHidden: true,
      tick: async () => {
        const hadWork =
          stagedTapsRef.current.length > 0 ||
          stagedStrokesRef.current.length > 0 ||
          stagedEraseOpsRef.current.length > 0 ||
          pendingBatchesRef.current.length > 0;
        if (hadWork) {
          await flushQueue();
          return;
        }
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

        offlineSinceRef.current = null;
        backoffMsRef.current = 1000;
        if (offlinePractice) {
          setOfflinePractice(false);
          pushToast("Reconnected");
        }
        applyServerState(data);
        applyRecentTaps(data.recentTaps);
      },
      onStatus: (status) => {
        setReconnecting(status === "reconnecting");
        if (status === "reconnecting") {
          const now = Date.now();
          if (offlineSinceRef.current === null) offlineSinceRef.current = now;
          if (now - offlineSinceRef.current >= 10_000 && !offlinePractice) {
            setOfflinePractice(true);
            practiceHpRef.current = new Uint8Array(cellHpRef.current);
            practiceCoreHpRef.current = Math.max(10, roundRef.current.coreHp || 60);
          }
        } else {
          offlineSinceRef.current = null;
        }
      },
    });
  }, [
    applyRecentTaps,
    applyServerState,
    deviceId,
    flushQueue,
    nickname,
    offlinePractice,
    pushToast,
  ]);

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
    setInkTank(next);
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
      const sweepLive = sweepUntilRef.current > now;
      const useChisel =
        armedTool === "chisel" && (sweepLive || chiselCharges > 0);
      const useShockwave = armedTool === "shockwave" && shockwaveCharges > 0;

      if (useChisel) {
        if (!sweepLive) {
          setChiselCharges((c) => Math.max(0, c - 1));
          sweepUntilRef.current = now + SWEEP_DURATION_MS;
          setSweepUntil(sweepUntilRef.current);
          setRotateLock(true);
          soundEngine.playUiEvent("sweep_activate");
        }
      } else if (useShockwave) {
        setShockwaveCharges((c) => Math.max(0, c - 1));
        setArmedTool(null);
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
        } else if (surgeLive && !useChisel) {
          targetCells = getNearestCellsInLayer(cellIndex, 3).filter(
            (c) => cellHpRef.current[c] > 0
          );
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

  useEffect(() => {
    if (sweepUntil <= Date.now()) return;
    const id = window.setInterval(() => {
      if (sweepUntilRef.current <= Date.now()) {
        setSweepUntil(0);
      } else {
        setSweepUntil(sweepUntilRef.current);
      }
    }, 100);
    return () => window.clearInterval(id);
  }, [sweepUntil]);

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

  const hasQuickPowerups = chiselCharges > 0 || shockwaveCharges > 0 || sweepUntil > Date.now();
  const anyModalOpen =
    toolsOpen || profileOpen || settingsOpen || stampTargetCell !== null || howToOpen;
  const interactionMode: "play" | "draw" | "stamp" =
    mode === "play" ? "play" : drawTool === "stamp" ? "stamp" : "draw";
  const surgeSecs = Math.ceil(round.surgeRemainingMs / 1000);
  const sweepSecs = Math.max(0, Math.ceil((sweepUntil - Date.now()) / 1000));
  const sweepActiveNow = sweepUntil > Date.now();

  return (
    <div className="flex flex-col w-full h-[100dvh] overflow-hidden select-none bg-black text-white font-grotesk">
      <header className="shrink-0 z-20 w-full max-w-xl mx-auto px-3 pt-2 pb-1">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setProfileOpen(true)}
            className="min-h-[36px] px-3 shar-pill flex items-center gap-1.5 text-xs max-w-[120px] shrink-0"
          >
            <User className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{nickname}</span>
          </button>

          <div className="flex-1 min-w-0 flex flex-col items-center justify-center px-1">
            <p className="font-doto text-sm tracking-wide uppercase leading-none">
              {round.currentLayer === 6 ? "Core" : currentLayerDef.name}
            </p>
            <p className="font-doto text-xs text-neutral-400 leading-none mt-1">
              {layerRemaining} left
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                soundEngine.unlock();
                setToolsOpen(true);
              }}
              aria-label="Coins"
              className="min-h-[36px] px-3 shar-pill flex items-center gap-1 text-xs"
            >
              <Coins className="w-3.5 h-3.5" />
              <span className="font-doto">{coins}</span>
            </button>
            <button
              type="button"
              onClick={() => setHowToOpen(true)}
              aria-label="How to play"
              className="min-w-[36px] min-h-[36px] shar-pill flex items-center justify-center"
            >
              <HelpCircle className="w-4 h-4" />
            </button>
            <div
              className="min-h-[36px] px-3 shar-pill flex items-center gap-1 text-xs"
              aria-label="Gems"
            >
              <Diamond className="w-3.5 h-3.5 text-[#D71921]" />
              <span className="font-doto">{gems}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                soundEngine.unlock();
                updatePrefs({ soundEnabled: !prefs.soundEnabled });
              }}
              aria-label={prefs.soundEnabled ? "Mute" : "Sound"}
              className="min-w-[36px] min-h-[36px] shar-pill flex items-center justify-center"
            >
              {prefs.soundEnabled ? (
                <Volume2 className="w-4 h-4" />
              ) : (
                <VolumeX className="w-4 h-4 text-neutral-500" />
              )}
            </button>
          </div>
        </div>
      </header>

      {/* FREE SPACE: Sphere fits into exact remaining area between top bar and bottom bar */}
      <main className="relative flex-1 min-h-0 w-full overflow-hidden touch-none">
        <SphereCanvas
          ref={sphereRef}
          interactionMode={interactionMode}
          rotateLock={rotateLock || sweepActiveNow}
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

        {round.surgeRemainingMs > 0 && <div className="shar-surge-edge" />}

        {(reconnecting || offlinePractice || round.surgeRemainingMs > 0 || sweepActiveNow) && (
          <div className="pointer-events-none absolute top-2 inset-x-0 z-10 flex flex-wrap items-center justify-center gap-1.5 px-3">
            {offlinePractice ? (
              <div className="shar-pill px-3 py-1 text-xs flex items-center gap-1.5">
                <WifiOff className="w-3.5 h-3.5" />
                Offline
              </div>
            ) : reconnecting ? (
              <span className="shar-pill px-3 py-1 text-xs">Reconnecting</span>
            ) : null}

            {round.surgeRemainingMs > 0 && (
              <div className="rounded-full border border-[#D71921] px-3 py-1 text-xs text-[#D71921] font-doto">
                Surge {surgeSecs}s
              </div>
            )}
            {sweepActiveNow && (
              <div className="shar-pill px-3 py-1 text-xs font-doto">Sweep {sweepSecs}s</div>
            )}
          </div>
        )}

        {secretReveal && (
          <div className="pointer-events-none absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 bg-black/70">
            <img
              src={secretReveal.memeUrl}
              alt=""
              className="w-40 h-40 object-cover rounded-2xl border border-white"
            />
            <p className="font-doto text-sm">{secretReveal.finderNickname} found a secret</p>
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
            <div className="rounded-full bg-white text-black px-3.5 py-1.5 text-xs">
              {toastText}
            </div>
          </div>
        )}
      </main>

      {/* BOTTOM BAR: Reserved height, NEVER overlaps sphere */}
      <footer className="shrink-0 z-20 w-full max-w-xl mx-auto px-3 pt-1.5 pb-2.5 flex flex-col gap-2">
        <div
          className={mode === "draw" ? "" : "invisible pointer-events-none"}
          aria-hidden={mode !== "draw"}
        >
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
        </div>

        {hasQuickPowerups && (
          <div className="flex items-center justify-center gap-2">
            {(chiselCharges > 0 || sweepActiveNow) && (
              <button
                type="button"
                onClick={() => toggleArmTool("chisel")}
                className={`min-h-[36px] px-4 text-xs flex items-center gap-1.5 font-doto ${
                  armedTool === "chisel" ? "shar-pill-on" : "shar-pill"
                }`}
              >
                Sweep
                <span>{sweepActiveNow ? `${sweepSecs}s` : chiselCharges}</span>
              </button>
            )}
            {shockwaveCharges > 0 && (
              <button
                type="button"
                onClick={() => toggleArmTool("shockwave")}
                className={`min-h-[36px] px-4 text-xs flex items-center gap-1.5 font-doto ${
                  armedTool === "shockwave" ? "shar-pill-on" : "shar-pill"
                }`}
              >
                Blast
                <span>{shockwaveCharges}</span>
              </button>
            )}
          </div>
        )}

        <div className="flex items-center gap-2">
          <div className="flex items-center shar-pill p-0.5">
            <button
              type="button"
              onClick={() => setMode("play")}
              className={`min-h-[36px] px-4 rounded-full text-xs ${
                mode === "play" ? "bg-white text-black" : "text-white"
              }`}
            >
              Play
            </button>
            <button
              type="button"
              onClick={() => setMode("draw")}
              className={`min-h-[36px] px-4 rounded-full text-xs flex items-center gap-1.5 ${
                mode === "draw" ? "bg-white text-black" : "text-white"
              }`}
            >
              <Paintbrush className="w-3.5 h-3.5" />
              Draw
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              soundEngine.unlock();
              setToolsOpen(true);
            }}
            className="flex-1 min-h-[40px] shar-pill px-4 flex items-center justify-center gap-2 text-sm"
          >
            <Wrench className="w-4 h-4" />
            Tools
          </button>
        </div>
      </footer>

      {/* Instant Single-Tile Stamp Modal */}
      {stampTargetCell !== null && preparedStamp && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
          <div className="w-full max-w-xs shar-panel rounded-2xl p-5">
            <div className="flex items-center gap-3.5 mb-4">
              <div
                className="w-14 h-14 border border-white p-0.5 shrink-0 flex items-center justify-center"
                style={HEX_CLIP_STYLE}
              >
                <img
                  src={preparedStamp.previewDataUrl}
                  alt="Stamp preview"
                  className="w-full h-full object-cover"
                  style={HEX_CLIP_STYLE}
                />
              </div>
              <h3 className="text-base">Place stamp</h3>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={stampBusy || coins < STAMP_COIN_COST}
                onClick={() => void submitSingleTileStamp("coins")}
                className="min-h-[44px] shar-pill text-sm disabled:opacity-40 flex items-center justify-center gap-1.5 font-doto"
              >
                <Coins className="w-4 h-4" />
                {STAMP_COIN_COST}
              </button>
              <button
                type="button"
                disabled={stampBusy}
                onClick={() => void submitSingleTileStamp("demo_paid")}
                className="min-h-[44px] shar-pill text-sm flex flex-col items-center justify-center font-doto"
              >
                <span>{formatGbp(STAMP_PRICE_PENCE)}</span>
                <span className="text-[10px] text-neutral-400 font-grotesk">
                  {formatGbp(Math.round(STAMP_PRICE_PENCE * 0.3))} to charity
                </span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setStampTargetCell(null)}
              className="mt-2.5 w-full min-h-[40px] text-xs text-neutral-400"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {howToOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
          <div className="w-full max-w-sm shar-panel rounded-2xl p-6 relative">
            <button
              type="button"
              onClick={() => setHowToOpen(false)}
              aria-label="Close"
              className="absolute top-3 right-3 min-w-[36px] min-h-[36px] flex items-center justify-center"
            >
              <X className="w-5 h-5" />
            </button>
            <h2 className="font-doto text-xl tracking-wide">How to play</h2>
            <div className="mt-4 space-y-2 text-sm text-neutral-200">
              <p>Tap to break.</p>
              <p>Reach the core.</p>
              <p>Find secret tiles for gems.</p>
              <p>Gems are prize tickets.</p>
            </div>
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
