import React, { useEffect, useState } from "react";
import { Link } from "wouter";
import {
  Check,
  Flag,
  Heart,
  Info,
  Monitor,
  Shield,
  SlidersHorizontal,
  Sparkles,
  User,
  Video,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type { StrataPrefs } from "./clientApi";

interface PublicPlayerRow {
  deviceId: string;
  nickname: string;
  taps: number;
  isSim: boolean;
}

export function ProfileModal({
  open,
  onClose,
  deviceId,
  nickname,
  onNicknameUpdated,
  onToast,
}: {
  open: boolean;
  onClose: () => void;
  deviceId: string;
  nickname: string;
  onNicknameUpdated: (nick: string) => void;
  onToast: (msg: string) => void;
}) {
  const [draft, setDraft] = useState(nickname);
  const [saving, setSaving] = useState(false);
  const [players, setPlayers] = useState<PublicPlayerRow[]>([]);
  const [reportingTarget, setReportingTarget] = useState<{
    deviceId: string;
    nickname: string;
  } | null>(null);
  const [reason, setReason] = useState("");
  const [reportBusy, setReportBusy] = useState(false);

  useEffect(() => {
    setDraft(nickname);
    if (!open) return;
    fetch("/api/strata/players")
      .then((r) => r.json())
      .then((d) => {
        if (d?.ok && Array.isArray(d.players)) setPlayers(d.players);
      })
      .catch(() => {});
  }, [open, nickname]);

  if (!open) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/strata/player/nickname", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceId, nickname: draft }),
      });
      const data = await res.json();
      if (!data.ok) {
        onToast(data.error || "Could not update nickname.");
        return;
      }
      onNicknameUpdated(data.nickname);
      onToast(`Nickname set to ${data.nickname}`);
    } catch {
      onToast("Connection needed to update nickname.");
    } finally {
      setSaving(false);
    }
  };

  const handleReportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportingTarget) return;
    setReportBusy(true);
    try {
      const res = await fetch("/api/strata/report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reporterDeviceId: deviceId,
          reportedDeviceId: reportingTarget.deviceId,
          reason,
        }),
      });
      const data = await res.json();
      if (data.ok) {
        onToast("Report sent to the host.");
        setReportingTarget(null);
        setReason("");
      } else {
        onToast(data.error || "Could not send report.");
      }
    } catch {
      onToast("Connection needed to submit a report.");
    } finally {
      setReportBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-3xl strata-glass border border-white/15 p-5 max-h-[85vh] overflow-y-auto shadow-2xl">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-base font-medium text-white flex items-center gap-2">
            <User className="w-4 h-4 text-slate-300" />
            Your nickname
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="tap-target flex items-center justify-center rounded-full bg-white/5 hover:bg-white/10 text-slate-300"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="space-y-3">
          <div className="flex gap-2">
            <input
              type="text"
              maxLength={16}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Quiet Otter"
              className="flex-1 min-h-[48px] rounded-xl bg-white/5 border border-white/15 px-3.5 text-sm text-white focus:outline-none focus:border-amber-400"
            />
            <button
              type="submit"
              disabled={saving}
              className="min-h-[48px] px-4 rounded-xl bg-white text-slate-950 text-sm font-medium disabled:opacity-50"
            >
              Save
            </button>
          </div>
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Max 16 characters. Anonymous, no sign-up.</span>
            <button
              type="button"
              onClick={() => setReportingTarget({ deviceId, nickname })}
              className="text-rose-300/80 hover:text-rose-200 underline underline-offset-2 py-1"
            >
              Report this nickname
            </button>
          </div>
        </form>

        {/* Public players list with Report this nickname button */}
        <div className="mt-5 pt-4 border-t border-white/10">
          <h3 className="text-xs uppercase tracking-wider text-slate-400 mb-2.5">
            Excavators in this round
          </h3>
          {players.length === 0 ? (
            <p className="text-xs text-slate-500">No players listed yet.</p>
          ) : (
            <div className="space-y-1.5 max-h-52 overflow-y-auto pr-1">
              {players.map((p) => (
                <div
                  key={p.deviceId}
                  className="flex items-center justify-between gap-2 rounded-xl bg-white/[0.03] px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <span className="text-slate-100 font-medium truncate inline-block max-w-[140px] align-bottom">
                      {p.nickname}
                    </span>
                    {p.isSim && (
                      <span className="ml-1.5 rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-slate-400">
                        Sim
                      </span>
                    )}
                    <span className="ml-2 text-slate-500 tabular-nums">{p.taps} taps</span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setReportingTarget({ deviceId: p.deviceId, nickname: p.nickname })
                    }
                    className="min-h-[36px] px-2.5 rounded-lg bg-white/5 hover:bg-rose-500/20 text-[11px] text-slate-300 hover:text-rose-200 flex items-center gap-1 shrink-0"
                  >
                    <Flag className="w-3 h-3" />
                    Report this nickname
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {reportingTarget && (
          <form
            onSubmit={handleReportSubmit}
            className="mt-4 rounded-2xl bg-rose-500/10 border border-rose-400/25 p-3.5 space-y-2.5"
          >
            <p className="text-xs text-rose-100 font-medium">
              Report "{reportingTarget.nickname}" to the host
            </p>
            <input
              type="text"
              maxLength={160}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Optional short reason"
              className="w-full min-h-[44px] rounded-xl bg-black/40 border border-white/15 px-3 text-xs text-white"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReportingTarget(null)}
                className="min-h-[40px] px-3 rounded-lg bg-white/10 text-xs text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={reportBusy}
                className="min-h-[40px] px-3.5 rounded-lg bg-rose-500 hover:bg-rose-400 text-xs font-medium text-white"
              >
                Send report
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

export function SettingsModal({
  open,
  onClose,
  prefs,
  onUpdatePrefs,
}: {
  open: boolean;
  onClose: () => void;
  prefs: StrataPrefs;
  onUpdatePrefs: (patch: Partial<StrataPrefs>) => void;
}) {
  if (!open) return null;

  const ToggleRow = ({
    label,
    desc,
    checked,
    onChange,
  }: {
    label: string;
    desc: string;
    checked: boolean;
    onChange: (v: boolean) => void;
  }) => (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className="w-full min-h-[56px] flex items-center justify-between gap-3 rounded-2xl bg-white/[0.04] hover:bg-white/[0.07] px-4 py-3 text-left transition"
    >
      <div>
        <p className="text-sm font-medium text-white">{label}</p>
        <p className="text-xs text-slate-400">{desc}</p>
      </div>
      <span
        className={`w-11 h-6 rounded-full p-0.5 transition shrink-0 ${
          checked ? "bg-amber-400" : "bg-white/15"
        }`}
      >
        <span
          className={`block w-5 h-5 rounded-full bg-slate-950 transition-transform ${
            checked ? "translate-x-5" : "translate-x-0"
          }`}
        />
      </span>
    </button>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-3xl strata-glass border border-white/15 p-5 shadow-2xl">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-base font-medium text-white flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-slate-300" />
            Preferences
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="tap-target flex items-center justify-center rounded-full bg-white/5 hover:bg-white/10 text-slate-300"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-2.5">
          <ToggleRow
            label="Sound"
            desc="Material taps, breaks, and layer ambience"
            checked={prefs.soundEnabled}
            onChange={(soundEnabled) => onUpdatePrefs({ soundEnabled })}
          />
          <ToggleRow
            label="Haptics"
            desc="Light vibration on supported phones"
            checked={prefs.hapticsEnabled}
            onChange={(hapticsEnabled) => onUpdatePrefs({ hapticsEnabled })}
          />
          <ToggleRow
            label="Reduced motion"
            desc="Disables screen shake and drifting dust"
            checked={prefs.reducedMotion}
            onChange={(reducedMotion) => onUpdatePrefs({ reducedMotion })}
          />
          <ToggleRow
            label="Lite mode"
            desc="Fewer particles and simpler backdrop. Keeps paint and stamps visible."
            checked={prefs.liteMode}
            onChange={(liteMode) => onUpdatePrefs({ liteMode })}
          />
        </div>

        <div className="mt-5 pt-4 border-t border-white/10 grid grid-cols-2 gap-2 text-xs">
          <Link
            href="/about"
            className="min-h-[48px] rounded-xl bg-white/5 hover:bg-white/10 px-3 flex items-center gap-2 text-slate-200"
          >
            <Info className="w-4 h-4 text-slate-400" />
            About & charity
          </Link>
          <Link
            href="/screen"
            className="min-h-[48px] rounded-xl bg-white/5 hover:bg-white/10 px-3 flex items-center gap-2 text-slate-200"
          >
            <Monitor className="w-4 h-4 text-slate-400" />
            Big screen
          </Link>
          <Link
            href="/clips"
            className="min-h-[48px] rounded-xl bg-white/5 hover:bg-white/10 px-3 flex items-center gap-2 text-slate-200"
          >
            <Video className="w-4 h-4 text-slate-400" />
            Clip Studio
          </Link>
          <Link
            href="/host"
            className="min-h-[48px] rounded-xl bg-white/5 hover:bg-white/10 px-3 flex items-center gap-2 text-slate-200"
          >
            <Shield className="w-4 h-4 text-slate-400" />
            Host console
          </Link>
        </div>
      </div>
    </div>
  );
}

export function CoreRevealOverlay({
  showCinematic,
  winner,
  prizeText,
  myTaps,
  deviceId,
  onChoiceSaved,
  onToast,
}: {
  showCinematic: boolean;
  winner: {
    nickname: string | null;
    isMe: boolean;
    claimCode: string | null;
    prizeChoice: "keep" | "charity" | "split" | null;
    prizeDelivered: boolean;
  } | null;
  prizeText: string;
  myTaps: number;
  deviceId: string;
  onChoiceSaved: (choice: "keep" | "charity" | "split") => void;
  onToast: (msg: string) => void;
}) {
  const [choiceBusy, setChoiceBusy] = useState(false);

  if (!showCinematic && !winner) return null;

  const choosePrize = async (choice: "keep" | "charity" | "split") => {
    setChoiceBusy(true);
    try {
      const res = await fetch("/api/strata/winner/choice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceId, choice }),
      });
      const data = await res.json();
      if (data.ok) {
        onChoiceSaved(choice);
        onToast("Your prize choice has been shared with the host.");
      } else {
        onToast(data.error || "Could not save prize choice.");
      }
    } catch {
      onToast("Connection needed to save your choice.");
    } finally {
      setChoiceBusy(false);
    }
  };

  return (
    <>
      {showCinematic && (
        <div
          className="fixed inset-0 z-40 pointer-events-none animate-core-flood"
          style={{
            background:
              "radial-gradient(circle at center, rgba(255,244,204,1) 0%, rgba(251,191,36,0.92) 45%, rgba(217,119,6,0.85) 100%)",
          }}
        />
      )}

      {!showCinematic && winner && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/75 backdrop-blur-md p-5">
          <div className="w-full max-w-md rounded-3xl strata-glass border border-amber-400/25 p-6 text-center shadow-2xl">
            <div className="w-12 h-12 rounded-2xl bg-amber-400/15 border border-amber-400/35 flex items-center justify-center mx-auto mb-4">
              {winner.isMe ? (
                <Sparkles className="w-6 h-6 text-amber-300" />
              ) : (
                <Heart className="w-6 h-6 text-amber-300" />
              )}
            </div>

            {winner.isMe ? (
              <>
                <h2 className="text-2xl font-light tracking-tight text-white">
                  You broke the core
                </h2>
                <p className="text-sm text-amber-200/90 mt-2">Prize: {prizeText}</p>

                {winner.claimCode && (
                  <div className="mt-5 rounded-2xl bg-amber-400/10 border border-amber-400/30 py-4 px-5">
                    <p className="text-[11px] uppercase tracking-widest text-amber-300/80">
                      Claim code
                    </p>
                    <p className="text-3xl font-mono font-semibold tracking-[0.22em] text-amber-200 mt-1">
                      {winner.claimCode}
                    </p>
                    <p className="text-xs text-slate-400 mt-2">
                      Show this code to the host.
                    </p>
                  </div>
                )}

                <div className="mt-5">
                  <p className="text-xs text-slate-300 mb-2.5">
                    What would you like to do with the prize?
                  </p>
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        { id: "keep", label: "Keep the prize" },
                        { id: "charity", label: "Give it to charity" },
                        { id: "split", label: "Split it" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={choiceBusy}
                        onClick={() => choosePrize(opt.id)}
                        className={`min-h-[48px] px-2 rounded-xl text-xs font-medium border transition ${
                          winner.prizeChoice === opt.id
                            ? "bg-amber-400 text-slate-950 border-amber-300"
                            : "bg-white/5 text-slate-200 border-white/10 hover:bg-white/10"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  {winner.prizeDelivered && (
                    <p className="mt-3 text-xs text-emerald-300 flex items-center justify-center gap-1">
                      <Check className="w-3.5 h-3.5" />
                      Marked delivered by the host
                    </p>
                  )}
                </div>
              </>
            ) : (
              <>
                <h2 className="text-2xl font-light tracking-tight text-white">
                  Thank you for breaking Shar
                </h2>
                <p className="text-sm text-amber-200/90 mt-2">
                  {winner.nickname || "A player"} broke the core
                </p>
                <p className="text-xs text-slate-400 mt-1">Prize: {prizeText}</p>
                <div className="mt-5 rounded-2xl bg-white/5 border border-white/10 py-4 px-5">
                  <p className="text-xs text-slate-400">Your contribution</p>
                  <p className="text-2xl font-light text-white tabular-nums mt-0.5">
                    {myTaps.toLocaleString()} taps
                  </p>
                </div>
              </>
            )}

            <p className="mt-5 text-[11px] text-slate-500">
              Wait here for the host to start the next round.
            </p>
          </div>
        </div>
      )}
    </>
  );
}
