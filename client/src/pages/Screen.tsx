import React, { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import {
  Heart,
  Maximize2,
  Minimize2,
  Paintbrush,
  Sparkles,
  Users,
  Volume2,
  VolumeX,
  Zap,
} from "lucide-react";
import {
  ALL_LAYERS,
  CORE_LAYER,
  SHELL_LAYERS,
  TOTAL_SHELL_CELLS,
  base64ToUint8,
  countRemainingInLayer,
  createEmptyGraffiti,
  createInitialCellHp,
  formatGbpSymbol,
} from "@shared/strata";
import {
  SphereCanvas,
  type ActiveStampInfo,
  type SphereCanvasHandle,
} from "@/strata/SphereCanvas";
import { getStoredPrefs } from "@/strata/clientApi";
import { soundEngine } from "@/strata/soundEngine";

interface ScreenEvent {
  id: number;
  kind: string;
  message: string;
  actorNickname: string | null;
}

interface ScreenPlayer {
  deviceId: string;
  nickname: string;
  taps: number;
  isSim: boolean;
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
  };
  charityTotalPence: number;
  screen: {
    onlinePlayers: number;
    simOnline: boolean;
    tapsPerSecond: number;
    topPlayers: ScreenPlayer[];
    events: ScreenEvent[];
  };
}

