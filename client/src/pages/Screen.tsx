import React, { Suspense, lazy, useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { Maximize2, Minimize2, Volume2, VolumeX } from "lucide-react";
import {
  CORE_LAYER,
  SCREEN_POLL_MS,
  SHELL_LAYERS,
  TOTAL_SHELL_CELLS,
  getLayerForCell,
  base64ToUint8,
  countRemainingInLayer,
  createInitialCellHp,
  formatGbpSymbol,
  type DrawStrokeItem,
  type LastSecretReveal,
  type PublicSecretTile,
} from "@shared/strata";
import {
  SphereCanvas,
  type ActiveStampInfo,
  type SphereCanvasHandle,
} from "@/strata/SphereCanvas";
import { getStoredPrefs } from "@/strata/clientApi";
import { startSyncLoop } from "@/strata/syncLoop";
import { soundEngine } from "@/strata/soundEngine";

const HandGestureOverlay = lazy(() => import("@/strata/hands/HandGestureOverlay"));

function readHandsQuery(): boolean {
  if (typeof window === "undefined") return false;
  return new URLSearchParams(window.location.search).get("hands") === "1";
}

function writeHandsQuery(on: boolean) {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if (on) url.searchParams.set("hands", "1");
  else url.searchParams.delete("hands");
  const next = `${url.pathname}${url.search}${url.hash}`;
  window.history.replaceState({}, "", next);
}

interface ScreenState {
  round: {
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
    totalTaps: number;
    winner: {
      nickname: string | null;
      prizeChoice: string | null;
      prizeDelivered: boolean;
    } | null;
    prizeDrawStartedAt?: number;
    prizeDraw?: { startedAt: number; active: boolean } | null;
  };
  charityTotalPence: number;
  screen: {
    onlinePlayers: number;
    simOnline: boolean;
    tapsPerSecond: number;
  };
}

export default function Screen() {
  const sphereRef = useRef<SphereCanvasHandle | null>(null);
  const cellHpRef = useRef<Uint8Array>(createInitialCellHp([1, 2, 3, 4, 5]));
  const activeStampsRef = useRef<ActiveStampInfo[]>([]);
  const strokeByIdRef = useRef<Map<number, DrawStrokeItem>>(new Map());
  const strokesByCellRef = useRef<Map<number, DrawStrokeItem[]>>(new Map());
  const versionRef = useRef<number>(0);
  const roundIdRef = useRef<number>(0);
  const prevLayerRef = useRef<number>(0);
  const revealedRoundIdRef = useRef<number>(0);
  const seenRemoteTaps = useRef(new Set<string>());
  const lastRevealAtRef = useRef(0);
  const prizeDrawSeenRef = useRef(0);

  const [state, setState] = useState<ScreenState | null>(null);
  const [layerRemaining, setLayerRemaining] = useState(SHELL_LAYERS[0].cellCount);
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showCoreCinematic, setShowCoreCinematic] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [secretReveal, setSecretReveal] = useState<LastSecretReveal | null>(null);
  const [handsEnabled, setHandsEnabled] = useState<boolean>(() => readHandsQuery());
  const [handsCameraOff, setHandsCameraOff] = useState(false);
  const [reducedMotion] = useState<boolean>(() => {
    const stored = getStoredPrefs().reducedMotion;
    if (stored) return true;
    if (typeof window !== "undefined" && window.matchMedia) {
      return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    }
    return false;
  });

  const publicPlayUrl =
    typeof window !== "undefined" ? `${window.location.origin}/` : "/";

  useEffect(() => {
    QRCode.toDataURL(publicPlayUrl, {
      width: 320,
      margin: 2,
      color: { dark: "#000000", light: "#ffffff" },
    })
      .then(setQrDataUrl)
      .catch(() => {});
  }, [publicPlayUrl]);

  useEffect(() => {
    soundEngine.setMuted(!soundEnabled);
    soundEngine.setMasterVolume(0.36);
  }, [soundEnabled]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  useEffect(() => {
    const rebuildStrokes = () => {
      const map = new Map<number, DrawStrokeItem[]>();
      strokeByIdRef.current.forEach((st) => {
        if (st.erased) return;
        const arr = map.get(st.cellIndex);
        if (arr) arr.push(st);
        else map.set(st.cellIndex, [st]);
      });
      strokesByCellRef.current = map;
    };

    return startSyncLoop({
      intervalMs: SCREEN_POLL_MS,
      pauseWhenHidden: true,
      tick: async () => {
        const params = new URLSearchParams({ screen: "1" });
        if (roundIdRef.current > 0) {
          params.set("roundId", String(roundIdRef.current));
          params.set("sinceVersion", String(versionRef.current));
        }
        const res = await fetch(`/api/strata/state?${params.toString()}`, {
          cache: "no-store",
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const r = data.round;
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
          rebuildStrokes();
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
              if (st.erased) strokeByIdRef.current.delete(st.id);
              else strokeByIdRef.current.set(st.id, st);
            }
            rebuildStrokes();
            strokesDirty = dirty;
          }
        }

        if (Array.isArray(data.activeStamps)) {
          activeStampsRef.current = data.activeStamps as ActiveStampInfo[];
        }
        const secrets = Array.isArray(data.secrets) ? (data.secrets as PublicSecretTile[]) : [];
        if (secrets.length > 0) {
          const extra: ActiveStampInfo[] = secrets.map((s) => ({
            id: -200000 - s.cellIndex,
            cellIndex: s.cellIndex,
            layerIndex: s.layerIndex,
            nickname: s.finderNickname || "Secret",
            imageUrl: s.memeUrl,
          }));
          activeStampsRef.current = [...activeStampsRef.current, ...extra];
        }
        const reveal = data.lastSecretReveal as LastSecretReveal | null | undefined;
        if (reveal && reveal.at > lastRevealAtRef.current) {
          lastRevealAtRef.current = reveal.at;
          setSecretReveal(reveal);
          if (soundEnabled) soundEngine.playUiEvent("secret_reveal");
          window.setTimeout(() => setSecretReveal(null), 2200);
        }
        const drawAt =
          Number(r.prizeDrawStartedAt || 0) || Number(r.prizeDraw?.startedAt || 0);
        if (drawAt > 0 && prizeDrawSeenRef.current !== drawAt) {
          prizeDrawSeenRef.current = drawAt;
          if (soundEnabled) soundEngine.playUiEvent("prize_draw");
        }

        if (
          roundIdRef.current === r.id &&
          prevLayerRef.current < r.currentLayer &&
          prevLayerRef.current < SHELL_LAYERS.length
        ) {
          sphereRef.current?.triggerLayerCollapse(prevLayerRef.current);
          if (soundEnabled) {
            soundEngine.playCollapse(SHELL_LAYERS[prevLayerRef.current].key);
            window.setTimeout(() => {
              soundEngine.playUiEvent("layer_revealed");
            }, 260);
          }
        }

        if (r.status === "completed" && r.id > 0 && revealedRoundIdRef.current !== r.id) {
          revealedRoundIdRef.current = r.id;
          setShowCoreCinematic(true);
          sphereRef.current?.triggerCoreReveal();
          if (soundEnabled) soundEngine.playCoreReveal();
          window.setTimeout(() => setShowCoreCinematic(false), 4000);
        }

        roundIdRef.current = r.id;
        versionRef.current = r.version;
        prevLayerRef.current = r.currentLayer;

        sphereRef.current?.syncState(
          cellHpRef.current,
          r.layerMaxHp,
          r.currentLayer,
          r.coreHp,
          r.coreMaxHp,
          true,
          activeStampsRef.current
        );
        if (strokesDirty) {
          sphereRef.current?.syncDrawStrokes(strokesByCellRef.current, strokesDirty);
        }

        if (Array.isArray(data.recentTaps)) {
          const now = Date.now();
          for (const tap of data.recentTaps as {
            cellIndex: number;
            deviceId: string;
            ts: number;
          }[]) {
            if (now - tap.ts > 2500) continue;
            const key = `${tap.deviceId}:${tap.ts}:${tap.cellIndex}`;
            if (seenRemoteTaps.current.has(key)) continue;
            seenRemoteTaps.current.add(key);
            if (tap.cellIndex >= 0 && tap.cellIndex < TOTAL_SHELL_CELLS) {
              const layer = getLayerForCell(tap.cellIndex);
              sphereRef.current?.triggerTapImpact(tap.cellIndex, layer.index);
            }
          }
        }

        if (r.currentLayer < SHELL_LAYERS.length) {
          setLayerRemaining(countRemainingInLayer(cellHpRef.current, r.currentLayer));
        } else if (r.currentLayer === 5) {
          setLayerRemaining(r.coreHp);
        } else {
          setLayerRemaining(0);
        }

        setState(data as ScreenState);
      },
      onStatus: (status) => setReconnecting(status === "reconnecting"),
    });
  }, [soundEnabled]);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  };

  const toggleSound = () => {
    soundEngine.unlock();
    setSoundEnabled((v) => !v);
  };

  const toggleHands = () => {
    setHandsEnabled((v) => {
      const next = !v;
      writeHandsQuery(next);
      if (!next) setHandsCameraOff(false);
      return next;
    });
  };

  const currentLayerIdx = state?.round.currentLayer ?? 0;
  const currentLayerDef =
    currentLayerIdx < SHELL_LAYERS.length ? SHELL_LAYERS[currentLayerIdx] : CORE_LAYER;
  const prizeLine =
    state?.round.prizeText?.trim() ||
    "Prize: a beer or anything from the Corgi Café menu";
  const surgeSecs = Math.ceil((state?.round.surgeRemainingMs ?? 0) / 1000);

  return (
    <div className="relative w-screen h-screen overflow-hidden select-none bg-black text-white font-grotesk">
      <div className="absolute inset-0">
        <SphereCanvas
          ref={sphereRef}
          interactive={false}
          screenMode={true}
          reducedMotion={reducedMotion}
          surgeActive={(state?.round.surgeRemainingMs ?? 0) > 0}
          finalStretch={currentLayerIdx === 5}
        />
      </div>

      {(state?.round.surgeRemainingMs ?? 0) > 0 && <div className="shar-surge-edge" />}

      <div className="absolute top-6 left-8 z-20">
        <p className="font-doto text-5xl tracking-wide uppercase">{currentLayerDef.name}</p>
        <p className="font-doto text-3xl text-neutral-300 mt-2">{layerRemaining} left</p>
        {(state?.round.surgeRemainingMs ?? 0) > 0 && (
          <p className="font-doto text-xl text-[#D71921] mt-3">Surge {surgeSecs}s</p>
        )}
        {reconnecting && (
          <p className="shar-pill-on inline-flex mt-3 px-3 py-1 text-xs">Reconnecting</p>
        )}
      </div>

      {handsEnabled && (
        <Suspense fallback={null}>
          <HandGestureOverlay
            sphereRef={sphereRef}
            roundId={state?.round.id ?? 0}
            roundStatus={state?.round.status ?? "waiting"}
            onStatus={(status) => setHandsCameraOff(status === "off")}
          />
        </Suspense>
      )}

      <div className="absolute top-6 right-8 z-20 flex items-center gap-2">
        <button
          type="button"
          onClick={toggleHands}
          className={`min-h-[40px] px-4 text-sm ${handsEnabled && !handsCameraOff ? "shar-pill-on" : "shar-pill"}`}
          style={handsEnabled && !handsCameraOff ? { borderColor: "#D71921" } : undefined}
        >
          Hands
        </button>
        {handsEnabled && handsCameraOff && (
          <span className="min-h-[40px] px-4 shar-pill text-sm flex items-center">Camera off</span>
        )}
        <button
          type="button"
          onClick={toggleSound}
          className="min-h-[40px] px-4 shar-pill text-sm flex items-center gap-2"
        >
          {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
        </button>
        <button
          type="button"
          onClick={toggleFullscreen}
          aria-label="Fullscreen"
          className="min-w-[40px] min-h-[40px] shar-pill flex items-center justify-center"
        >
          {isFullscreen ? <Minimize2 className="w-5 h-5" /> : <Maximize2 className="w-5 h-5" />}
        </button>
      </div>

      <div className="absolute left-8 bottom-8 z-20 w-56">
        <div className="shar-panel rounded-2xl p-4">
          <p className="text-xs text-center mb-2">Scan to play</p>
          {qrDataUrl ? (
            <img
              src={qrDataUrl}
              alt="Scan to play"
              className="w-44 h-44 mx-auto bg-white p-2"
            />
          ) : (
            <div className="w-44 h-44 mx-auto border border-white" />
          )}
        </div>
      </div>

      <div className="absolute right-8 bottom-8 z-20 text-right space-y-2">
        <p className="font-doto text-3xl">{state?.screen.onlinePlayers ?? 0}</p>
        <p className="text-xs text-neutral-400">players</p>
        <p className="font-doto text-xl mt-3">
          {formatGbpSymbol(state?.charityTotalPence ?? 0)} raised by everyone
        </p>
        <p className="text-sm text-neutral-300 max-w-sm ml-auto">{prizeLine}</p>
      </div>

      {state?.round.status === "waiting" && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/50 pointer-events-none">
          <h2 className="font-doto text-5xl">Scan to play</h2>
        </div>
      )}

      {showCoreCinematic && <div className="fixed inset-0 z-40 pointer-events-none bg-white/80" />}

      {secretReveal && (
        <div className="pointer-events-none absolute inset-0 z-30 flex flex-col items-center justify-center gap-4 bg-black/70">
          <img
            src={secretReveal.memeUrl}
            alt=""
            className="w-56 h-56 object-cover rounded-2xl border border-white"
          />
          <p className="font-doto text-2xl">{secretReveal.finderNickname} found a secret</p>
        </div>
      )}

      {!showCoreCinematic && state?.round.status === "completed" && state.round.winner && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/80">
          <div className="text-center px-10">
            <p className="text-xs uppercase tracking-widest text-neutral-400">Prize</p>
            <p className="font-doto text-6xl mt-3">{state.round.winner.nickname || "Winner"}</p>
            <p className="mt-4 text-sm">Find Nikita for your prize.</p>
          </div>
        </div>
      )}
    </div>
  );
}
