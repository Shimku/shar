import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import {
  Coins,
  Flame,
  Hammer,
  Paintbrush,
  Settings,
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
  BRUSH_COOLDOWN_MS,
  BRUSH_MAX_CELLS,
  COMBO_MILESTONES,
  COMBO_WINDOW_MS,
  CORE_CELL_INDEX,
  CORE_LAYER,
  MAX_TAPS_PER_SECOND,
  SHELL_LAYERS,
  TOTAL_SHELL_CELLS,
  base64ToUint8,
  computeCurrentLayer,
  countRemainingInLayer,
  createEmptyGraffiti,
  createInitialCellHp,
  getLayerForCell,
  getNearestCellsInLayer,
  type LayerKey,
} from "@shared/strata";
import {
  SphereCanvas,
  type SphereCanvasHandle,
} from "@/strata/SphereCanvas";
import { soundEngine } from "@/strata/soundEngine";
import {
  getOrCreateDeviceId,
  getStoredNickname,
  getStoredPrefs,
  hasSeenOnboarding,
  hasSeenPaintHint,
  loadPendingBatches,
  makeBatchId,
  markOnboardingSeen,
  markPaintHintSeen,
  savePendingBatches,
  saveStoredPrefs,
  setStoredNickname,
  triggerHaptic,
  type PendingBatchPayload,
  type QueuedPaintStroke,
  type QueuedTap,
  type StrataPrefs,
} from "@/strata/clientApi";
import { WorkshopSheet } from "@/strata/WorkshopSheet";
import {
  GraffitiDrawer,
  quantiseStampOnCell,
  type PreparedStamp,
} from "@/strata/GraffitiDrawer";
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
  winner: {
    nickname: string | null;
    isMe: boolean;
    claimCode: string | null;
    prizeChoice: "keep" | "charity" | "split" | null;
    prizeDelivered: boolean;
  } | null;
}

