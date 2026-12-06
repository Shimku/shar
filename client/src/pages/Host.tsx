import React, { useCallback, useEffect, useState } from "react";
import { Link } from "wouter";
import {
  Activity,
  Check,
  Download,
  Eraser,
  FastForward,
  Flag,
  ImagePlus,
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
  X,
} from "lucide-react";
import {
  ALL_LAYERS,
  SHELL_LAYERS,
  computeAutoBalance,
  formatGbp,
  formatGbpSymbol,
} from "@shared/strata";
import { hostHeaders, setHostToken } from "@/strata/clientApi";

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
    centerCellIndex: number;
    layerIndex: number;
    previewDataUrl: string | null;
    paymentMethod: "coins" | "demo_paid";
    coinsSpent: number;
    paidPence: number;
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
    a.download = `shar-round-${dash?.round.id ?? "summary"}.csv`;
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
            <h1 className="text-lg font-medium">Shar Host Console</h1>
          </div>
          <p className="text-xs text-slate-400">
            Enter the host PIN to approve stamps and manage rounds, crowd simulation, and sound slots.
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
              Back to Shar
            </Link>
          </div>
        </form>
      </div>
    );
  }

  const r = dash?.round;
  const pendingCount = dash?.pendingStamps.length ?? 0;
  const currentLayerName =
    r && r.currentLayer < ALL_LAYERS.length
      ? ALL_LAYERS[r.currentLayer].name
      : "Core broken";

  return (
    <div className="min-h-screen bg-[#06070b] text-slate-100 pb-16">
      {/* Header */}
      <header className="border-b border-white/10 bg-[#0a0c12]/95 backdrop-blur sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-3.5 sm:px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Shield className="w-5 h-5 text-amber-300 shrink-0" />
              <h1 className="text-base font-medium text-white truncate">Shar Host</h1>
              {r && (
                <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] text-slate-300 shrink-0">
                  #{r.id} · {r.status}
                </span>
              )}
              {pendingCount > 0 && (
                <span className="rounded-full bg-amber-400 text-slate-950 px-2 py-0.5 text-[11px] font-semibold tabular-nums shrink-0">
                  {pendingCount} pending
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
              Play view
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
        {/* FIRST PANEL: Stamp Approval Queue (phone-first, large previews, big buttons, pending count badge) */}
        <section className="rounded-3xl strata-glass border border-white/15 p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5">
              <ImagePlus className="w-5 h-5 text-amber-300" />
              <h2 className="text-base font-medium text-white">Stamp approval queue</h2>
              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-semibold tabular-nums ${
                  pendingCount > 0
                    ? "bg-amber-400 text-slate-950"
                    : "bg-white/10 text-slate-400"
                }`}
              >
                {pendingCount}
              </span>
            </div>

            <button
              type="button"
              onClick={() => setConfirmAction("wipe_all")}
              className="min-h-[44px] px-3.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-xs text-rose-200 flex items-center gap-1.5"
            >
              <Eraser className="w-4 h-4" />
              Wipe all paint & stamps
            </button>
          </div>

          {pendingCount === 0 ? (
            <div className="rounded-2xl bg-white/[0.02] border border-white/5 py-7 px-4 text-center">
              <p className="text-sm text-slate-400">No stamps waiting for approval.</p>
              <p className="text-xs text-slate-500 mt-1">
                New single-tile stamps appear here automatically every 2 seconds.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {dash!.pendingStamps.map((s) => (
                <div
                  key={s.id}
                  className="rounded-2xl bg-white/[0.04] border border-white/12 p-4 flex flex-col gap-3.5"
                >
                  <div className="flex flex-col sm:flex-row items-center sm:items-start gap-4">
                    {s.previewDataUrl ? (
                      <div className="w-full sm:w-44 aspect-square rounded-2xl overflow-hidden bg-black border border-white/15 shrink-0 flex items-center justify-center">
                        <img
                          src={s.previewDataUrl}
                          alt={`Stamp by ${s.nickname}`}
                          className="w-full h-full object-contain"
                        />
                      </div>
                    ) : (
                      <div className="w-full sm:w-44 aspect-square rounded-2xl bg-white/5 flex items-center justify-center text-xs text-slate-500 shrink-0">
                        No preview
                      </div>
                    )}

                    <div className="w-full min-w-0 space-y-1.5 text-left">
                      <p className="text-base font-medium text-white truncate">{s.nickname}</p>
                      <p className="text-xs text-slate-300">
                        {SHELL_LAYERS[s.layerIndex]?.name ?? "Layer"} · Tile #{s.centerCellIndex}
                      </p>
                      <p className="text-xs text-slate-400">
                        {s.paymentMethod === "coins"
                          ? `Paid ${s.coinsSpent} coins (refunded if rejected)`
                          : `Paid ${formatGbp(s.paidPence)} demo (shows "Not approved" if rejected)`}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {new Date(s.createdAt).toLocaleTimeString()}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() =>
                        postHost(`stamps/${s.id}/review`, { approve: true }).then((d) => {
                          if (d.ok) notify("Stamp approved and live on the sphere.");
                        })
                      }
                      className="min-h-[54px] rounded-2xl bg-emerald-400 hover:bg-emerald-300 active:scale-[0.98] text-slate-950 text-sm font-semibold flex items-center justify-center gap-2 transition"
                    >
                      <Check className="w-5 h-5" />
                      Approve
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        postHost(`stamps/${s.id}/review`, { approve: false }).then((d) => {
                          if (d.ok) {
                            notify(
                              d.refundedCoins > 0
                                ? `Stamp rejected. ${d.refundedCoins} coins refunded.`
                                : "Stamp rejected."
                            );
                          }
                        })
                      }
                      className="min-h-[54px] rounded-2xl bg-rose-500/20 hover:bg-rose-500/35 active:scale-[0.98] border border-rose-400/35 text-rose-100 text-sm font-semibold flex items-center justify-center gap-2 transition"
                    >
                      <X className="w-5 h-5" />
                      Reject
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Winner Card (when Core is broken) */}
        {r?.status === "completed" && (
          <section className="rounded-3xl bg-amber-500/10 border border-amber-400/35 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <p className="text-xs uppercase tracking-widest text-amber-300">Round winner</p>
              <h2 className="text-xl sm:text-2xl font-light text-white mt-1">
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
              className="min-h-[48px] px-5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-sm font-semibold disabled:opacity-50 flex items-center justify-center gap-2"
            >
              <Check className="w-4 h-4" />
              {r.prizeDelivered ? "Prize delivered" : "Mark prize delivered"}
            </button>
          </section>
        )}

        {/* Live Status + Health Panel (2x2 on phone, 4-col on desktop) */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="rounded-2xl strata-glass p-3.5 sm:p-4">
            <p className="text-xs text-slate-400">Current layer</p>
            <p className="text-lg sm:text-xl font-light text-white mt-1">{currentLayerName}</p>
            <p className="text-[11px] sm:text-xs text-slate-400 mt-1 tabular-nums">
              {r?.totalTaps.toLocaleString() ?? 0} taps · v{r?.version ?? 0}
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
              {dash?.health.reqPerSec ?? 0} req/s · {dash?.health.medianLatencyMs ?? 0} ms
            </p>
          </div>
          <div className="rounded-2xl strata-glass p-3.5 sm:p-4">
            <p className="text-xs text-slate-400">Charity (demo)</p>
            <p className="text-lg sm:text-xl font-semibold text-emerald-300 mt-1 tabular-nums">
              {formatGbpSymbol(dash?.charityTotalPence ?? 0)}
            </p>
            <p className="text-[11px] sm:text-xs text-slate-400 mt-1 truncate">
              {r?.charityName || "A charity chosen by the crowd"}
            </p>
          </div>
          <div className="rounded-2xl strata-glass p-3.5 sm:p-4">
            <p className="text-xs text-slate-400">Moderation</p>
            <p className="text-lg sm:text-xl font-light text-white mt-1 tabular-nums">
              {pendingCount} stamps · {dash?.reports.length ?? 0} reports
            </p>
            <p className="text-[11px] sm:text-xs text-slate-400 mt-1">
              Wipes: {r?.graffitiWipes ?? 0}
            </p>
          </div>
        </div>

        {/* Controls Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Live Round Controls + New Round Auto-Balance */}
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

              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer py-1">
                <input
                  type="checkbox"
                  checked={startInWaiting}
                  onChange={(e) => setStartInWaiting(e.target.checked)}
                />
                Start in Welcome screen (wait until you press Start round)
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
                      if (d.ok) notify(`Started round #${d.roundId} (${d.balance.factor}x).`);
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
                      if (d.ok) notify(`Started 1x demo round #${d.roundId}.`);
                    })
                  }
                  className="min-h-[48px] px-3 rounded-xl bg-white/10 hover:bg-white/15 text-xs text-white"
                >
                  Demo 1x round
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmAction("reset")}
                  className="min-h-[48px] px-3 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-xs text-rose-200 flex items-center justify-center gap-1.5"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset sphere
                </button>
              </div>
            </div>
          </section>

          {/* Simulated Crowd + Prize & Charity Copy */}
          <section className="space-y-5">
            {/* Simulated Crowd */}
            <div className="rounded-3xl strata-glass p-4 sm:p-5 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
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
                  className={`min-h-[48px] px-4 rounded-xl text-xs font-semibold shrink-0 transition ${
                    r?.simEnabled
                      ? "bg-sky-400 text-slate-950"
                      : "bg-white/10 text-white hover:bg-white/15"
                  }`}
                >
                  {r?.simEnabled ? "Sim ON" : "Sim OFF"}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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
                    onPointerUp={() =>
                      r?.simEnabled &&
                      void postHost("sim", {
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
                    onPointerUp={() =>
                      r?.simEnabled &&
                      void postHost("sim", {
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
            <div className="rounded-3xl strata-glass p-4 sm:p-5 space-y-3">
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
                className="w-full sm:w-auto min-h-[48px] px-5 rounded-xl bg-white text-slate-950 text-xs font-semibold"
              >
                Save copy
              </button>
            </div>
          </section>
        </div>

        {/* Nickname Reports */}
        <section className="rounded-3xl strata-glass p-4 sm:p-5 space-y-4">
          <h2 className="text-sm font-medium text-white flex items-center gap-2">
            <Flag className="w-4 h-4 text-rose-300" />
            Nickname reports
            {(dash?.reports.length ?? 0) > 0 && (
              <span className="rounded-full bg-rose-500/25 text-rose-200 px-2 py-0.5 text-xs font-semibold tabular-nums">
                {dash!.reports.length}
              </span>
            )}
          </h2>
          {(dash?.reports.length ?? 0) === 0 ? (
            <p className="text-xs text-slate-500 py-3 text-center">No open reports.</p>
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
                      className="min-h-[44px] px-3 rounded-xl bg-white/10 hover:bg-white/15 text-xs text-white"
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
                      className="min-h-[44px] px-3 rounded-xl bg-rose-500 hover:bg-rose-400 text-xs font-medium text-white flex items-center gap-1"
                    >
                      <UserX className="w-3.5 h-3.5" />
                      Remove & wipe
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
                      className="min-h-[44px] px-3 rounded-xl bg-white/5 text-xs text-slate-300"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Players List (phone-friendly cards + desktop rows) */}
        <section className="rounded-3xl strata-glass p-4 sm:p-5">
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

          <div className="space-y-2">
            {(dash?.players || []).length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">No players yet.</p>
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
                          Sim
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
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        postHost("graffiti/wipe", { deviceId: p.deviceId }).then((d) => {
                          if (d.ok) notify(`Wiped ${d.wipedCells} painted tiles.`);
                        })
                      }
                      className="min-h-[40px] px-3 rounded-xl bg-white/5 hover:bg-white/10 text-xs text-slate-300"
                    >
                      Wipe paint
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
                              if (d.ok) notify("Player removed.");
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
              {confirmAction === "reset" ? "Reset the sphere?" : "Wipe all paint and stamps?"}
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
