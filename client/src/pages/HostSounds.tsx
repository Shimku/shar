import React, { useCallback, useEffect, useState } from "react";
import { Link } from "wouter";
import { ArrowLeft, Lock, Music, Play, Trash2, Upload } from "lucide-react";
import { SHELL_LAYERS } from "@shared/strata";
import { hostHeaders, setHostToken } from "@/strata/clientApi";
import { soundEngine } from "@/strata/soundEngine";

interface SlotMeta {
  slotKey: string;
  audioUrl: string;
  fileName: string;
  sizeBytes: number;
}

const GROUPS = [
  ...SHELL_LAYERS.map((l) => ({
    title: l.name,
    slots: [
      `${l.key}_tap_1`,
      `${l.key}_tap_2`,
      `${l.key}_tap_3`,
      `${l.key}_break_1`,
      `${l.key}_break_2`,
      `${l.key}_break_3`,
      `${l.key}_collapse`,
      `${l.key}_ambient_loop`,
    ],
  })),
  {
    title: "Actions & Events",
    slots: [
      "chisel_activate",
      "shockwave_hit",
      "paint_dab",
      "stamp_placed",
      "kind_link_opened",
      "layer_revealed",
    ],
  },
  {
    title: "Global & UI",
    slots: [
      "core_reveal",
      "powerup_buy",
      "surge_start",
      "ui_tick",
      "workshop_success",
      "graffiti_stroke",
    ],
  },
];