export default function Home() {
  const deviceId = useMemo(() => getOrCreateDeviceId(), []);
  const sphereRef = useRef<SphereCanvasHandle | null>(null);

  // Authoritative + optimistic typed arrays
  const cellHpRef = useRef<Uint8Array>(createInitialCellHp([1, 2, 3, 4, 5]));
  const graffitiRef = useRef<Uint8Array>(createEmptyGraffiti());
  const practiceHpRef = useRef<Uint8Array>(createInitialCellHp([1, 2, 3, 4, 5]));
  const practiceGraffitiRef = useRef<Uint8Array>(createEmptyGraffiti());
  const practiceCoreHpRef = useRef<number>(60);

  const [prefs, setPrefs] = useState<StrataPrefs>(() => getStoredPrefs());
  const [nickname, setNickname] = useState<string>(() => getStoredNickname());
  const [round, setRound] = useState<RoundMeta>({
    id: 0,
    status: "active",
    currentLayer: 0,
    version: 0,
    layerMaxHp: [1, 2, 3, 4, 5],
    coreHp: 60,
    coreMaxHp: 60,
    prizeText: "A mystery prize from the host",
    charityName: "A charity chosen by the crowd",
    surgeRemainingMs: 0,
    surgeByNickname: null,
    simEnabled: false,
    winner: null,
  });
  const roundRef = useRef(round);
  roundRef.current = round;

  const [layerRemaining, setLayerRemaining] = useState(SHELL_LAYERS[0].cellCount);
  const [coins, setCoins] = useState(0);
  const [myTaps, setMyTaps] = useState(0);
  const [combo, setCombo] = useState(0);
  const [chiselCharges, setChiselCharges] = useState(0);
  const [shockwaveCharges, setShockwaveCharges] = useState(0);
  const [charityTotalPence, setCharityTotalPence] = useState(0);
  const [oddCooldownMs, setOddCooldownMs] = useState(0);
  const [pendingStampStatus, setPendingStampStatus] = useState<"none" | "pending">("none");

  // UI modes & sheets
  const [mode, setMode] = useState<"play" | "paint">("play");
  const [paintTool, setPaintTool] = useState<"brush" | "stamp">("brush");
  const [selectedColor, setSelectedColor] = useState(1);
  const [preparedStamp, setPreparedStamp] = useState<PreparedStamp | null>(null);
  const [brushCooldownSec, setBrushCooldownSec] = useState(0);
  const [workshopOpen, setWorkshopOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(() => !hasSeenOnboarding());
  const [showPaintHint, setShowPaintHint] = useState(() => !hasSeenPaintHint());

  // Network health & offline practice
  const [reconnecting, setReconnecting] = useState(false);
  const [weakSignal, setWeakSignal] = useState(false);
  const [offlinePractice, setOfflinePractice] = useState(false);
  const offlineSinceRef = useRef<number | null>(null);
  const backoffMsRef = useRef<number>(1000);

  // Core reveal cinematic (fires once per completed round)
  const [showCoreCinematic, setShowCoreCinematic] = useState(false);
  const revealedRoundIdRef = useRef<number>(0);

  // Toast queue (minimal calm floating pill)
  const [toastText, setToastText] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const pushToast = useCallback((msg: string) => {
    setToastText(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastText(null), 2600);
  }, []);

  // Sync audio mute with prefs
  useEffect(() => {
    soundEngine.setMuted(!prefs.soundEnabled);
    soundEngine.setMasterVolume(0.85);
  }, [prefs.soundEnabled]);

  // Ambient layer crossfade when active layer changes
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

  // Brush cooldown countdown
  useEffect(() => {
    if (brushCooldownSec <= 0) return;
    const t = window.setInterval(() => {
      setBrushCooldownSec((s) => Math.max(0, s - 1));
    }, 1000);
    return () => window.clearInterval(t);
  }, [brushCooldownSec > 0]);

  // Local tap & paint batching buffers
  const stagedTapsRef = useRef<QueuedTap[]>([]);
  const stagedPaintsRef = useRef<QueuedPaintStroke[]>([]);
  const pendingBatchesRef = useRef<PendingBatchPayload[]>(loadPendingBatches());
  const flushingRef = useRef(false);
  const localRateTimesRef = useRef<number[]>([]);
  const localLastTapAtRef = useRef<number>(0);
  const localComboRef = useRef<number>(0);
  const lastBrushLocalAtRef = useRef<number>(0);
  const prevLayerRef = useRef<number>(0);

  const updatePrefs = useCallback((patch: Partial<StrataPrefs>) => {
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

  const applyServerState = useCallback(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (data: any, fromBatch = false) => {
      if (!data?.round) return;
      const srvRound = data.round as RoundMeta;
      const sync = data.sync;

      // Apply snapshot or delta into cellHpRef / graffitiRef
      if (sync?.mode === "snapshot" && sync.cellHpB64 && sync.graffitiB64) {
        cellHpRef.current = base64ToUint8(sync.cellHpB64);
        graffitiRef.current = base64ToUint8(sync.graffitiB64);
      } else if (sync?.mode === "delta") {
        if (Array.isArray(sync.hpChanges)) {
          for (const [idx, val] of sync.hpChanges as [number, number][]) {
            if (idx >= 0 && idx < TOTAL_SHELL_CELLS) cellHpRef.current[idx] = val;
          }
        }
        if (Array.isArray(sync.paintChanges)) {
          for (const [idx, val] of sync.paintChanges as [number, number][]) {
            if (idx >= 0 && idx < TOTAL_SHELL_CELLS) graffitiRef.current[idx] = val;
          }
        }
      }

      // Detect layer collapse from server
      if (
        prevLayerRef.current < srvRound.currentLayer &&
        prevLayerRef.current < SHELL_LAYERS.length &&
        srvRound.id === roundRef.current.id
      ) {
        const brokenIdx = prevLayerRef.current;
        sphereRef.current?.triggerLayerCollapse(brokenIdx);
        soundEngine.playCollapse(SHELL_LAYERS[brokenIdx].key);
        triggerHaptic([30, 40, 60], prefs.hapticsEnabled);
      }
      prevLayerRef.current = srvRound.currentLayer;

      // Detect Core break (single-fire cinematic per round)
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

      // Re-sync 3D sphere (unless currently playing offline practice)
      if (!offlinePractice) {
        sphereRef.current?.syncState(
          cellHpRef.current,
          graffitiRef.current,
          srvRound.layerMaxHp,
          srvRound.currentLayer,
          srvRound.coreHp,
          srvRound.coreMaxHp,
          !fromBatch
        );
        refreshLayerRemaining(cellHpRef.current, srvRound.currentLayer, srvRound.coreHp);
      }

      if (data.player) {
        setNickname(data.player.nickname);
        setStoredNickname(data.player.nickname);
        // Only overwrite local counters when no un-flushed local batches are pending
        if (
          stagedTapsRef.current.length === 0 &&
          pendingBatchesRef.current.length === 0
        ) {
          setMyTaps(data.player.taps);
          setCoins(data.player.coins);
          setCombo(data.player.combo);
          localComboRef.current = data.player.combo;
        } else {
          setCoins((c) => Math.max(c, data.player.coins));
          setMyTaps((t) => Math.max(t, data.player.taps));
        }
        setChiselCharges(data.player.chiselCharges ?? 0);
        setShockwaveCharges(data.player.shockwaveCharges ?? 0);
        if (typeof data.player.oddCooldownRemainingMs === "number") {
          setOddCooldownMs(data.player.oddCooldownRemainingMs);
        }
        if (data.player.pendingStampStatus) {
          setPendingStampStatus(data.player.pendingStampStatus);
        }
        if (Array.isArray(data.player.toasts) && data.player.toasts.length > 0) {
          pushToast(data.player.toasts[data.player.toasts.length - 1]);
        }
      }

      if (Array.isArray(data.shockwaveCells) && data.shockwaveCells.length > 0) {
        sphereRef.current?.triggerShockwave(data.shockwaveCells[0]);
      }
    },
    [offlinePractice, prefs.hapticsEnabled, pushToast, refreshLayerRemaining]
  );

  // Flush queued batches (idempotent, persisted to localStorage)
  const flushQueue = useCallback(async () => {
    if (flushingRef.current) return;

    if (stagedTapsRef.current.length > 0 || stagedPaintsRef.current.length > 0) {
      const nextBatch: PendingBatchPayload = {
        batchId: makeBatchId(),
        roundId: roundRef.current.id || undefined,
        taps: stagedTapsRef.current.splice(0, 24),
        paintStrokes: stagedPaintsRef.current.splice(0, 4),
      };
      pendingBatchesRef.current.push(nextBatch);
      savePendingBatches(pendingBatchesRef.current);
    }

    if (pendingBatchesRef.current.length === 0) return;
    flushingRef.current = true;

    try {
      while (pendingBatchesRef.current.length > 0) {
        const head = pendingBatchesRef.current[0];
        const t0 = performance.now();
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
            paintStrokes: head.paintStrokes,
          }),
        });
        const elapsed = performance.now() - t0;
        setWeakSignal(elapsed > 2000);

        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();

        pendingBatchesRef.current.shift();
        savePendingBatches(pendingBatchesRef.current);

        offlineSinceRef.current = null;
        backoffMsRef.current = 1000;
        setReconnecting(false);
        setOfflinePractice(false);

        applyServerState(data, true);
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

  // ~1s HTTP polling loop with exponential backoff + jitter on errors
  useEffect(() => {
    let cancelled = false;
    let timerId: number | null = null;

    const poll = async () => {
      if (cancelled) return;
      const t0 = performance.now();
      try {
        const params = new URLSearchParams({
          deviceId,
          nickname,
        });
        if (roundRef.current.id > 0) {
          params.set("roundId", String(roundRef.current.id));
          params.set("sinceVersion", String(roundRef.current.version));
        }
        const res = await fetch(`/api/strata/state?${params.toString()}`, {
          cache: "no-store",
        });
        const elapsed = performance.now() - t0;
        setWeakSignal(elapsed > 2000);

        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (cancelled) return;

        offlineSinceRef.current = null;
        backoffMsRef.current = 1000;
        setReconnecting(false);
        if (offlinePractice) {
          setOfflinePractice(false);
          pushToast("Back on the shared sphere.");
        }
        applyServerState(data, false);
        // Flush any queued offline batches right away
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
          // Seed offline practice sphere from current snapshot
          practiceHpRef.current = new Uint8Array(cellHpRef.current);
          practiceGraffitiRef.current = new Uint8Array(graffitiRef.current);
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

  // Combo decay checker (breaks after > 1 second pause)
  useEffect(() => {
    const t = window.setInterval(() => {
      if (localComboRef.current > 0 && Date.now() - localLastTapAtRef.current > COMBO_WINDOW_MS) {
        localComboRef.current = 0;
        setCombo(0);
      }
    }, 250);
    return () => window.clearInterval(t);
  }, []);

  // Main tap / paint handler on the 3D sphere
  const handleCellTap = useCallback(
    async (cellIndex: number) => {
      soundEngine.unlock();
      if (showOnboarding) {
        setShowOnboarding(false);
        markOnboardingSeen();
      }

      const curRound = roundRef.current;

      // Offline practice mode (server unreachable > 10s)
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
            pushToast("Practice core broken. Resetting practice sphere.");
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
        const nextPracticeLayer = computeCurrentLayer(pHp, practiceCoreHpRef.current);
        sphereRef.current?.syncState(
          pHp,
          practiceGraffitiRef.current,
          [1, 2, 3, 4, 5],
          nextPracticeLayer,
          practiceCoreHpRef.current,
          60,
          false
        );
        refreshLayerRemaining(pHp, nextPracticeLayer, practiceCoreHpRef.current);
        triggerHaptic(10, prefs.hapticsEnabled);
        return;
      }

      if (curRound.status !== "active") {
        pushToast(
          curRound.status === "waiting"
            ? "Waiting for the host to start the round."
            : curRound.status === "paused"
            ? "The host paused the round."
            : "This round is complete."
        );
        return;
      }

      // ---- PAINT MODE ----
      if (mode === "paint") {
        if (curRound.currentLayer >= SHELL_LAYERS.length || cellIndex >= TOTAL_SHELL_CELLS) {
          pushToast("You cannot paint the Core.");
          return;
        }

        if (paintTool === "stamp") {
          if (pendingStampStatus === "pending") {
            pushToast("Waiting for host to review your current stamp.");
            return;
          }
          if (!preparedStamp) {
            pushToast("Choose a PNG or JPEG image first.");
            return;
          }
          const quantisedCells = quantiseStampOnCell(preparedStamp, cellIndex);
          if (quantisedCells.length === 0) {
            pushToast("Could not place stamp there.");
            return;
          }
          soundEngine.playUiEvent("graffiti_stroke");
          try {
            const res = await fetch("/api/strata/stamp", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                deviceId,
                centerCellIndex: cellIndex,
                quantisedCells,
                previewDataUrl: preparedStamp.previewDataUrl,
              }),
            });
            const data = await res.json();
            if (data.ok) {
              setPendingStampStatus("pending");
              setPreparedStamp(null);
              pushToast("Waiting for host");
            } else {
              pushToast(data.error || "Could not upload stamp.");
            }
          } catch {
            pushToast("Connection needed to upload a stamp.");
          }
          return;
        }

        // Brush stroke (optimistic + queued)
        const now = Date.now();
        if (now - lastBrushLocalAtRef.current < BRUSH_COOLDOWN_MS) {
          const left = Math.ceil((BRUSH_COOLDOWN_MS - (now - lastBrushLocalAtRef.current)) / 1000);
          setBrushCooldownSec(left);
          pushToast(`Brush ready in ${left}s`);
          return;
        }

        const cells = getNearestCellsInLayer(cellIndex, Math.min(8, BRUSH_MAX_CELLS)).filter(
          (c) => cellHpRef.current[c] > 0
        );
        if (cells.length === 0) return;

        lastBrushLocalAtRef.current = now;
        setBrushCooldownSec(Math.ceil(BRUSH_COOLDOWN_MS / 1000));

        // Optimistically tint locally
        for (const c of cells) {
          graffitiRef.current[c] = selectedColor;
        }
        sphereRef.current?.syncState(
          cellHpRef.current,
          graffitiRef.current,
          curRound.layerMaxHp,
          curRound.currentLayer,
          curRound.coreHp,
          curRound.coreMaxHp,
          false
        );
        soundEngine.playUiEvent("graffiti_stroke");
        triggerHaptic(12, prefs.hapticsEnabled);

        stagedPaintsRef.current.push({
          cellIndex,
          paletteIndex: selectedColor,
          cells,
        });
        return;
      }

      // ---- PLAY MODE (TAP) ----
      const now = Date.now();
      // Client-side 8 taps/sec rate guard (drop extras silently)
      localRateTimesRef.current = localRateTimesRef.current.filter((t) => now - t < 1000);
      if (localRateTimesRef.current.length >= MAX_TAPS_PER_SECOND) return;
      localRateTimesRef.current.push(now);

      // Optimistic combo + tap + coin update
      if (now - localLastTapAtRef.current <= COMBO_WINDOW_MS) {
        localComboRef.current += 1;
      } else {
        localComboRef.current = 1;
      }
      localLastTapAtRef.current = now;
      setCombo(localComboRef.current);
      setMyTaps((t) => {
        const next = t + 1;
        if (next % 5 === 0) setCoins((c) => c + 1);
        return next;
      });
      const milestone = COMBO_MILESTONES[localComboRef.current];
      if (milestone) {
        setCoins((c) => c + milestone);
        pushToast(`x${localComboRef.current}! +${milestone} coins`);
      }

      const surgeMult = curRound.surgeRemainingMs > 0 ? 2 : 1;

      if (cellIndex === CORE_CELL_INDEX && curRound.currentLayer === 5) {
        const dmg = (chiselCharges > 0 ? 5 : 1) * surgeMult;
        if (chiselCharges > 0) setChiselCharges((c) => Math.max(0, c - 1));
        const nextCoreHp = Math.max(0, curRound.coreHp - dmg);
        setRound((r) => ({ ...r, coreHp: nextCoreHp }));
        sphereRef.current?.triggerTapImpact(CORE_CELL_INDEX, 5);
        soundEngine.playTap("core");
        triggerHaptic(14, prefs.hapticsEnabled);
      } else if (cellIndex < TOTAL_SHELL_CELLS && cellHpRef.current[cellIndex] > 0) {
        const lDef = getLayerForCell(cellIndex);
        let targetCells = [cellIndex];
        let baseDmg = 1;
        if (shockwaveCharges > 0) {
          setShockwaveCharges((c) => Math.max(0, c - 1));
          targetCells = getNearestCellsInLayer(cellIndex, 9).filter(
            (c) => cellHpRef.current[c] > 0
          );
          baseDmg = 2;
          sphereRef.current?.triggerShockwave(cellIndex);
        } else if (chiselCharges > 0) {
          setChiselCharges((c) => Math.max(0, c - 1));
          baseDmg = 5;
        }
        const dmg = baseDmg * surgeMult;
        let anyBroke = false;
        for (const cIdx of targetCells) {
          const nextHp = Math.max(0, cellHpRef.current[cIdx] - dmg);
          cellHpRef.current[cIdx] = nextHp;
          if (nextHp === 0) {
            anyBroke = true;
            graffitiRef.current[cIdx] = 0;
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
          graffitiRef.current,
          curRound.layerMaxHp,
          nextLayer,
          curRound.coreHp,
          curRound.coreMaxHp,
          false
        );
        refreshLayerRemaining(cellHpRef.current, nextLayer, curRound.coreHp);
      }

      stagedTapsRef.current.push({ cellIndex, ts: now });
    },
    [
      chiselCharges,
      deviceId,
      mode,
      offlinePractice,
      paintTool,
      pendingStampStatus,
      prefs.hapticsEnabled,
      preparedStamp,
      pushToast,
      refreshLayerRemaining,
      selectedColor,
      shockwaveCharges,
      showOnboarding,
    ]
  );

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

  return (
    <div
      className="relative w-full h-[100dvh] overflow-hidden select-none"
      style={{
        background:
          "radial-gradient(circle at 50% 48%, rgba(28, 34, 52, 0.42) 0%, rgba(6, 7, 11, 1) 68%)",
      }}
    >
      {/* Full-bleed 3D Sphere */}
      <div className="absolute inset-0">
        <SphereCanvas
          ref={sphereRef}
          onCellTap={handleCellTap}
          interactive={!workshopOpen && !profileOpen && !settingsOpen}
          liteMode={prefs.liteMode}
          reducedMotion={prefs.reducedMotion}
          surgeActive={round.surgeRemainingMs > 0}
          finalStretch={round.currentLayer === 5}
          onAutoLiteMode={() => {
            updatePrefs({ liteMode: true });
            pushToast("Switched to Lite mode for smoother tapping.");
          }}
        />
      </div>

      {/* Top HUD */}
      <header className="pointer-events-none fixed top-0 inset-x-0 z-20 px-4 pt-3.5 pb-2 max-w-xl mx-auto">
        <div className="flex items-center justify-between gap-2 pointer-events-auto">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setProfileOpen(true)}
              className="min-h-[48px] px-3.5 rounded-full strata-glass flex items-center gap-2 text-xs text-slate-200 hover:bg-white/10 transition max-w-[180px]"
            >
              <User className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="truncate font-medium">{nickname}</span>
            </button>

            {reconnecting && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 border border-amber-400/30 px-2.5 py-1 text-[11px] text-amber-200">
                <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
                Reconnecting
              </span>
            )}
            {!reconnecting && weakSignal && (
              <span className="inline-flex items-center gap-1 rounded-full bg-slate-800/80 border border-white/15 px-2.5 py-1 text-[11px] text-slate-300">
                Weak signal
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setWorkshopOpen(true)}
              className="min-h-[48px] px-3.5 rounded-full strata-glass flex items-center gap-1.5 text-sm font-medium text-amber-300 tabular-nums hover:bg-white/10 transition"
              aria-label="Coins and Workshop"
            >
              <Coins className="w-4 h-4" />
              {coins}
            </button>

            <button
              type="button"
              onClick={() => updatePrefs({ soundEnabled: !prefs.soundEnabled })}
              aria-label={prefs.soundEnabled ? "Mute sound" : "Enable sound"}
              className="tap-target rounded-full strata-glass flex items-center justify-center text-slate-300 hover:text-white transition"
            >
              {prefs.soundEnabled ? (
                <Volume2 className="w-4 h-4" />
              ) : (
                <VolumeX className="w-4 h-4 text-slate-500" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="Settings"
              className="tap-target rounded-full strata-glass flex items-center justify-center text-slate-300 hover:text-white transition"
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Slim layer progress bar & metadata */}
        <div className="mt-3 px-1">
          <div className="flex items-baseline justify-between text-xs mb-1.5">
            <div className="flex items-center gap-2">
              <span
                className="w-2 h-2 rounded-full"
                style={{ backgroundColor: currentLayerDef.accentHex }}
              />
              <span className="font-medium tracking-wide text-slate-100">
                {round.currentLayer === 6 ? "Core broken" : currentLayerDef.name}
              </span>
              {round.currentLayer < 6 && (
                <span className="text-slate-400 tabular-nums">
                  {layerRemaining} {round.currentLayer === 5 ? "HP left" : "tiles left"}
                </span>
              )}
            </div>
            <div className="flex items-center gap-3 text-slate-400 tabular-nums">
              {combo >= 2 && (
                <span className="text-amber-300 font-medium flex items-center gap-0.5">
                  <Flame className="w-3.5 h-3.5" />x{combo}
                </span>
              )}
              <span>{myTaps.toLocaleString()} taps</span>
            </div>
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

          <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-400">
            <span className="truncate max-w-[70%]">Prize: {round.prizeText}</span>
            {prefs.liteMode && <span className="text-slate-500">Lite</span>}
          </div>
        </div>

        {/* Active banners: Offline Practice / Crowd Surge / Owned Power-ups */}
        <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5">
          {offlinePractice && (
            <div className="rounded-full bg-slate-900/90 border border-amber-400/35 px-3 py-1 text-xs text-amber-200 flex items-center gap-1.5">
              <WifiOff className="w-3.5 h-3.5" />
              Offline practice, not the shared sphere
            </div>
          )}

          {round.surgeRemainingMs > 0 && (
            <div className="rounded-full bg-amber-400/20 border border-amber-300/40 px-3 py-1 text-xs text-amber-200 font-medium flex items-center gap-1.5 animate-gentle-pulse">
              <Zap className="w-3.5 h-3.5" />
              Crowd Surge by {round.surgeByNickname || "a player"} (2x damage)
            </div>
          )}

          {chiselCharges > 0 && (
            <span className="rounded-full strata-glass px-2.5 py-1 text-[11px] text-sky-200 flex items-center gap-1 tabular-nums">
              <Hammer className="w-3 h-3 text-sky-300" />
              Chisel x{chiselCharges}
            </span>
          )}

          {shockwaveCharges > 0 && (
            <span className="rounded-full strata-glass px-2.5 py-1 text-[11px] text-violet-200 flex items-center gap-1 tabular-nums">
              <Waves className="w-3 h-3 text-violet-300" />
              Shockwave x{shockwaveCharges}
            </span>
          )}
        </div>
      </header>

      {/* First-time Onboarding Line (fades after first tap) */}
      <div
        className={`pointer-events-none fixed inset-x-0 bottom-36 z-20 flex justify-center px-6 transition-opacity duration-700 ${
          showOnboarding && round.status === "active" ? "opacity-100" : "opacity-0"
        }`}
      >
        <p className="rounded-full strata-glass px-4 py-2 text-xs sm:text-sm font-light text-slate-200 tracking-wide text-center">
          Tap to break it. Everyone is on the same sphere.
        </p>
      </div>

      {/* Floating Toast */}
      {toastText && (
        <div className="pointer-events-none fixed top-32 inset-x-0 z-30 flex justify-center px-4">
          <div className="rounded-full bg-white text-slate-950 px-4 py-2 text-xs font-medium shadow-lg">
            {toastText}
          </div>
        </div>
      )}

      {/* Bottom Controls */}
      <footer className="pointer-events-none fixed bottom-0 inset-x-0 z-20 px-4 pb-3 pt-2 max-w-xl mx-auto flex flex-col gap-2.5">
        {mode === "paint" && (
          <GraffitiDrawer
            tool={paintTool}
            onToolChange={setPaintTool}
            selectedColor={selectedColor}
            onSelectColor={setSelectedColor}
            brushCooldownSec={brushCooldownSec}
            preparedStamp={preparedStamp}
            onStampPrepared={setPreparedStamp}
            pendingStampStatus={pendingStampStatus}
            showFirstHint={showPaintHint}
            onDismissHint={() => {
              setShowPaintHint(false);
              markPaintHintSeen();
            }}
            onToast={pushToast}
          />
        )}

        <div className="pointer-events-auto flex items-center justify-between gap-2.5">
          {/* Play / Paint Toggle */}
          <div className="flex items-center rounded-2xl strata-glass p-1">
            <button
              type="button"
              onClick={() => setMode("play")}
              className={`min-h-[48px] px-4 rounded-xl text-xs font-medium flex items-center gap-1.5 transition ${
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
              onClick={() => setMode("paint")}
              className={`min-h-[48px] px-4 rounded-xl text-xs font-medium flex items-center gap-1.5 transition ${
                mode === "paint"
                  ? "bg-white text-slate-950 shadow-sm"
                  : "text-slate-300 hover:text-white"
              }`}
            >
              <Paintbrush className="w-4 h-4" />
              Paint
            </button>
          </div>

          {/* Workshop Button */}
          <button
            type="button"
            onClick={() => {
              soundEngine.unlock();
              setWorkshopOpen(true);
            }}
            className="flex-1 min-h-[56px] rounded-2xl strata-glass border-amber-400/25 hover:bg-white/10 px-4 flex items-center justify-center gap-2 text-sm font-medium text-white transition"
          >
            <Wrench className="w-4 h-4 text-amber-300" />
            Workshop
          </button>
        </div>

        <div className="pointer-events-auto flex items-center justify-between px-1 text-[11px] text-slate-500">
          <span>Sound effects made with Mirelo</span>
          <Link href="/about" className="hover:text-slate-300 underline underline-offset-2">
            About & charity
          </Link>
        </div>
      </footer>

      {/* Modals & Sheets */}
      <WorkshopSheet
        open={workshopOpen}
        onClose={() => setWorkshopOpen(false)}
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
