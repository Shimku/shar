import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import {
  ArrowLeft,
  Lock,
  Music,
  Play,
  Shuffle,
  Trash2,
  Upload,
  Volume2,
} from "lucide-react";
import { SOUND_SLOT_DEFS, type SoundSlotDef } from "@shared/strata";

interface BundledSoundFile {
  fileName: string;
  audioUrl: string;
}
import { hostHeaders, setHostToken } from "@/strata/clientApi";
import { soundEngine, type SoundSlotState } from "@/strata/soundEngine";

export default function HostSounds() {
  const [authorized, setAuthorized] = useState<boolean | null>(null);
  const [pinInput, setPinInput] = useState("");
  const [pinError, setPinError] = useState("");
  const [slotsData, setSlotsData] = useState<Record<string, SoundSlotState>>({});
  const [volumes, setVolumes] = useState<Record<string, number>>({});
  const [busySlot, setBusySlot] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const notify = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2400);
  };

  const groups = useMemo(() => {
    const map = new Map<string, SoundSlotDef[]>();
    for (const def of SOUND_SLOT_DEFS) {
      const list = map.get(def.group);
      if (list) list.push(def);
      else map.set(def.group, [def]);
    }
    return Array.from(map.entries()).map(([title, defs]) => ({ title, defs }));
  }, []);

  const loadSlots = useCallback(async () => {
    try {
      const res = await fetch("/api/strata/sounds", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      if (data?.slots) {
        const nextSlots = data.slots as Record<string, SoundSlotState>;
        setSlotsData(nextSlots);
        const vols: Record<string, number> = {};
        for (const def of SOUND_SLOT_DEFS) {
          vols[def.key] = nextSlots[def.key]?.volume ?? 1.0;
        }
        setVolumes(vols);
      }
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
      setPinError(data.error || "Incorrect PIN");
      return;
    }
    if (data.token) setHostToken(data.token);
    setAuthorized(true);
    void loadSlots();
  };

  const handleUploadFiles = async (slotKey: string, files: FileList) => {
    setBusySlot(slotKey);
    try {
      let uploaded = 0;
      for (const file of Array.from(files)) {
        if (
          !/audio\/(mpeg|mp3|wav|x-wav|wave)/i.test(file.type) &&
          !/\.(mp3|wav)$/i.test(file.name)
        ) {
          notify("MP3 or WAV only");
          continue;
        }
        const dataBase64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ""));
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });
        const mimeType = file.name.toLowerCase().endsWith(".wav")
          ? "audio/wav"
          : "audio/mpeg";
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
        if (data.ok) uploaded += 1;
        else notify(data.error || "Upload failed");
      }
      if (uploaded > 0) {
        notify(`Added ${uploaded} file${uploaded > 1 ? "s" : ""}`);
        await loadSlots();
      }
    } catch {
      notify("Upload failed");
    } finally {
      setBusySlot(null);
    }
  };

  const handleDeleteVariant = async (slotKey: string, variantId: number) => {
    setBusySlot(slotKey);
    try {
      const res = await fetch(`/api/strata/host/sounds/variant/${variantId}`, {
        method: "DELETE",
        headers: hostHeaders(),
      });
      const data = await res.json();
      if (data.ok) {
        notify("Variant removed");
        await loadSlots();
      }
    } finally {
      setBusySlot(null);
    }
  };

  const commitSlotVolume = async (slotKey: string, volume: number) => {
    soundEngine.setSlotVolume(slotKey, volume);
    try {
      await fetch(`/api/strata/host/sounds/${encodeURIComponent(slotKey)}/volume`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...hostHeaders() },
        body: JSON.stringify({ volume }),
      });
    } catch {
      // ignore transient error
    }
  };

  if (authorized === null) {
    return (
      <div className="min-h-screen bg-[#06070b] flex items-center justify-center text-slate-400 text-sm">
        Loading...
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
            <h1 className="text-lg font-medium">Shar Sounds</h1>
          </div>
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
            Unlock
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
              aria-label="Back to Host"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <h1 className="text-base font-medium text-white flex items-center gap-2 truncate">
              <Music className="w-4 h-4 text-sky-300 shrink-0" />
              Shar Sounds
            </h1>
          </div>
          <Link
            href="/clips"
            className="min-h-[42px] px-3.5 rounded-xl bg-white/10 hover:bg-white/15 text-xs text-white flex items-center shrink-0"
          >
            Clips
          </Link>
        </div>
      </header>

      {toast && (
        <div className="fixed bottom-5 right-5 z-50 rounded-2xl bg-white text-slate-950 px-4 py-2.5 text-xs font-medium shadow-xl">
          {toast}
        </div>
      )}

      <main className="max-w-5xl mx-auto px-4 pt-6 space-y-6">
        {groups.map((group) => (
          <section key={group.title} className="rounded-3xl strata-glass p-4 sm:p-5 space-y-3">
            <h2 className="text-sm font-medium text-white">{group.title}</h2>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {group.defs.map((def) => {
                const slot = slotsData[def.key];
                const uploadedVariants = slot?.variants ?? [];
                const vol = volumes[def.key] ?? 1.0;
                const isBusy = busySlot === def.key;

                return (
                  <div
                    key={def.key}
                    className="rounded-2xl bg-white/[0.03] border border-white/10 p-3.5 space-y-3"
                  >
                    {/* Header: slot name, Play random, Add */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-white truncate">{def.label}</p>
                        <p className="text-[11px] font-mono text-slate-500">{def.key}</p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            soundEngine.unlock();
                            soundEngine.setMuted(false);
                            soundEngine.setSlotVolume(def.key, vol);
                            soundEngine.playRandomForSlot(def.key);
                          }}
                          className="min-h-[38px] px-2.5 rounded-xl bg-amber-400/15 hover:bg-amber-400/25 border border-amber-300/30 text-amber-200 text-xs font-medium flex items-center gap-1.5"
                        >
                          <Shuffle className="w-3.5 h-3.5" />
                          Play random
                        </button>

                        <label className="min-h-[38px] px-2.5 rounded-xl bg-sky-400/15 hover:bg-sky-400/25 border border-sky-300/30 text-sky-200 text-xs font-medium flex items-center gap-1 cursor-pointer">
                          <Upload className="w-3.5 h-3.5" />
                          <span>{isBusy ? "..." : "Add"}</span>
                          <input
                            type="file"
                            accept=".mp3,.wav,audio/mpeg,audio/wav"
                            multiple
                            disabled={isBusy}
                            onChange={(e) => {
                              if (e.target.files && e.target.files.length > 0) {
                                void handleUploadFiles(def.key, e.target.files);
                              }
                              e.target.value = "";
                            }}
                            className="hidden"
                          />
                        </label>
                      </div>
                    </div>

                    {/* Per-slot Volume Slider */}
                    <div className="flex items-center gap-2.5">
                      <Volume2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <input
                        type="range"
                        min={0}
                        max={1.5}
                        step={0.05}
                        value={vol}
                        onChange={(e) => {
                          const next = Number(e.target.value);
                          setVolumes((prev) => ({ ...prev, [def.key]: next }));
                          soundEngine.setSlotVolume(def.key, next);
                        }}
                        onPointerUp={() => void commitSlotVolume(def.key, vol)}
                        onKeyUp={() => void commitSlotVolume(def.key, vol)}
                        className="flex-1 accent-amber-400"
                        aria-label={`${def.label} volume`}
                      />
                      <span className="text-[11px] text-slate-300 tabular-nums w-10 text-right">
                        {Math.round(vol * 100)}%
                      </span>
                    </div>

                    {/* Variant List: Uploaded + Built-in */}
                    <div className="space-y-1.5">
                      {(slot?.bundled ?? []).map((b: BundledSoundFile) => (
                        <div
                          key={b.audioUrl}
                          className="rounded-xl bg-white/[0.04] border border-white/10 px-2.5 py-1.5 flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <p className="text-xs text-slate-100 truncate">{b.fileName}</p>
                            <p className="text-[10px] text-slate-500">Bundled</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              soundEngine.unlock();
                              soundEngine.setMuted(false);
                              soundEngine.setSlotVolume(def.key, vol);
                              void soundEngine.playBundledFile(def.key, b.audioUrl);
                            }}
                            aria-label={`Play ${b.fileName}`}
                            className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center text-white"
                          >
                            <Play className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}

                      {uploadedVariants.map((v) => (
                        <div
                          key={v.id}
                          className="rounded-xl bg-white/[0.04] border border-white/10 px-2.5 py-1.5 flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <p className="text-xs text-slate-100 truncate">{v.fileName}</p>
                            <p className="text-[10px] text-slate-500">
                              {Math.round(v.sizeBytes / 1024)} KB
                            </p>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                soundEngine.unlock();
                                soundEngine.setMuted(false);
                                soundEngine.setSlotVolume(def.key, vol);
                                void soundEngine.playUploadedVariant(def.key, v.id);
                              }}
                              aria-label={`Play ${v.fileName}`}
                              className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center text-white"
                            >
                              <Play className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleDeleteVariant(def.key, v.id)}
                              aria-label={`Remove ${v.fileName}`}
                              className="w-8 h-8 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 flex items-center justify-center text-rose-200"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}

                      {uploadedVariants.length === 0 &&
                        (slot?.bundled?.length ?? 0) === 0 &&
                        Array.from({ length: def.builtinCount }).map((_, idx) => (
                        <div
                          key={`builtin-${idx}`}
                          className="rounded-xl bg-white/[0.02] border border-white/5 px-2.5 py-1.5 flex items-center justify-between gap-2"
                        >
                          <p className="text-xs text-slate-400">
                            Built-in {def.builtinCount > 1 ? `#${idx + 1}` : ""}
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              soundEngine.unlock();
                              soundEngine.setMuted(false);
                              soundEngine.setSlotVolume(def.key, vol);
                              soundEngine.playBuiltinVariant(def.key, idx);
                            }}
                            aria-label={`Play built-in ${idx + 1}`}
                            className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center text-slate-200"
                          >
                            <Play className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </main>
    </div>
  );
}