export default function HostSounds() {
  const [authorized, setAuthorized] = useState<boolean | null>(null);
  const [pinInput, setPinInput] = useState("");
  const [pinError, setPinError] = useState("");
  const [slots, setSlots] = useState<Record<string, SlotMeta>>({});
  const [busySlot, setBusySlot] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const notify = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2600);
  };

  const loadSlots = useCallback(async () => {
    try {
      const res = await fetch("/api/strata/sounds", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      if (data?.slots) setSlots(data.slots);
      await soundEngine.refreshUploadedSlots();
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    fetch("/api/strata/host/check", { headers: hostHeaders() })
      .then((r) => r.json())
      .then((d) => {
        setAuthorized(Boolean(d?.authorized));
        if (d?.authorized) void loadSlots();
      })
      .catch(() => setAuthorized(false));
  }, [loadSlots]);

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
    void loadSlots();
  };

  const handleUpload = async (slotKey: string, file: File) => {
    if (!/audio\/(mpeg|mp3|wav|x-wav|wave)/i.test(file.type) && !/\.(mp3|wav)$/i.test(file.name)) {
      notify("Please upload an MP3 or WAV file.");
      return;
    }
    setBusySlot(slotKey);
    try {
      const dataBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      const mimeType = file.name.toLowerCase().endsWith(".wav") ? "audio/wav" : "audio/mpeg";
      const res = await fetch(`/api/strata/host/sounds/${encodeURIComponent(slotKey)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...hostHeaders() },
        body: JSON.stringify({
          dataBase64,
          fileName: file.name,
          mimeType,
        }),
      });
      const data = await res.json();
      if (!data.ok) {
        notify(data.error || "Upload failed.");
      } else {
        notify(`Uploaded ${slotKey}.`);
        await loadSlots();
      }
    } catch {
      notify("Upload failed.");
    } finally {
      setBusySlot(null);
    }
  };

  const handleDelete = async (slotKey: string) => {
    setBusySlot(slotKey);
    try {
      const res = await fetch(`/api/strata/host/sounds/${encodeURIComponent(slotKey)}`, {
        method: "DELETE",
        headers: hostHeaders(),
      });
      const data = await res.json();
      if (data.ok) {
        notify(`Removed custom file for ${slotKey}.`);
        await loadSlots();
      }
    } finally {
      setBusySlot(null);
    }
  };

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
            <h1 className="text-lg font-medium">Shar Sound Slots</h1>
          </div>
          <p className="text-xs text-slate-400">Enter the host PIN to manage sound files.</p>
          <input
            type="password"
            inputMode="numeric"
            value={pinInput}
            onChange={(e) => setPinInput(e.target.value)}
            placeholder="Host PIN"
            className="w-full min-h-[48px] rounded-xl bg-white/5 border border-white/15 px-4 text-base text-white tracking-widest"
            autoFocus
          />
          {pinError && <p className="text-xs text-rose-400">{pinError}</p>}
          <button
            type="submit"
            className="w-full min-h-[48px] rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-semibold text-sm"
          >
            Unlock Sound Slots
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#06070b] text-slate-100 pb-16">
      <header className="border-b border-white/10 bg-[#0a0c12]/90 backdrop-blur sticky top-0 z-20">
        <div className="max-w-5xl mx-auto px-4 py-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              href="/host"
              className="tap-target rounded-xl bg-white/5 hover:bg-white/10 flex items-center justify-center text-slate-300 shrink-0"
              aria-label="Back to Host Console"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div className="min-w-0">
              <h1 className="text-base font-medium text-white flex items-center gap-2">
                <Music className="w-4 h-4 text-sky-300 shrink-0" />
                Shar Sound Slots
              </h1>
              <p className="text-xs text-slate-400 truncate">
                Upload MP3 or WAV files (for example from Mirelo). Empty slots play WebAudio placeholders.
              </p>
            </div>
          </div>
          <Link
            href="/clips"
            className="min-h-[44px] px-3.5 rounded-xl bg-white/10 hover:bg-white/15 text-xs text-white flex items-center shrink-0"
          >
            Clip Studio
          </Link>
        </div>
      </header>

      {toast && (
        <div className="fixed bottom-5 right-5 z-50 rounded-2xl bg-white text-slate-950 px-4 py-2.5 text-xs font-medium shadow-xl">
          {toast}
        </div>
      )}

      <main className="max-w-5xl mx-auto px-4 pt-6 space-y-6">
        {GROUPS.map((group) => (
          <section key={group.title} className="rounded-3xl strata-glass p-5">
            <h2 className="text-sm font-medium text-white mb-3">{group.title}</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {group.slots.map((slotKey) => {
                const uploaded = slots[slotKey];
                const isBusy = busySlot === slotKey;
                return (
                  <div
                    key={slotKey}
                    className="rounded-2xl bg-white/[0.03] border border-white/10 px-3.5 py-3 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-mono text-slate-100">{slotKey}</p>
                      <p className="text-[11px] text-slate-400 truncate mt-0.5">
                        {uploaded
                          ? `${uploaded.fileName} (${Math.round(uploaded.sizeBytes / 1024)} KB)`
                          : "WebAudio placeholder"}
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          soundEngine.unlock();
                          soundEngine.setMuted(false);
                          void soundEngine.playSlotDirect(slotKey, 0.85);
                        }}
                        aria-label={`Preview ${slotKey}`}
                        className="min-w-[44px] min-h-[44px] rounded-xl bg-white/10 hover:bg-white/15 flex items-center justify-center text-white"
                      >
                        <Play className="w-4 h-4" />
                      </button>

                      <label className="min-w-[44px] min-h-[44px] px-3 rounded-xl bg-sky-400/15 hover:bg-sky-400/25 border border-sky-300/30 text-sky-200 text-xs font-medium flex items-center gap-1.5 cursor-pointer">
                        <Upload className="w-3.5 h-3.5" />
                        <span>{isBusy ? "..." : "Upload"}</span>
                        <input
                          type="file"
                          accept=".mp3,.wav,audio/mpeg,audio/wav"
                          disabled={isBusy}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = "";
                            if (f) void handleUpload(slotKey, f);
                          }}
                          className="hidden"
                        />
                      </label>

                      {uploaded && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDelete(slotKey)}
                          aria-label={`Delete ${slotKey}`}
                          className="min-w-[44px] min-h-[44px] rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 flex items-center justify-center"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ))}

        <p className="text-xs text-slate-500 text-center">Sound effects made with Mirelo</p>
      </main>
    </div>
  );
}