export default function Screen() {
  const sphereRef = useRef<SphereCanvasHandle | null>(null);
  const cellHpRef = useRef<Uint8Array>(createInitialCellHp([1, 2, 3, 4, 5]));
  const graffitiRef = useRef<Uint8Array>(createEmptyGraffiti());
  const activeStampsRef = useRef<ActiveStampInfo[]>([]);
  const versionRef = useRef<number>(0);
  const roundIdRef = useRef<number>(0);
  const prevLayerRef = useRef<number>(0);
  const revealedRoundIdRef = useRef<number>(0);
  const lastPaintEventIdRef = useRef<number>(0);

  const [state, setState] = useState<ScreenState | null>(null);
  const [layerRemaining, setLayerRemaining] = useState(SHELL_LAYERS[0].cellCount);
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showCoreCinematic, setShowCoreCinematic] = useState(false);
  const [paintCredit, setPaintCredit] = useState<string | null>(null);
  const [liteMode, setLiteMode] = useState<boolean>(() => getStoredPrefs().liteMode);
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
  const shortUrl =
    typeof window !== "undefined" ? window.location.host : "shar";

  // Generate large crisp QR code pointing to /
  useEffect(() => {
    QRCode.toDataURL(publicPlayUrl, {
      width: 320,
      margin: 2,
      color: { dark: "#06070b", light: "#ffffff" },
    })
      .then(setQrDataUrl)
      .catch(() => {});
  }, [publicPlayUrl]);

  // Keep /screen sound quieter than phones and gated behind "Enable sound"
  useEffect(() => {
    soundEngine.setMuted(!soundEnabled);
    soundEngine.setMasterVolume(0.34);
  }, [soundEnabled]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  // Poll every 500 ms
  useEffect(() => {
    let cancelled = false;
    let timer: number | null = null;

    const poll = async () => {
      if (cancelled) return;
      try {
        const params = new URLSearchParams({ screen: "1" });
        if (roundIdRef.current > 0) {
          params.set("roundId", String(roundIdRef.current));
          params.set("sinceVersion", String(versionRef.current));
        }
        const res = await fetch(`/api/strata/state?${params.toString()}`, {
          cache: "no-store",
        });
        if (res.ok) {
          const data = await res.json();
          if (cancelled) return;
          const r = data.round;
          const sync = data.sync;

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

          if (Array.isArray(data.activeStamps)) {
            activeStampsRef.current = data.activeStamps as ActiveStampInfo[];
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

          if (
            r.status === "completed" &&
            r.id > 0 &&
            revealedRoundIdRef.current !== r.id
          ) {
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
            graffitiRef.current,
            r.layerMaxHp,
            r.currentLayer,
            r.coreHp,
            r.coreMaxHp,
            true,
            activeStampsRef.current
          );

          if (r.currentLayer < SHELL_LAYERS.length) {
            setLayerRemaining(countRemainingInLayer(cellHpRef.current, r.currentLayer));
          } else if (r.currentLayer === 5) {
            setLayerRemaining(r.coreHp);
          } else {
            setLayerRemaining(0);
          }

          // Check latest paint event for "Painted by <nickname>" credit
          const events = (data.screen?.events || []) as ScreenEvent[];
          const latestPaint = events.find((e) => e.kind === "paint");
          if (latestPaint && latestPaint.id > lastPaintEventIdRef.current) {
            if (lastPaintEventIdRef.current > 0 && latestPaint.actorNickname) {
              setPaintCredit(`Painted by ${latestPaint.actorNickname}`);
              window.setTimeout(() => setPaintCredit(null), 4000);
            }
            lastPaintEventIdRef.current = latestPaint.id;
          }

          setState(data as ScreenState);
        }
      } catch {
        // Retry silently on next tick
      }
      if (!cancelled) {
        timer = window.setTimeout(poll, 500);
      }
    };

    void poll();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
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

  const currentLayerIdx = state?.round.currentLayer ?? 0;
  const currentLayerDef =
    currentLayerIdx < SHELL_LAYERS.length ? SHELL_LAYERS[currentLayerIdx] : CORE_LAYER;
  const layerTotal =
    currentLayerIdx < SHELL_LAYERS.length
      ? SHELL_LAYERS[currentLayerIdx].cellCount
      : Math.max(1, state?.round.coreMaxHp ?? 60);
  const pct = Math.max(
    0,
    Math.min(100, Math.round(((layerTotal - layerRemaining) / layerTotal) * 100))
  );
  const ringCircumference = 2 * Math.PI * 36;
  const ringOffset = ringCircumference * (1 - pct / 100);

  return (
    <div className="relative w-screen h-screen overflow-hidden select-none text-slate-100 bg-[#060910]">
      {/* Central Slowly Rotating Sphere with Layer-Shifting Backdrop */}
      <div className="absolute inset-0">
        <SphereCanvas
          ref={sphereRef}
          interactive={false}
          screenMode={true}
          liteMode={liteMode}
          reducedMotion={reducedMotion}
          onAutoLiteMode={() => setLiteMode(true)}
          surgeActive={(state?.round.surgeRemainingMs ?? 0) > 0}
          finalStretch={currentLayerIdx === 5}
        />
      </div>

      {/* Top Row: Brand, Surge / Final Stretch Banner, Controls */}
      <div className="absolute top-6 inset-x-8 z-20 flex items-start justify-between gap-6">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-3xl font-light tracking-[0.2em] uppercase text-white">
              Shar
            </h1>
            {state?.screen.simOnline && (
              <span className="rounded-full bg-sky-500/20 border border-sky-300/35 px-3 py-1 text-xs font-medium text-sky-200">
                Crowd sim on
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400 mt-0.5">
            Shar means sphere in Russian.
          </p>
          <p className="text-sm text-slate-300 mt-1">
            Break it together. Reach the core.
          </p>
          {state?.round.prizeText && (
            <p className="text-sm text-amber-200/90 mt-1">
              Prize: {state.round.prizeText}
            </p>
          )}
        </div>

        {/* Centre Dynamic Banners */}
        <div className="flex flex-col items-center gap-2">
          {(state?.round.surgeRemainingMs ?? 0) > 0 && (
            <div className="rounded-full bg-amber-400 text-slate-950 px-6 py-2.5 text-base font-semibold shadow-lg flex items-center gap-2 animate-gentle-pulse">
              <Zap className="w-5 h-5" />
              Crowd Surge by {state?.round.surgeByNickname || "a player"}
            </div>
          )}

          {currentLayerIdx === 5 && state?.round.status === "active" && (
            <div className="rounded-full bg-amber-500/20 border border-amber-300/50 px-6 py-2 text-base font-medium text-amber-200 tracking-wide animate-gentle-pulse flex items-center gap-2">
              <Sparkles className="w-5 h-5" />
              Final stretch: the Core is open
            </div>
          )}

          {paintCredit && (
            <div className="rounded-full strata-glass px-4 py-1.5 text-sm text-sky-200 flex items-center gap-2">
              <Paintbrush className="w-4 h-4" />
              {paintCredit}
            </div>
          )}
        </div>

        {/* Right Utility Buttons */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={toggleSound}
            className="min-h-[48px] px-4 rounded-2xl strata-glass hover:bg-white/10 text-sm text-slate-200 flex items-center gap-2 transition"
          >
            {soundEnabled ? (
              <>
                <Volume2 className="w-4 h-4 text-amber-300" />
                Sound on
              </>
            ) : (
              <>
                <VolumeX className="w-4 h-4 text-slate-400" />
                Enable sound
              </>
            )}
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label="Toggle fullscreen"
            className="tap-target rounded-2xl strata-glass hover:bg-white/10 flex items-center justify-center text-slate-200 transition"
          >
            {isFullscreen ? <Minimize2 className="w-5 h-5" /> : <Maximize2 className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Left Column: Large Always-Visible QR Code + Online Stats */}
      <div className="absolute left-8 bottom-24 z-20 flex flex-col gap-4 w-64">
        <div className="rounded-3xl strata-glass p-4 border border-white/15 shadow-2xl">
          <p className="text-xs uppercase tracking-widest text-slate-400 text-center mb-2.5">
            Scan to tap
          </p>
          {qrDataUrl ? (
            <img
              src={qrDataUrl}
              alt="Scan to join Shar"
              className="w-52 h-52 mx-auto rounded-2xl bg-white p-2"
            />
          ) : (
            <div className="w-52 h-52 mx-auto rounded-2xl bg-white/10" />
          )}
          <p className="mt-3 text-center text-sm font-medium text-white break-all">
            {shortUrl}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div className="rounded-2xl strata-glass px-3.5 py-3">
            <p className="text-[11px] text-slate-400 flex items-center gap-1">
              <Users className="w-3.5 h-3.5" />
              Online
            </p>
            <p className="text-2xl font-light text-white tabular-nums mt-0.5">
              {state?.screen.onlinePlayers ?? 0}
            </p>
          </div>
          <div className="rounded-2xl strata-glass px-3.5 py-3">
            <p className="text-[11px] text-slate-400">Taps / sec</p>
            <p className="text-2xl font-light text-white tabular-nums mt-0.5">
              {(state?.screen.tapsPerSecond ?? 0).toFixed(1)}
            </p>
          </div>
        </div>
      </div>

      {/* Right Column: Layer Progress Ring, Top 5 Excavators, Charity Total, Live Event Ticker */}
      <div className="absolute right-8 top-28 bottom-24 z-20 w-80 flex flex-col justify-between gap-3">
        {/* Progress Ring Card */}
        <div className="rounded-3xl strata-glass p-4 flex items-center gap-4">
          <div className="relative w-20 h-20 shrink-0">
            <svg className="w-20 h-20 -rotate-90" viewBox="0 0 88 88">
              <circle
                cx="44"
                cy="44"
                r="36"
                fill="none"
                stroke="rgba(255,255,255,0.1)"
                strokeWidth="6"
              />
              <circle
                cx="44"
                cy="44"
                r="36"
                fill="none"
                stroke={currentLayerDef.accentHex}
                strokeWidth="6"
                strokeLinecap="round"
                strokeDasharray={ringCircumference}
                strokeDashoffset={ringOffset}
                className="transition-all duration-300"
              />
            </svg>
            <span className="absolute inset-0 flex items-center justify-center text-sm font-medium tabular-nums text-white">
              {pct}%
            </span>
          </div>
          <div>
            <p className="text-xs uppercase tracking-wider text-slate-400">Current layer</p>
            <p className="text-2xl font-light text-white">{currentLayerDef.name}</p>
            <p className="text-xs text-slate-400 tabular-nums mt-0.5">
              {layerRemaining} {currentLayerIdx === 5 ? "HP left" : "tiles remaining"}
            </p>
          </div>
        </div>

        {/* Charity Total */}
        <div className="rounded-2xl bg-emerald-500/12 border border-emerald-400/25 px-4 py-3 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs text-emerald-300 font-medium flex items-center gap-1.5">
              <Heart className="w-3.5 h-3.5" />
              Given so far (demo total)
            </p>
            <p className="text-[11px] text-slate-400 truncate mt-0.5">
              {state?.round.charityName || "A charity chosen by the crowd"}
            </p>
          </div>
          <p className="text-2xl font-semibold text-emerald-200 tabular-nums shrink-0">
            {formatGbpSymbol(state?.charityTotalPence ?? 0)}
          </p>
        </div>

        {/* Top 5 Excavators */}
        <div className="rounded-2xl strata-glass p-4">
          <p className="text-xs uppercase tracking-wider text-slate-400 mb-2.5">
            Top excavators
          </p>
          <div className="space-y-1.5">
            {(state?.screen.topPlayers || []).length === 0 ? (
              <p className="text-xs text-slate-500">Tap the sphere to lead the board.</p>
            ) : (
              state!.screen.topPlayers.map((p, idx) => (
                <div
                  key={p.deviceId}
                  className="flex items-center justify-between text-sm"
                >
                  <span className="truncate max-w-[190px] text-slate-200">
                    <span className="text-slate-500 mr-2 tabular-nums">{idx + 1}.</span>
                    {p.nickname}
                  </span>
                  <span className="text-slate-300 tabular-nums font-medium">
                    {p.taps.toLocaleString()}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Live Event Ticker */}
        <div className="rounded-2xl strata-glass p-4 flex-1 min-h-0 overflow-hidden">
          <p className="text-xs uppercase tracking-wider text-slate-400 mb-2">
            Live activity
          </p>
          <div className="space-y-1.5 overflow-hidden">
            {(state?.screen.events || []).slice(0, 5).map((ev) => (
              <p key={ev.id} className="text-xs text-slate-300 truncate">
                {ev.message}
              </p>
            ))}
          </div>
        </div>
      </div>

      {/* Bottom Layer Timeline + Mirelo Credit */}
      <div className="absolute bottom-5 inset-x-8 z-20 flex items-center justify-between gap-6">
        <div className="flex items-center gap-2">
          {ALL_LAYERS.map((l) => {
            const done = currentLayerIdx > l.index;
            const active = currentLayerIdx === l.index;
            return (
              <div
                key={l.key}
                className={`px-3.5 py-1.5 rounded-full text-xs font-medium border transition ${
                  active
                    ? "bg-white text-slate-950 border-white shadow"
                    : done
                    ? "bg-white/5 text-slate-500 border-white/5 line-through"
                    : "bg-white/[0.03] text-slate-300 border-white/10"
                }`}
              >
                {l.name}
              </div>
            );
          })}
        </div>
        <p className="text-xs text-slate-500">Sound effects made with Mirelo</p>
      </div>

      {/* Welcome State (before host presses Start) */}
      {state?.round.status === "waiting" && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/50 backdrop-blur-xs pointer-events-none">
          <div className="rounded-3xl strata-glass border border-white/15 px-10 py-8 text-center max-w-xl">
            <p className="text-xs uppercase tracking-[0.25em] text-amber-300 mb-2">
              Ready to begin
            </p>
            <h2 className="text-4xl font-light text-white">Scan the QR code to join</h2>
            <p className="text-base text-slate-300 mt-3">
              Everyone taps the same sphere. Waiting for the host to start the round.
            </p>
          </div>
        </div>
      )}

      {/* Core Reveal Cinematic & Winner Banner */}
      {showCoreCinematic && (
        <div
          className="fixed inset-0 z-40 pointer-events-none animate-core-flood"
          style={{
            background:
              "radial-gradient(circle at center, rgba(255,244,204,1) 0%, rgba(251,191,36,0.94) 48%, rgba(217,119,6,0.88) 100%)",
          }}
        />
      )}

      {!showCoreCinematic && state?.round.status === "completed" && state.round.winner && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/68 backdrop-blur-md">
          <div className="rounded-3xl strata-glass border border-amber-400/35 px-14 py-12 text-center max-w-3xl shadow-2xl">
            <p className="text-sm uppercase tracking-[0.28em] text-amber-300 mb-3">
              Core reached
            </p>
            <h2 className="text-5xl font-light tracking-tight text-white">
              {state.round.winner.nickname || "A player"} broke the core
            </h2>
            <p className="text-2xl text-amber-200 mt-5 font-light">
              Prize: {state.round.prizeText}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
