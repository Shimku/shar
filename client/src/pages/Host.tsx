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
  Trash2,
  UserX,
  Users,
  X,
} from "lucide-react";
import {
  ALL_LAYERS,
  SHELL_LAYERS,
  computeAutoBalance,
  formatGbpSymbol,
} from "@shared/strata";
import { getHostToken, hostHeaders, setHostToken } from "@/strata/clientApi";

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
    totalTaps: number;
    graffitiWipes: number;
    layersBrokenCount: number;
  };
  charityTotalPence: number;
  roundCharityPence: number;
  players: {
    deviceId: string;
    nickname: string;
    taps: number;
    coins: number;
    isSim: boolean;
    isRemoved: boolean;
    lastSeenAt: number;
  }[];
  pendingStamps: {
    id: number;
    deviceId: string;
    nickname: string;
    layerIndex: number;
    previewDataUrl: string | null;
    cellCount: number;
    createdAt: string;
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
  };
}

export default function Host() {
  const [authorized, setAuthorized] = useState<boolean | null>(null);
  const [pinInput, setPinInput] = useState("");
  const [pinError, setPinError] = useState("");
  const [dash, setDash] = useState<HostDashboard | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Round creation controls
  const [expectedPlayers, setExpectedPlayers] = useState(30);
  const [targetMinutes, setTargetMinutes] = useState(4);
  const [startInWaiting, setStartInWaiting] = useState(false);

  // Copy controls
  const [prizeDraft, setPrizeDraft] = useState("");
  const [charityDraft, setCharityDraft] = useState("");
  const [copySyncedRoundId, setCopySyncedRoundId] = useState<number>(0);

  // Sim crowd controls
  const [simCount, setSimCount] = useState(20);
  const [simRate, setSimRate] = useState(2.0);
  const [simSynced, setSimSynced] = useState(false);

  // Confirmation modal
  const [confirmAction, setConfirmAction] = useState<null | "reset" | "wipe_all">(null);

  const notify = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2800);
  };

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
      if (!res.ok) return;
      const data = await res.json();
      setAuthorized(true);
      setDash(data as HostDashboard);
      if (data.round.id !== copySyncedRoundId) {
        setPrizeDraft(data.round.prizeText);
        setCharityDraft(data.round.charityName);
        setCopySyncedRoundId(data.round.id);
      }
      if (!simSynced) {
        setSimCount(data.round.simPlayerCount);
        setSimRate(data.round.simTapRate);
        setSimSynced(true);
      }
    } catch {
      // ignore transient poll failure
    }
  }, [copySyncedRoundId, simSynced]);

  useEffect(() => {
    fetch("/api/strata/host/check", { headers: hostHeaders() })
      .then((r) => r.json())
      .then((d) => {
        setAuthorized(Boolean(d?.authorized));
        if (d?.authorized) void fetchDash();
      })
      .catch(() => setAuthorized(false));
  }, []);

  useEffect(() => {
    if (!authorized) return;
    void fetchDash();
    const id = window.setInterval(() => void fetchDash(), 2000);
    return () => window.clearInterval(id);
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
      setPinError(data.error || "Incorrect PIN.");
      return;
    }
    if (data.token) setHostToken(data.token);
    setAuthorized(true);
    void fetchDash();
  };

  const postHost = async (path: string, body: Record<string, unknown> = {}) => {
    const res = await fetch(`/api/strata/host/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...hostHeaders() },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!data.ok) {
      notify(data.error || "Action failed.");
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
      notify("Could not download summary CSV.");
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `strata-round-${dash?.round.id ?? "summary"}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    notify("Round summary CSV downloaded.");
  };

  const previewBalance = computeAutoBalance(expectedPlayers, targetMinutes);

  if (authorized === null) {
    return (
      <div className="min-h-screen bg-[#06070b] flex items-center justify-center text-slate-400 text-sm">
        Checking host access...
      </div>
    );
  }

  if (!authorized) {
    return (
      <div className="min-h-screen bg-[#06070b] flex items-center justify-center p-5">
        <form
          onSubmit={handlePinSubmit}
          className="w-full max-w-sm rounded-3xl strata-glass border border-white/15 p-6 space-y-4"
        >
          <div className="flex items-center gap-2.5 text-white">
            <Lock className="w-5 h-5 text-amber-300" />
            <h1 className="text-lg font-medium">Strata Host Console</h1>
          </div>
          <p className="text-xs text-slate-400">
            Enter the host PIN to manage rounds, crowd simulation, graffiti, and sound slots.
          </p>
          <input
            type="password"
            inputMode="numeric"
            value={pinInput}
            onChange={(e) => setPinInput(e.target.value)}
            placeholder="Host PIN"
            className="w-full min-h-[48px] rounded-xl bg-white/5 border border-white/15 px-4 text-base text-white tracking-widest focus:outline-none focus:border-amber-400"
            autoFocus
          />
          {pinError && <p className="text-xs text-rose-400">{pinError}</p>}
          <button
            type="submit"
            className="w-full min-h-[48px] rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-semibold text-sm transition"
          >
            Unlock console
          </button>
          <div className="text-center pt-1">
            <Link href="/" className="text-xs text-slate-500 hover:text-slate-300">
              Back to game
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
    <div className="min-h-screen bg-[#06070b] text-slate-100 pb-16">
      {/* Header */}
      <header className="border-b border-white/10 bg-[#0a0c12]/90 backdrop-blur sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Shield className="w-5 h-5 text-amber-300" />
            <h1 className="text-base font-medium text-white">Strata Host Console</h1>
            {r && (
              <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-xs text-slate-300">
                Round #{r.id} · {r.status}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/host/sounds"
              className="min-h-[44px] px-3.5 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-medium text-white flex items-center gap-1.5"
            >
              <Music className="w-4 h-4 text-sky-300" />
              Sound Slots
            </Link>
            <Link
              href="/screen"
              className="min-h-[44px] px-3.5 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-medium text-white flex items-center gap-1.5"
            >
              <Monitor className="w-4 h-4 text-amber-300" />
              Big Screen
            </Link>
            <button
              type="button"
              onClick={handleExportCsv}
              className="min-h-[44px] px-3.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/30 text-xs font-medium text-emerald-200 flex items-center gap-1.5"
            >
              <Download className="w-4 h-4" />
              Export round summary
            </button>
            <Link
              href="/"
              className="min-h-[44px] px-3.5 rounded-xl bg-white/5 hover:bg-white/10 text-xs text-slate-300 flex items-center"
            >
              Play view
            </Link>
          </div>
        </div>
      </header>

      {toast && (
        <div className="fixed bottom-5 right-5 z-50 rounded-2xl bg-white text-slate-950 px-4 py-2.5 text-xs font-medium shadow-xl">
          {toast}
        </div>
      )}

      <main className="max-w-6xl mx-auto px-4 pt-6 space-y-6">
        {/* Top Row: Live Status + Health Panel */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div className="rounded-2xl strata-glass p-4">
            <p className="text-xs text-slate-400">Current layer</p>
            <p className="text-xl font-light text-white mt-1">{currentLayerName}</p>
            <p className="text-xs text-slate-400 mt-1 tabular-nums">
              {r?.totalTaps.toLocaleString() ?? 0} total taps · v{r?.version ?? 0}
            </p>
          </div>
          <div className="rounded-2xl strata-glass p-4">
            <p className="text-xs text-slate-400 flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-emerald-300" />
              Players seen (10s)
            </p>
            <p className="text-xl font-light text-white mt-1 tabular-nums">
              {dash?.health.playersSeen10s ?? 0}
            </p>
            <p className="text-xs text-slate-400 mt-1 tabular-nums">
              {dash?.health.reqPerSec ?? 0} req/s · {dash?.health.medianLatencyMs ?? 0} ms median
            </p>
          </div>
          <div className="rounded-2xl strata-glass p-4">
            <p className="text-xs text-slate-400">Given so far (demo total)</p>
            <p className="text-xl font-semibold text-emerald-300 mt-1 tabular-nums">
              {formatGbpSymbol(dash?.charityTotalPence ?? 0)}
            </p>
            <p className="text-xs text-slate-400 mt-1 truncate">
              {r?.charityName || "A charity chosen by the crowd"}
            </p>
          </div>
          <div className="rounded-2xl strata-glass p-4">
            <p className="text-xs text-slate-400">Pending moderation</p>
            <p className="text-xl font-light text-white mt-1 tabular-nums">
              {(dash?.pendingStamps.length ?? 0)} stamps · {(dash?.reports.length ?? 0)} reports
            </p>
            <p className="text-xs text-slate-400 mt-1">
              Graffiti wipes: {r?.graffitiWipes ?? 0}
            </p>
          </div>
        </div>

        {/* Winner Card (when Core is broken) */}
        {r?.status === "completed" && (
          <section className="rounded-3xl bg-amber-500/10 border border-amber-400/35 p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-xs uppercase tracking-widest text-amber-300">Round winner</p>
              <h2 className="text-2xl font-light text-white mt-1">
                {r.winnerNickname || "Unknown"} · Claim code:{" "}
                <span className="font-mono font-semibold text-amber-200">{r.claimCode}</span>
              </h2>
              <p className="text-xs text-slate-300 mt-1">
                Prize choice:{" "}
                <span className="font-medium text-white">
                  {r.prizeChoice === "keep"
                    ? "Keep the prize"
                    : r.prizeChoice === "charity"
                    ? "Give it to charity"
                    : r.prizeChoice === "split"
                    ? "Split it"
                    : "Not chosen yet"}
                </span>
              </p>
            </div>
            <button
              type="button"
              disabled={r.prizeDelivered}
              onClick={() =>
                postHost("prize-delivered").then((d) => {
                  if (d.ok) notify("Marked prize delivered.");
                })
              }
              className="min-h-[48px] px-5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-sm font-semibold disabled:opacity-50 flex items-center gap-2"
            >
              <Check className="w-4 h-4" />
              {r.prizeDelivered ? "Prize delivered" : "Mark prize delivered"}
            </button>
          </section>
        )}

        {/* Controls Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Live Round Controls + New Round Auto-Balance */}
          <section className="rounded-3xl strata-glass p-5 space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-medium text-white flex items-center gap-2">
                <Sliders className="w-4 h-4 text-amber-300" />
                Round controls
              </h2>
              <div className="flex items-center gap-2">
                {r?.status === "active" ? (
                  <button
                    type="button"
                    onClick={() =>
                      postHost("status", { status: "paused" }).then((d) => {
                        if (d.ok) notify("Round paused.");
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
                        if (d.ok) notify("Round live!");
                      })
                    }
                    className="min-h-[44px] px-3.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-40"
                  >
                    <Play className="w-4 h-4" />
                    {r?.status === "waiting" ? "Start round" : "Resume"}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() =>
                    postHost("force-next-layer").then((d) => {
                      if (d.ok) notify("Forced next layer.");
                    })
                  }
                  className="min-h-[44px] px-3.5 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-medium text-white flex items-center gap-1.5"
                >
                  <FastForward className="w-4 h-4" />
                  Force next layer
                </button>
              </div>
            </div>

            {/* New Round with Auto-balance Maths */}
            <div className="rounded-2xl bg-white/[0.03] border border-white/10 p-4 space-y-3">
              <h3 className="text-xs uppercase tracking-wider text-slate-400">
                New round & auto-balance
              </h3>
              <div className="grid grid-cols-2 gap-3">
                <label className="text-xs text-slate-300 space-y-1">
                  <span>Expected players</span>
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
                  <span>Target minutes</span>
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

              {/* Explicit Auto-Balance Maths */}
              <div className="rounded-xl bg-black/40 border border-white/10 p-3 text-[11px] text-slate-300 space-y-1 font-mono">
                <p>
                  Crowd pace: {previewBalance.expectedPlayers} players x{" "}
                  {previewBalance.assumedTapsPerPlayerPerSec} taps/s x{" "}
                  {Math.round(previewBalance.targetMinutes * 60)}s ={" "}
                  {previewBalance.targetTotalTaps.toLocaleString()} taps
                </p>
                <p>
                  Factor: {previewBalance.targetTotalTaps.toLocaleString()} /{" "}
                  {previewBalance.baseTotalHp.toLocaleString()} base HP ={" "}
                  <span className="text-amber-300 font-semibold">
                    {previewBalance.factor}x
                  </span>
                </p>
                <p className="text-slate-400">
                  Layer HP: Glass {previewBalance.layerMaxHp[0]}, Ice{" "}
                  {previewBalance.layerMaxHp[1]}, Stone {previewBalance.layerMaxHp[2]}, Metal{" "}
                  {previewBalance.layerMaxHp[3]}, Crystal {previewBalance.layerMaxHp[4]}, Core{" "}
                  {previewBalance.coreMaxHp} (total{" "}
                  {previewBalance.effectiveTotalHp.toLocaleString()} hits)
                </p>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={startInWaiting}
                  onChange={(e) => setStartInWaiting(e.target.checked)}
                />
                Start in Welcome screen (wait until you press Start round)
              </label>

              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={() =>
                    postHost("new-round", {
                      expectedPlayers,
                      targetMinutes,
                      startInWaiting,
                    }).then((d) => {
                      if (d.ok) notify(`Started round #${d.roundId} (${d.balance.factor}x).`);
                    })
                  }
                  className="flex-1 min-h-[48px] rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-semibold"
                >
                  New balanced round ({previewBalance.factor}x)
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
                      if (d.ok) notify(`Started 1x demo round #${d.roundId}.`);
                    })
                  }
                  className="min-h-[48px] px-3.5 rounded-xl bg-white/10 hover:bg-white/15 text-xs text-white"
                >
                  Demo 1x round
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmAction("reset")}
                  className="min-h-[48px] px-3.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-xs text-rose-200 flex items-center gap-1.5"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset sphere
                </button>
              </div>
            </div>
          </section>

          {/* Simulated Crowd + Prize & Charity Copy */}
          <section className="space-y-6">
            {/* Simulated Crowd */}
            <div className="rounded-3xl strata-glass p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-medium text-white flex items-center gap-2">
                    <Users className="w-4 h-4 text-sky-300" />
                    Simulated crowd
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Adds simulated players labelled "Sim" and displays the badge on /screen.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    postHost("sim", {
                      simEnabled: !r?.simEnabled,
                      simPlayerCount: simCount,
                      simTapRate: simRate,
                    }).then((d) => {
                      if (d.ok)
                        notify(d.simEnabled ? "Simulated crowd enabled." : "Simulated crowd off.");
                    })
                  }
                  className={`min-h-[48px] px-4 rounded-xl text-xs font-semibold transition ${
                    r?.simEnabled
                      ? "bg-sky-400 text-slate-950"
                      : "bg-white/10 text-white hover:bg-white/15"
                  }`}
                >
                  {r?.simEnabled ? "Crowd sim ON" : "Crowd sim OFF"}
                </button>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <label className="text-xs text-slate-300 space-y-1.5">
                  <div className="flex justify-between">
                    <span>Sim players</span>
                    <span className="tabular-nums text-white font-medium">{simCount}</span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={60}
                    value={simCount}
                    onChange={(e) => setSimCount(Number(e.target.value))}
                    onMouseUp={() =>
                      r?.simEnabled &&
                      postHost("sim", {
                        simEnabled: true,
                        simPlayerCount: simCount,
                        simTapRate: simRate,
                      })
                    }
                    className="w-full accent-sky-400"
                  />
                </label>

                <label className="text-xs text-slate-300 space-y-1.5">
                  <div className="flex justify-between">
                    <span>Taps / sec each</span>
                    <span className="tabular-nums text-white font-medium">
                      {simRate.toFixed(1)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.5}
                    max={6}
                    step={0.5}
                    value={simRate}
                    onChange={(e) => setSimRate(Number(e.target.value))}
                    onMouseUp={() =>
                      r?.simEnabled &&
                      postHost("sim", {
                        simEnabled: true,
                        simPlayerCount: simCount,
                        simTapRate: simRate,
                      })
                    }
                    className="w-full accent-sky-400"
                  />
                </label>
              </div>
            </div>

            {/* Prize & Charity Copy */}
            <div className="rounded-3xl strata-glass p-5 space-y-3">
              <h2 className="text-sm font-medium text-white">Prize & charity text</h2>
              <label className="block text-xs text-slate-400 space-y-1">
                <span>Prize text (shown as "Prize: ...")</span>
                <input
                  type="text"
                  maxLength={240}
                  value={prizeDraft}
                  onChange={(e) => setPrizeDraft(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl bg-black/40 border border-white/15 px-3 text-sm text-white"
                />
              </label>
              <label className="block text-xs text-slate-400 space-y-1">
                <span>Charity name</span>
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
                    if (d.ok) notify("Updated prize and charity text.");
                  })
                }
                className="min-h-[48px] px-4 rounded-xl bg-white text-slate-950 text-xs font-semibold"
              >
                Save copy
              </button>
            </div>
          </section>
        </div>

        {/* Graffiti Queue + Nickname Reports */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Graffiti Queue */}
          <section className="rounded-3xl strata-glass p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-medium text-white">Graffiti queue & wipes</h2>
              <button
                type="button"
                onClick={() => setConfirmAction("wipe_all")}
                className="min-h-[44px] px-3.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-xs text-rose-200 flex items-center gap-1.5"
              >
                <Eraser className="w-4 h-4" />
                Wipe all graffiti
              </button>
            </div>

            {(dash?.pendingStamps.length ?? 0) === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">
                No image stamps waiting for approval.
              </p>
            ) : (
              <div className="space-y-3">
                {dash!.pendingStamps.map((s) => (
                  <div
                    key={s.id}
                    className="rounded-2xl bg-white/[0.04] border border-white/10 p-3 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {s.previewDataUrl && (
                        <img
                          src={s.previewDataUrl}
                          alt={`Stamp by ${s.nickname}`}
                          className="w-16 h-16 rounded-xl object-cover border border-white/15 shrink-0 bg-black"
                        />
                      )}
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-white truncate">{s.nickname}</p>
                        <p className="text-xs text-slate-400">
                          {SHELL_LAYERS[s.layerIndex]?.name ?? "Layer"} · {s.cellCount} tiles
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          postHost(`stamps/${s.id}/review`, { approve: true }).then((d) => {
                            if (d.ok) notify("Stamp approved and applied to sphere.");
                          })
                        }
                        className="min-h-[44px] px-3.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-semibold"
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          postHost(`stamps/${s.id}/review`, { approve: false }).then((d) => {
                            if (d.ok) notify("Stamp rejected and deleted.");
                          })
                        }
                        className="min-h-[44px] px-3.5 rounded-xl bg-white/10 hover:bg-rose-500/30 text-xs text-white"
                      >
                        Reject
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Nickname Reports */}
          <section className="rounded-3xl strata-glass p-5 space-y-4">
            <h2 className="text-sm font-medium text-white flex items-center gap-2">
              <Flag className="w-4 h-4 text-rose-300" />
              Nickname reports
            </h2>
            {(dash?.reports.length ?? 0) === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">No open reports.</p>
            ) : (
              <div className="space-y-2.5">
                {dash!.reports.map((rep) => (
                  <div
                    key={rep.id}
                    className="rounded-2xl bg-rose-500/10 border border-rose-400/20 p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-white">{rep.reportedNickname}</span>
                      <span className="text-slate-400">
                        {new Date(rep.createdAt).toLocaleTimeString()}
                      </span>
                    </div>
                    {rep.reason && (
                      <p className="text-xs text-slate-300">Reason: {rep.reason}</p>
                    )}
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() =>
                          postHost("moderate", {
                            deviceId: rep.reportedDeviceId,
                            action: "rename",
                            reportId: rep.id,
                          }).then((d) => {
                            if (d.ok) notify("Player renamed to a friendly name.");
                          })
                        }
                        className="min-h-[40px] px-3 rounded-lg bg-white/10 hover:bg-white/15 text-xs text-white"
                      >
                        Rename randomly
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          postHost("moderate", {
                            deviceId: rep.reportedDeviceId,
                            action: "remove",
                            reportId: rep.id,
                          }).then((d) => {
                            if (d.ok) notify("Player removed and graffiti wiped.");
                          })
                        }
                        className="min-h-[40px] px-3 rounded-lg bg-rose-500 hover:bg-rose-400 text-xs font-medium text-white flex items-center gap-1"
                      >
                        <UserX className="w-3.5 h-3.5" />
                        Remove & wipe graffiti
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
                        className="min-h-[40px] px-3 rounded-lg bg-white/5 text-xs text-slate-300"
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Players List (with Sim labels & Wipe player graffiti) */}
        <section className="rounded-3xl strata-glass p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-medium text-white">Players in current round</h2>
            <button
              type="button"
              onClick={() => void fetchDash()}
              className="min-h-[40px] px-3 rounded-xl bg-white/5 hover:bg-white/10 text-xs text-slate-300 flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-slate-400 border-b border-white/10">
                <tr>
                  <th className="py-2 pr-3">Player</th>
                  <th className="py-2 pr-3">Taps</th>
                  <th className="py-2 pr-3">Coins</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {(dash?.players || []).map((p) => (
                  <tr key={p.deviceId} className={p.isRemoved ? "opacity-45" : ""}>
                    <td className="py-2.5 pr-3 font-medium text-slate-100">
                      {p.nickname}
                      {p.isSim && (
                        <span className="ml-2 rounded bg-sky-500/20 text-sky-200 px-1.5 py-0.5 text-[10px]">
                          Sim
                        </span>
                      )}
                      {p.isRemoved && (
                        <span className="ml-2 rounded bg-rose-500/20 text-rose-200 px-1.5 py-0.5 text-[10px]">
                          Removed
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 tabular-nums text-slate-300">{p.taps}</td>
                    <td className="py-2.5 pr-3 tabular-nums text-amber-300">{p.coins}</td>
                    <td className="py-2.5 text-right space-x-1.5 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() =>
                          postHost("graffiti/wipe", { deviceId: p.deviceId }).then((d) => {
                            if (d.ok) notify(`Wiped ${d.wipedCells} painted tiles.`);
                          })
                        }
                        className="min-h-[36px] px-2.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300"
                      >
                        Wipe graffiti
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
                                if (d.ok) notify("Player renamed.");
                              })
                            }
                            className="min-h-[36px] px-2.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300"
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
                                if (d.ok) notify("Player removed.");
                              })
                            }
                            className="min-h-[36px] px-2.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-200"
                          >
                            Remove
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </main>

      {/* Confirm Dialog */}
      {confirmAction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-sm rounded-3xl strata-glass border border-white/15 p-5 space-y-4">
            <h3 className="text-base font-medium text-white">
              {confirmAction === "reset" ? "Reset the sphere?" : "Wipe all graffiti?"}
            </h3>
            <p className="text-xs text-slate-400">
              {confirmAction === "reset"
                ? "This starts a fresh sphere for everyone immediately."
                : "This clears every painted tile and approved stamp across the sphere."}
            </p>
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
                      if (d.ok) notify("Sphere reset.");
                    });
                  } else {
                    void postHost("graffiti/wipe").then((d) => {
                      if (d.ok) notify(`Wiped ${d.wipedCells} painted tiles.`);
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
