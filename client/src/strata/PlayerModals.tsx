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
  X,
} from "lucide-react";
import type { SharPrefs } from "./clientApi";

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
  onOpenSettings,
  onToast,
}: {
  open: boolean;
  onClose: () => void;
  deviceId: string;
  nickname: string;
  onNicknameUpdated: (nick: string) => void;
  onOpenSettings?: () => void;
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
        onToast(data.error || "Invalid name");
        return;
      }
      onNicknameUpdated(data.nickname);
      onToast(data.nickname);
    } catch {
      onToast("Offline");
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
        onToast("Reported");
        setReportingTarget(null);
        setReason("");
      } else {
        onToast(data.error || "Could not report");
      }
    } catch {
      onToast("Offline");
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
            Name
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

        <form onSubmit={handleSave} className="flex gap-2">
          <input
            type="text"
            maxLength={16}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Quiet Otter"
            className="flex-1 min-h-[46px] rounded-xl bg-white/5 border border-white/15 px-3.5 text-sm text-white focus:outline-none focus:border-amber-400"
          />
          <button
            type="submit"
            disabled={saving}
            className="min-h-[46px] px-4 rounded-xl bg-white text-slate-950 text-sm font-medium disabled:opacity-50"
          >
            Save
          </button>
        </form>

        <div className="mt-5 pt-4 border-t border-white/10">
          <h3 className="text-xs uppercase tracking-wider text-slate-400 mb-2.5">
            Players
          </h3>
          {players.length === 0 ? (
            <p className="text-xs text-slate-500">None yet</p>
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
                    <span className="ml-2 text-slate-500 tabular-nums">{p.taps}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setReportingTarget({ deviceId: p.deviceId, nickname: p.nickname })
                    }
                    className="min-h-[34px] px-2.5 rounded-lg bg-white/5 hover:bg-rose-500/20 text-[11px] text-slate-300 hover:text-rose-200 flex items-center gap-1 shrink-0"
                  >
                    <Flag className="w-3 h-3" />
                    Report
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
              Report {reportingTarget.nickname}
            </p>
            <input
              type="text"
              maxLength={160}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Reason"
              className="w-full min-h-[42px] rounded-xl bg-black/40 border border-white/15 px-3 text-xs text-white"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReportingTarget(null)}
                className="min-h-[38px] px-3 rounded-lg bg-white/10 text-xs text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={reportBusy}
                className="min-h-[38px] px-3.5 rounded-lg bg-rose-500 hover:bg-rose-400 text-xs font-medium text-white"
              >
                Send
              </button>
            </div>
          </form>
        )}

        <div className="mt-4 pt-3 border-t border-white/10 grid grid-cols-2 gap-2 text-xs">
          {onOpenSettings && (
            <button
              type="button"
              onClick={onOpenSettings}
              className="col-span-2 min-h-[40px] rounded-xl bg-white/5 hover:bg-white/10 px-3 flex items-center gap-2 text-slate-200"
            >
              <SlidersHorizontal className="w-4 h-4 text-slate-400" />
              Settings
            </button>
          )}
          <Link
            href="/about"
            className="min-h-[40px] rounded-xl bg-white/5 hover:bg-white/10 px-3 flex items-center gap-2 text-slate-200"
          >
            <Info className="w-4 h-4 text-slate-400" />
            About
          </Link>
          <Link
            href="/screen"
            className="min-h-[40px] rounded-xl bg-white/5 hover:bg-white/10 px-3 flex items-center gap-2 text-slate-200"
          >
            <Monitor className="w-4 h-4 text-slate-400" />
            Screen
          </Link>
          <Link
            href="/clips"
            className="min-h-[40px] rounded-xl bg-white/5 hover:bg-white/10 px-3 flex items-center gap-2 text-slate-200"
          >
            <Video className="w-4 h-4 text-slate-400" />
            Clips
          </Link>
          <Link
            href="/host"
            className="min-h-[40px] rounded-xl bg-white/5 hover:bg-white/10 px-3 flex items-center gap-2 text-slate-200"
          >
            <Shield className="w-4 h-4 text-slate-400" />
            Host
          </Link>
        </div>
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
  prefs: SharPrefs;
  onUpdatePrefs: (patch: Partial<SharPrefs>) => void;
}) {
  if (!open) return null;

  const ToggleRow = ({
    label,
    checked,
    onChange,
  }: {
    label: string;
    checked: boolean;
    onChange: (v: boolean) => void;
  }) => (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className="w-full min-h-[50px] flex items-center justify-between gap-3 rounded-2xl bg-white/[0.04] hover:bg-white/[0.07] px-4 py-3 text-left transition"
    >
      <span className="text-sm font-medium text-white">{label}</span>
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
      <div className="w-full max-w-sm rounded-3xl strata-glass border border-white/15 p-5 shadow-2xl">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-base font-medium text-white flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-slate-300" />
            Settings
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

        <div className="space-y-2">
          <ToggleRow
            label="Sound"
            checked={prefs.soundEnabled}
            onChange={(soundEnabled) => onUpdatePrefs({ soundEnabled })}
          />
          <ToggleRow
            label="Haptics"
            checked={prefs.hapticsEnabled}
            onChange={(hapticsEnabled) => onUpdatePrefs({ hapticsEnabled })}
          />
          <ToggleRow
            label="Reduced motion"
            checked={prefs.reducedMotion}
            onChange={(reducedMotion) => onUpdatePrefs({ reducedMotion })}
          />
        </div>

        <div className="mt-4 pt-3 border-t border-white/10 grid grid-cols-2 gap-2 text-xs">
          <Link
            href="/about"
            className="min-h-[42px] rounded-xl bg-white/5 hover:bg-white/10 px-3 flex items-center gap-2 text-slate-200"
          >
            <Info className="w-4 h-4 text-slate-400" />
            About
          </Link>
          <Link
            href="/screen"
            className="min-h-[42px] rounded-xl bg-white/5 hover:bg-white/10 px-3 flex items-center gap-2 text-slate-200"
          >
            <Monitor className="w-4 h-4 text-slate-400" />
            Screen
          </Link>
          <Link
            href="/clips"
            className="min-h-[42px] rounded-xl bg-white/5 hover:bg-white/10 px-3 flex items-center gap-2 text-slate-200"
          >
            <Video className="w-4 h-4 text-slate-400" />
            Clips
          </Link>
          <Link
            href="/host"
            className="min-h-[42px] rounded-xl bg-white/5 hover:bg-white/10 px-3 flex items-center gap-2 text-slate-200"
          >
            <Shield className="w-4 h-4 text-slate-400" />
            Host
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
        onToast("Saved");
      } else {
        onToast(data.error || "Could not save");
      }
    } catch {
      onToast("Offline");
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
                  You reached the core
                </h2>
                {prizeText && (
                  <p className="text-sm text-amber-200/90 mt-2">{prizeText}</p>
                )}

                {winner.claimCode && (
                  <div className="mt-5 rounded-2xl bg-amber-400/10 border border-amber-400/30 py-4 px-5">
                    <p className="text-[11px] uppercase tracking-widest text-amber-300/80">
                      Claim code
                    </p>
                    <p className="text-3xl font-mono font-semibold tracking-[0.22em] text-amber-200 mt-1">
                      {winner.claimCode}
                    </p>
                  </div>
                )}

                <div className="mt-5 grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: "keep", label: "Keep" },
                      { id: "charity", label: "Donate" },
                      { id: "split", label: "Split" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={choiceBusy}
                      onClick={() => choosePrize(opt.id)}
                      className={`min-h-[44px] px-2 rounded-xl text-xs font-medium border transition ${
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
                    Delivered
                  </p>
                )}
              </>
            ) : (
              <>
                <h2 className="text-2xl font-light tracking-tight text-white">
                  Core broken
                </h2>
                <p className="text-sm text-amber-200/90 mt-2">
                  {winner.nickname || "Winner"}
                </p>
                <div className="mt-5 rounded-2xl bg-white/5 border border-white/10 py-3.5 px-5">
                  <p className="text-xl font-light text-white tabular-nums">
                    {myTaps.toLocaleString()} taps
                  </p>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
