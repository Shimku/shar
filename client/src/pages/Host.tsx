import React, { useCallback, useEffect, useState } from "react";
import { Link } from "wouter";
import {
  Activity,
  Check,
  Download,
  Eraser,
  FastForward,
  Flag,
  Lock,
  Monitor,
  Music,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Shield,
  Sliders,
  UserX,
  Users,
} from "lucide-react";
import {
  ALL_LAYERS,
  HOST_POLL_MS,
  computeAutoBalance,
  formatGbpSymbol,
  parseDemoSize,
  parseSimSpeed,
  type DemoSize,
} from "@shared/strata";
import { hostHeaders, setHostToken } from "@/strata/clientApi";
import { startSyncLoop } from "@/strata/syncLoop";

interface HostDashboard {
  round: {
    id: number;
    status: "waiting" | "active" | "paused" | "completed";
    expectedPlayers: number;
    targetMinutes: number;
    autoBalanceFactor: number;
    currentLayer: number;
    version: number;
    layerMaxHp: number[];
    coreHp: number;
    coreMaxHp: number;
    prizeText: string;
    charityName: string;
    winnerNickname: string | null;
    claimCode: string | null;
    prizeChoice: "keep" | "charity" | "split" | null;
    prizeDelivered: boolean;
    simEnabled: boolean;
    simPlayerCount: number;
    simTapRate: number;
    simSpeed: 1 | 2 | 4;
    demoSize: DemoSize;
    totalTaps: number;
    graffitiWipes: number;
    layersBrokenCount: number;
    prizeDrawStartedAt: number;
  };
  charityTotalPence: number;
  roundCharityPence: number;
  players: {
    deviceId: string;
    nickname: string;
    taps: number;
    coins: number;
    gems: number;
    isSim: boolean;
    isRemoved: boolean;
    lastSeenAt: number;
  }[];
  reports: {
    id: number;
    reportedDeviceId: string;
    reportedNickname: string;
    reason: string;
    createdAt: string;
  }[];
  health: {
    playersSeen10s: number;
    reqPerSec: number;
    medianLatencyMs: number;
    tapsPerMin: number;
    tilesLeft: number;
  };
}

export default function Host() {
  const [authorized, setAuthorized] = useState<boolean | null>(null);
  const [pinInput, setPinInput] = useState("");
  const [pinError, setPinError] = useState("");
  const [dash, setDash] = useState<HostDashboard | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [expectedPlayers, setExpectedPlayers] = useState(30);
  const [targetMinutes, setTargetMinutes] = useState(4);
  const [startInWaiting, setStartInWaiting] = useState(false);

  const [prizeDraft, setPrizeDraft] = useState("");
  const [charityDraft, setCharityDraft] = useState("");
  const [copySyncedRoundId, setCopySyncedRoundId] = useState<number>(0);

  const [simCount, setSimCount] = useState(0);
  const [simRate, setSimRate] = useState(1.0);
  const [simSpeed, setSimSpeed] = useState<1 | 2 | 4>(1);
  const [demoSize, setDemoSize] = useState<DemoSize>("full");
  const [simSynced, setSimSynced] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);

  const [confirmAction, setConfirmAction] = useState<null | "reset" | "wipe_all">(null);
  const [memes, setMemes] = useState<
    { id: number; publicUrl: string; fileName: string; placeholder?: boolean }[]
  >([]);

  const notify = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2600);
  };

  const fetchMemes = useCallback(async () => {
    try {
      const res = await fetch("/api/strata/host/memes", {
        headers: hostHeaders(),
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = await res.json();
      setMemes([...(data.placeholders || []), ...(data.uploaded || [])]);
    } catch {
      // Host meme list is optional until migration 0005 lands.
    }
  }, []);

  const fetchDash = useCallback(async () => {
    try {
      const res = await fetch("/api/strata/host/dashboard", {
        headers: hostHeaders(),
        cache: "no-store",
      });
      if (res.status === 401) {
        setAuthorized(false);
        return;
      }
      if (!res.ok) throw new Error("dashboard poll failed");
      const data = await res.json();
      setAuthorized(true);
      setDash(data as HostDashboard);
      if (data.round.id !== copySyncedRoundId) {
        setPrizeDraft(data.round.prizeText);
        setCharityDraft(data.round.charityName);
        setCopySyncedRoundId(data.round.id);
      }
      if (!simSynced) {
        setSimCount(Math.max(0, Math.min(30, data.round.simPlayerCount)));
        setSimRate(data.round.simTapRate);
        setSimSpeed(parseSimSpeed(data.round.simSpeed ?? data.round.simTapRate));
        setDemoSize(parseDemoSize(data.round.demoSize));
        setSimSynced(true);
      }
    } catch {
      throw new Error("dashboard poll failed");
    }
  }, [copySyncedRoundId, simSynced]);

  useEffect(() => {
    fetch("/api/strata/host/check", { headers: hostHeaders() })
      .then((r) => r.json())
      .then((d) => {
        setAuthorized(Boolean(d?.authorized));
        if (d?.authorized) {
          void fetchDash();
          void fetchMemes();
        }
      })
      .catch(() => setAuthorized(false));
  }, []);

  useEffect(() => {
    if (!authorized) return;
    return startSyncLoop({
      intervalMs: HOST_POLL_MS,
      pauseWhenHidden: true,
      tick: fetchDash,
      onStatus: (status) => setReconnecting(status === "reconnecting"),
    });
  }, [authorized, fetchDash]);

  const handlePinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinError("");
    const res = await fetch("/api/strata/host/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin: pinInput }),
    });
    const data = await res.json();
    if (!data.ok) {
      setPinError(data.error || "Incorrect PIN");
      return;
    }
    if (data.token) setHostToken(data.token);
    setAuthorized(true);
    void fetchDash();
    void fetchMemes();
  };

  const postHost = async (path: string, body: Record<string, unknown> = {}) => {
    const res = await fetch(`/api/strata/host/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...hostHeaders() },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!data.ok) {
      notify(data.error || "Action failed");
    } else {
      await fetchDash();
    }
    return data;
  };

  const handleExportCsv = async () => {
    const res = await fetch("/api/strata/host/export.csv", {
      headers: hostHeaders(),
    });
    if (!res.ok) {
      notify("Export failed");
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `shar-round-${dash?.round.id ?? "summary"}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    notify("CSV downloaded");
  };

  const previewBalance = computeAutoBalance(expectedPlayers, targetMinutes);

  if (authorized === null) {
    return (
      <div className="min-h-screen bg-black flex items-center justify-center text-neutral-400 text-sm font-doto">
        SHAR
      </div>
    );
  }

  if (!authorized) {
    return (
      <div className="min-h-screen bg-black flex items-center justify-center p-5">
        <form
          onSubmit={handlePinSubmit}
          className="w-full max-w-sm rounded-3xl strata-glass border border-white/15 p-6 space-y-4"
        >
          <div className="flex items-center gap-2.5 text-white">
            <Lock className="w-5 h-5" />
            <h1 className="font-doto text-lg tracking-wide">Host</h1>
          </div>
          <input
            type="password"
            inputMode="numeric"
            value={pinInput}
            onChange={(e) => setPinInput(e.target.value)}
            placeholder="Host PIN"
            className="w-full min-h-[48px] rounded-full bg-black border border-white px-4 text-base text-white tracking-widest focus:outline-none"
            autoFocus
          />
          {pinError && <p className="text-xs text-rose-400">{pinError}</p>}
          <button
            type="submit"
            className="w-full min-h-[48px] shar-pill-on text-sm"
          >
            Unlock
          </button>
          <div className="text-center pt-1">
            <Link href="/" className="text-xs text-slate-500 hover:text-slate-300">
              Back to Shar
            </Link>
          </div>
        </form>
      </div>
    );
  }

  const r = dash?.round;
  const currentLayerName =
    r && r.currentLayer < ALL_LAYERS.length
      ? ALL_LAYERS[r.currentLayer].name
      : "Core broken";

  return (
    <div className="min-h-screen bg-black text-white font-grotesk pb-16">
      <header className="border-b border-white bg-black sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-3.5 sm:px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Shield className="w-5 h-5 shrink-0" />
              <h1 className="font-doto text-base tracking-wide truncate">Host</h1>
              {r && (
                <span className="shar-pill px-2.5 py-0.5 text-[11px] shrink-0 font-doto">
                  #{r.id} {r.status}
                </span>
              )}
              {reconnecting && (
                <span className="shar-pill-on px-2.5 py-0.5 text-[11px] shrink-0">
                  Reconnecting
                </span>
              )}
            </div>
            <Link
              href="/"
              className="sm:hidden min-h-[40px] px-3 rounded-xl bg-white/10 text-xs text-slate-200 flex items-center shrink-0"
            >
              Play
            </Link>
          </div>

          <div className="grid grid-cols-3 sm:flex sm:flex-wrap items-center gap-2">
            <Link
              href="/host/sounds"
              className="min-h-[44px] px-3 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-medium text-white flex items-center justify-center gap-1.5"
            >
              <Music className="w-4 h-4 text-sky-300 shrink-0" />
              <span className="truncate">Sounds</span>
            </Link>
            <Link
              href="/screen"
              className="min-h-[44px] px-3 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-medium text-white flex items-center justify-center gap-1.5"
            >
              <Monitor className="w-4 h-4 text-amber-300 shrink-0" />
              <span className="truncate">Screen</span>
            </Link>
            <button
              type="button"
              onClick={handleExportCsv}
              className="min-h-[44px] px-3 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/30 text-xs font-medium text-emerald-200 flex items-center justify-center gap-1.5"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span className="truncate">CSV</span>
            </button>
            <Link
              href="/"
              className="hidden sm:flex min-h-[44px] px-3.5 rounded-xl bg-white/5 hover:bg-white/10 text-xs text-slate-300 items-center"
            >
              Play
            </Link>
          </div>
        </div>
      </header>

      {toast && (
        <div className="fixed bottom-5 left-4 right-4 sm:left-auto sm:right-5 z-50 rounded-2xl bg-white text-slate-950 px-4 py-3 text-xs font-medium shadow-xl text-center sm:text-left">
          {toast}
        </div>
      )}

      <main className="max-w-6xl mx-auto px-3.5 sm:px-4 pt-5 space-y-5">
        <section className="rounded-3xl border border-black/10 bg-white text-black p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-medium">Demo</h2>
            <p className="text-[11px] text-black/50">2 to 10 minutes. Phone friendly.</p>
          </div>

          <div>
            <p className="text-xs text-black/60 mb-2">Demo size</p>
            <div className="grid grid-cols-3 gap-2">
              {(["small", "medium", "full"] as DemoSize[]).map((size) => (
                <button
                  key={size}
                  type="button"
                  onClick={() => {
                    setDemoSize(size);
                    void postHost("new-round", {
                      expectedPlayers: size === "small" ? 8 : size === "medium" ? 16 : 30,
                      targetMinutes: size === "small" ? 3 : size === "medium" ? 5 : 8,
                      useDemoDefault1x: true,
                      demoSize: size,
                      simEnabled: simCount > 0,
                      simPlayerCount: simCount,
                      simTapRate: simRate,
                    }).then((d) => {
                      if (d.ok) notify(`New ${size} round`);
                    });
                  }}
                  className={`min-h-[48px] rounded-full border text-xs font-medium ${
                    demoSize === size
                      ? "bg-[#D71921] text-white border-[#D71921]"
                      : "bg-white text-black border-black/20"
                  }`}
                >
                  {size === "small" ? "Small" : size === "medium" ? "Medium" : "Full"}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-black/50 mt-1.5">
              {demoSize === "small"
                ? "About 40 tiles per layer, 3 layers plus Core."
                : demoSize === "medium"
                ? "About 120 tiles per layer, 5 layers plus Core."
                : "Full sphere."}
            </p>
          </div>

          <label className="block text-xs text-black/70 space-y-1.5">
            <div className="flex justify-between">
              <span>Bots</span>
              <span className="tabular-nums font-medium">{simCount}</span>
            </div>
            <input
              type="range"
              min={0}
              max={30}
              value={simCount}
              onChange={(e) => setSimCount(Number(e.target.value))}
              onPointerUp={() =>
                void postHost("sim", {
                  simEnabled: simCount > 0,
                  simPlayerCount: simCount,
                  simSpeed,
                }).then((d) => {
                  if (d.ok) notify(simCount > 0 ? `${simCount} bots` : "Bots off");
                })
              }
              className="w-full accent-[#D71921]"
            />
          </label>

          <div>
            <p className="text-xs text-black/60 mb-2">Speed</p>
            <div className="grid grid-cols-3 gap-2">
              {([1, 2, 4] as const).map((spd) => (
                <button
                  key={spd}
                  type="button"
                  onClick={() => {
                    setSimSpeed(spd);
                    setSimRate(spd);
                    void postHost("sim", {
                      simEnabled: simCount > 0,
                      simPlayerCount: simCount,
                      simSpeed: spd,
                    });
                  }}
                  className={`min-h-[48px] rounded-full border text-xs font-medium ${
                    simSpeed === spd
                      ? "bg-black text-white border-black"
                      : "bg-white text-black border-black/20"
                  }`}
                >
                  x{spd}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() =>
                postHost("surge").then((d) => {
                  if (d.ok) notify("Surge started");
                })
              }
              className="min-h-[48px] rounded-full bg-[#D71921] text-white text-xs font-semibold"
            >
              Start Surge
            </button>
            <button
              type="button"
              onClick={() =>
                postHost("break-layer", { percent: 25 }).then((d) => {
                  if (d.ok) notify("Broke 25% of the layer");
                })
              }
              className="min-h-[48px] rounded-full border border-black/20 text-xs font-medium"
            >
              Break 25% of current layer
            </button>
            <button
              type="button"
              onClick={() =>
                postHost("force-next-layer").then((d) => {
                  if (d.ok) notify("Layer cleared");
                })
              }
              className="min-h-[48px] rounded-full border border-black/20 text-xs font-medium"
            >
              Clear current layer
            </button>
            <button
              type="button"
              onClick={() =>
                postHost("reveal-core").then((d) => {
                  if (d.ok) notify("Core revealed");
                })
              }
              className="min-h-[48px] rounded-full border border-black/20 text-xs font-medium"
            >
              Reveal Core
            </button>
            <button
              type="button"
              onClick={() =>
                postHost("prize-draw").then((d) => {
                  if (!d.ok) return;
                  if (d.winnerNickname) notify(`${d.winnerNickname} won`);
                  else if (d.revealedCore) notify("Core revealed, draw started");
                  else notify("Prize draw started");
                })
              }
              className="min-h-[48px] rounded-full border border-black/20 text-xs font-medium"
            >
              Start prize draw
            </button>
            <button
              type="button"
              onClick={() =>
                postHost("new-round", {
                  expectedPlayers: demoSize === "small" ? 8 : demoSize === "medium" ? 16 : 30,
                  targetMinutes: demoSize === "small" ? 3 : demoSize === "medium" ? 5 : 8,
                  useDemoDefault1x: true,
                  demoSize,
                  simEnabled: simCount > 0,
                  simPlayerCount: simCount,
                  simTapRate: simRate,
                }).then((d) => {
                  if (d.ok) notify(`Round #${d.roundId}`);
                })
              }
              className="min-h-[48px] rounded-full bg-black text-white text-xs font-semibold"
            >
              New round
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
            <div className="rounded-2xl border border-black/10 p-3">
              <p className="text-[11px] text-black/50">Players online</p>
              <p className="text-lg tabular-nums mt-0.5">{dash?.health.playersSeen10s ?? 0}</p>
            </div>
            <div className="rounded-2xl border border-black/10 p-3">
              <p className="text-[11px] text-black/50">Taps/min</p>
              <p className="text-lg tabular-nums mt-0.5">{dash?.health.tapsPerMin ?? 0}</p>
            </div>
            <div className="rounded-2xl border border-black/10 p-3">
              <p className="text-[11px] text-black/50">Current layer</p>
              <p className="text-lg mt-0.5 truncate">{currentLayerName}</p>
            </div>
            <div className="rounded-2xl border border-black/10 p-3">
              <p className="text-[11px] text-black/50">Tiles left</p>
              <p className="text-lg tabular-nums mt-0.5">{dash?.health.tilesLeft ?? 0}</p>
            </div>
          </div>
        </section>

        <section className="rounded-3xl border border-black/10 bg-white text-black p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-medium">Secret memes</h2>
            <p className="text-[11px] text-black/50">Two secrets per layer. First tap reveals.</p>
          </div>
          <div className="grid grid-cols-4 sm:grid-cols-6 gap-2">
            {memes.map((m) => (
              <div key={m.id} className="relative">
                <img
                  src={m.publicUrl}
                  alt={m.fileName}
                  className="w-full aspect-square object-cover border border-black/15"
                />
                {!m.placeholder && (
                  <button
                    type="button"
                    aria-label="Remove meme"
                    onClick={() => {
                      fetch(`/api/strata/host/memes/${m.id}`, {
                        method: "DELETE",
                        headers: hostHeaders(),
                      }).then(() => void fetchMemes());
                    }}
                    className="absolute top-1 right-1 min-w-[28px] min-h-[28px] rounded-full bg-black text-white text-xs"
                  >
                    x
                  </button>
                )}
              </div>
            ))}
          </div>
          <label className="block">
            <span className="text-xs text-black/60">Upload a meme</span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
              className="mt-1.5 block w-full text-xs"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                const reader = new FileReader();
                reader.onload = () => {
                  const dataUrl = String(reader.result || "");
                  fetch("/api/strata/host/memes", {
                    method: "POST",
                    headers: { "Content-Type": "application/json", ...hostHeaders() },
                    body: JSON.stringify({
                      dataBase64: dataUrl,
                      fileName: file.name,
                      mimeType: file.type || "image/png",
                    }),
                  })
                    .then((res) => res.json())
                    .then((d) => {
                      if (d.ok) {
                        notify("Meme uploaded");
                        void fetchMemes();
                      } else notify(d.error || "Upload failed");
                    })
                    .catch(() => notify("Upload failed"));
                };
                reader.readAsDataURL(file);
              }}
            />
          </label>
        </section>

        {/* Winner Card */}
        {r?.status === "completed" && (
          <section className="shar-panel rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <p className="text-xs uppercase tracking-widest text-neutral-400">Winner</p>
              <h2 className="font-doto text-xl sm:text-2xl mt-1">
                {r.winnerNickname || "Unknown"}{" "}
                <span className="font-doto text-[#D71921]">{r.claimCode}</span>
              </h2>
              <p className="text-xs text-slate-300 mt-1">
                Choice:{" "}
                <span className="font-medium text-white">
                  {r.prizeChoice === "keep"
                    ? "Keep"
                    : r.prizeChoice === "charity"
                    ? "Charity"
                    : r.prizeChoice === "split"
                    ? "Split"
                    : "Pending"}
                </span>
              </p>
            </div>
            <button
              type="button"
              disabled={r.prizeDelivered}
              onClick={() =>
                postHost("prize-delivered").then((d) => {
                  if (d.ok) notify("Marked delivered");
                })
              }
              className="min-h-[48px] px-5 shar-pill-on text-sm disabled:opacity-50 flex items-center justify-center gap-2"
            >
              <Check className="w-4 h-4" />
              {r.prizeDelivered ? "Delivered" : "Mark delivered"}
            </button>
          </section>
        )}

        {/* Live Status + Health Panel */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="rounded-2xl strata-glass p-3.5 sm:p-4">
            <p className="text-xs text-slate-400">Layer</p>
            <p className="text-lg sm:text-xl font-light text-white mt-1">{currentLayerName}</p>
            <p className="text-[11px] sm:text-xs text-slate-400 mt-1 tabular-nums">
              {r?.totalTaps.toLocaleString() ?? 0} taps, v{r?.version ?? 0}
            </p>
          </div>
          <div className="rounded-2xl strata-glass p-3.5 sm:p-4">
            <p className="text-xs text-slate-400 flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
              Active (10s)
            </p>
            <p className="text-lg sm:text-xl font-light text-white mt-1 tabular-nums">
              {dash?.health.playersSeen10s ?? 0}
            </p>
            <p className="text-[11px] sm:text-xs text-slate-400 mt-1 tabular-nums">
              {dash?.health.reqPerSec ?? 0} req/s, {dash?.health.medianLatencyMs ?? 0} ms
            </p>
          </div>
          <div className="rounded-2xl strata-glass p-3.5 sm:p-4">
            <p className="text-xs text-slate-400">Charity</p>
            <p className="text-lg sm:text-xl font-doto mt-1">
              {formatGbpSymbol(dash?.charityTotalPence ?? 0)} raised by everyone
            </p>
            <p className="text-[11px] sm:text-xs text-slate-400 mt-1 truncate">
              {r?.charityName || "Charity"}
            </p>
          </div>
          <div className="rounded-2xl strata-glass p-3.5 sm:p-4 flex flex-col justify-between">
            <div>
              <p className="text-xs text-slate-400">Moderation</p>
              <p className="text-lg sm:text-xl font-light text-white mt-1 tabular-nums">
                {dash?.reports.length ?? 0} reports
              </p>
            </div>
            <button
              type="button"
              onClick={() => setConfirmAction("wipe_all")}
              className="mt-2 min-h-[34px] px-2.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-[11px] text-rose-200 flex items-center justify-center gap-1"
            >
              <Eraser className="w-3.5 h-3.5" />
              Wipe drawings
            </button>
          </div>
        </div>

        {/* Controls Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Round Controls + Auto-Balance */}
          <section className="rounded-3xl strata-glass p-4 sm:p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <h2 className="text-sm font-medium text-white flex items-center gap-2">
                <Sliders className="w-4 h-4 text-amber-300" />
                Round controls
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                {r?.status === "active" ? (
                  <button
                    type="button"
                    onClick={() =>
                      postHost("status", { status: "paused" }).then((d) => {
                        if (d.ok) notify("Paused");
                      })
                    }
                    className="min-h-[44px] px-3.5 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-medium text-white flex items-center gap-1.5"
                  >
                    <Pause className="w-4 h-4" />
                    Pause
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={r?.status === "completed"}
                    onClick={() =>
                      postHost("status", { status: "active" }).then((d) => {
                        if (d.ok) notify("Round live");
                      })
                    }
                    className="min-h-[44px] px-3.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-40"
                  >
                    <Play className="w-4 h-4" />
                    {r?.status === "waiting" ? "Start" : "Resume"}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() =>
                    postHost("force-next-layer").then((d) => {
                      if (d.ok) notify("Next layer");
                    })
                  }
                  className="min-h-[44px] px-3.5 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-medium text-white flex items-center gap-1.5"
                >
                  <FastForward className="w-4 h-4" />
                  Next layer
                </button>
              </div>
            </div>

            <div className="rounded-2xl bg-white/[0.03] border border-white/10 p-4 space-y-3">
              <h3 className="text-xs uppercase tracking-wider text-slate-400">New round</h3>
              <div className="grid grid-cols-2 gap-3">
                <label className="text-xs text-slate-300 space-y-1">
                  <span>Players</span>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={expectedPlayers}
                    onChange={(e) => setExpectedPlayers(Math.max(1, Number(e.target.value) || 1))}
                    className="w-full min-h-[44px] rounded-xl bg-black/40 border border-white/15 px-3 text-sm text-white"
                  />
                </label>
                <label className="text-xs text-slate-300 space-y-1">
                  <span>Minutes</span>
                  <input
                    type="number"
                    min={0.5}
                    max={60}
                    step={0.5}
                    value={targetMinutes}
                    onChange={(e) =>
                      setTargetMinutes(Math.max(0.5, Number(e.target.value) || 1))
                    }
                    className="w-full min-h-[44px] rounded-xl bg-black/40 border border-white/15 px-3 text-sm text-white"
                  />
                </label>
              </div>

              <div className="rounded-xl bg-black/40 border border-white/10 p-3 text-[11px] text-slate-300 space-y-1 font-mono">
                <p>
                  {previewBalance.expectedPlayers} x {previewBalance.assumedTapsPerPlayerPerSec}/s x{" "}
                  {Math.round(previewBalance.targetMinutes * 60)}s ={" "}
                  {previewBalance.targetTotalTaps.toLocaleString()} taps ({previewBalance.factor}x)
                </p>
                <p className="text-slate-400">
                  Glass {previewBalance.layerMaxHp[0]}, Ice {previewBalance.layerMaxHp[1]}, Stone{" "}
                  {previewBalance.layerMaxHp[2]}, Metal {previewBalance.layerMaxHp[3]}, Crystal{" "}
                  {previewBalance.layerMaxHp[4]}, Core {previewBalance.coreMaxHp}
                </p>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer py-1">
                <input
                  type="checkbox"
                  checked={startInWaiting}
                  onChange={(e) => setStartInWaiting(e.target.checked)}
                />
                Wait before starting
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() =>
                    postHost("new-round", {
                      expectedPlayers,
                      targetMinutes,
                      startInWaiting,
                    }).then((d) => {
                      if (d.ok) notify(`Round #${d.roundId} (${d.balance.factor}x)`);
                    })
                  }
                  className="min-h-[48px] px-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-semibold"
                >
                  Balanced ({previewBalance.factor}x)
                </button>
                <button
                  type="button"
                  onClick={() =>
                    postHost("new-round", {
                      expectedPlayers: 30,
                      targetMinutes: 4,
                      useDemoDefault1x: true,
                      startInWaiting,
                    }).then((d) => {
                      if (d.ok) notify(`Demo round #${d.roundId}`);
                    })
                  }
                  className="min-h-[48px] px-3 rounded-xl bg-white/10 hover:bg-white/15 text-xs text-white"
                >
                  Demo 1x
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmAction("reset")}
                  className="min-h-[48px] px-3 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-xs text-rose-200 flex items-center justify-center gap-1.5"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset
                </button>
              </div>
            </div>
          </section>

          {/* Simulated Crowd + Copy */}
          <section className="space-y-5">
            <div className="rounded-3xl strata-glass p-4 sm:p-5 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-sm font-medium text-white flex items-center gap-2">
                  <Users className="w-4 h-4 text-sky-300" />
                  Bots
                </h2>
                <p className="text-[11px] text-slate-400">
                  {r?.simEnabled ? `${simCount} bots at x${simSpeed}` : "Off. Use the Demo panel."}
                </p>
              </div>
            </div>

            <div className="rounded-3xl strata-glass p-4 sm:p-5 space-y-3">
              <h2 className="text-sm font-medium text-white">Round details</h2>
              <label className="block text-xs text-slate-400 space-y-1">
                <span>Prize</span>
                <input
                  type="text"
                  maxLength={240}
                  value={prizeDraft}
                  onChange={(e) => setPrizeDraft(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl bg-black/40 border border-white/15 px-3 text-sm text-white"
                />
              </label>
              <label className="block text-xs text-slate-400 space-y-1">
                <span>Charity</span>
                <input
                  type="text"
                  maxLength={160}
                  value={charityDraft}
                  onChange={(e) => setCharityDraft(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl bg-black/40 border border-white/15 px-3 text-sm text-white"
                />
              </label>
              <button
                type="button"
                onClick={() =>
                  postHost("copy", {
                    prizeText: prizeDraft,
                    charityName: charityDraft,
                  }).then((d) => {
                    if (d.ok) notify("Saved");
                  })
                }
                className="w-full sm:w-auto min-h-[44px] px-5 rounded-xl bg-white text-slate-950 text-xs font-semibold"
              >
                Save
              </button>
            </div>
          </section>
        </div>

        {/* Nickname Reports */}
        <section className="rounded-3xl strata-glass p-4 sm:p-5 space-y-4">
          <h2 className="text-sm font-medium text-white flex items-center gap-2">
            <Flag className="w-4 h-4 text-rose-300" />
            Reports
            {(dash?.reports.length ?? 0) > 0 && (
              <span className="rounded-full bg-rose-500/25 text-rose-200 px-2 py-0.5 text-xs font-semibold tabular-nums">
                {dash!.reports.length}
              </span>
            )}
          </h2>
          {(dash?.reports.length ?? 0) === 0 ? (
            <p className="text-xs text-slate-500 py-3 text-center">No open reports</p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {dash!.reports.map((rep) => (
                <div
                  key={rep.id}
                  className="rounded-2xl bg-rose-500/10 border border-rose-400/20 p-3.5 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-white">{rep.reportedNickname}</span>
                    <span className="text-slate-400">
                      {new Date(rep.createdAt).toLocaleTimeString()}
                    </span>
                  </div>
                  {rep.reason && <p className="text-xs text-slate-300">{rep.reason}</p>}
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() =>
                        postHost("moderate", {
                          deviceId: rep.reportedDeviceId,
                          action: "rename",
                          reportId: rep.id,
                        }).then((d) => {
                          if (d.ok) notify("Renamed");
                        })
                      }
                      className="min-h-[40px] px-3 rounded-xl bg-white/10 hover:bg-white/15 text-xs text-white"
                    >
                      Rename
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        postHost("moderate", {
                          deviceId: rep.reportedDeviceId,
                          action: "remove",
                          reportId: rep.id,
                        }).then((d) => {
                          if (d.ok) notify("Removed");
                        })
                      }
                      className="min-h-[40px] px-3 rounded-xl bg-rose-500 hover:bg-rose-400 text-xs font-medium text-white flex items-center gap-1"
                    >
                      <UserX className="w-3.5 h-3.5" />
                      Remove
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        postHost("moderate", {
                          deviceId: rep.reportedDeviceId,
                          action: "dismiss",
                          reportId: rep.id,
                        })
                      }
                      className="min-h-[40px] px-3 rounded-xl bg-white/5 text-xs text-slate-300"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Players List */}
        <section className="rounded-3xl strata-glass p-4 sm:p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-medium text-white">Players</h2>
            <button
              type="button"
              onClick={() => void fetchDash()}
              className="min-h-[40px] px-3 rounded-xl bg-white/5 hover:bg-white/10 text-xs text-slate-300 flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </button>
          </div>

          <div className="space-y-2">
            {(dash?.players || []).length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">No players yet</p>
            ) : (
              dash!.players.map((p) => (
                <div
                  key={p.deviceId}
                  className={`rounded-2xl bg-white/[0.03] border border-white/5 px-3.5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                    p.isRemoved ? "opacity-45" : ""
                  }`}
                >
                  <div className="flex items-center justify-between sm:justify-start gap-3 min-w-0">
                    <div className="min-w-0">
                      <span className="text-sm font-medium text-slate-100 truncate inline-block max-w-[180px] align-bottom">
                        {p.nickname}
                      </span>
                      {p.isSim && (
                        <span className="ml-2 rounded bg-sky-500/20 text-sky-200 px-1.5 py-0.5 text-[10px]">
                          Bot
                        </span>
                      )}
                      {p.isRemoved && (
                        <span className="ml-2 rounded bg-rose-500/20 text-rose-200 px-1.5 py-0.5 text-[10px]">
                          Removed
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-3 text-xs tabular-nums shrink-0">
                      <span className="text-slate-300">{p.taps} taps</span>
                      <span className="text-amber-300">{p.coins} coins</span>
                      <span className="text-white">{p.gems ?? 0} gems</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        postHost("graffiti/wipe", { deviceId: p.deviceId }).then((d) => {
                          if (d.ok) notify("Wiped drawings");
                        })
                      }
                      className="min-h-[40px] px-3 rounded-xl bg-white/5 hover:bg-white/10 text-xs text-slate-300"
                    >
                      Wipe drawing
                    </button>
                    {!p.isSim && !p.isRemoved && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            postHost("moderate", {
                              deviceId: p.deviceId,
                              action: "rename",
                            }).then((d) => {
                              if (d.ok) notify("Renamed");
                            })
                          }
                          className="min-h-[40px] px-3 rounded-xl bg-white/5 hover:bg-white/10 text-xs text-slate-300"
                        >
                          Rename
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            postHost("moderate", {
                              deviceId: p.deviceId,
                              action: "remove",
                            }).then((d) => {
                              if (d.ok) notify("Removed");
                            })
                          }
                          className="min-h-[40px] px-3 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-xs text-rose-200"
                        >
                          Remove
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </main>

      {/* Confirm Dialog */}
      {confirmAction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-sm rounded-3xl strata-glass border border-white/15 p-5 space-y-4">
            <h3 className="text-base font-medium text-white">
              {confirmAction === "reset" ? "Reset sphere?" : "Wipe all drawings and stamps?"}
            </h3>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="min-h-[48px] rounded-xl bg-white/10 text-sm text-slate-200"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const act = confirmAction;
                  setConfirmAction(null);
                  if (act === "reset") {
                    void postHost("reset").then((d) => {
                      if (d.ok) notify("Sphere reset");
                    });
                  } else {
                    void postHost("graffiti/wipe").then((d) => {
                      if (d.ok) notify("Drawings wiped");
                    });
                  }
                }}
                className="min-h-[48px] rounded-xl bg-rose-500 hover:bg-rose-400 text-sm font-semibold text-white"
              >
                Confirm
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
