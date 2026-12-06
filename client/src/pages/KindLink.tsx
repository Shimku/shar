import React, { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useRoute } from "wouter";
import { Heart, Sparkles } from "lucide-react";
import { getOrCreateDeviceId } from "@/strata/clientApi";
import { soundEngine } from "@/strata/soundEngine";

export default function KindLink() {
  const [, params] = useRoute("/k/:token");
  const [, navigate] = useLocation();
  const token = params?.token || "";
  const deviceId = useMemo(() => getOrCreateDeviceId(), []);
  const openedSoundPlayedRef = useRef(false);

  const [loading, setLoading] = useState(true);
  const [info, setInfo] = useState<{
    senderNickname: string;
    promptText: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [claiming, setClaiming] = useState(false);
  const [resultMsg, setResultMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!token) {
      setLoading(false);
      setError("This Kind Link is missing.");
      return;
    }
    fetch(`/api/strata/kind/${encodeURIComponent(token)}`)
      .then((r) => r.json())
      .then((d) => {
        if (d.ok) {
          setInfo({ senderNickname: d.senderNickname, promptText: d.promptText });
          if (!openedSoundPlayedRef.current && soundEngine.isRunning()) {
            openedSoundPlayedRef.current = true;
            soundEngine.playUiEvent("kind_link_opened");
          }
        } else {
          setError(d.error || "This Kind Link could not be found.");
        }
      })
      .catch(() => setError("Could not reach Shar right now."))
      .finally(() => setLoading(false));
  }, [token]);

  const handleGiveTap = async () => {
    soundEngine.unlock();
    setClaiming(true);
    setError(null);
    try {
      const res = await fetch(`/api/strata/kind/${encodeURIComponent(token)}/claim`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceId }),
      });
      const data = await res.json();
      if (!data.ok) {
        setError(data.error || "Could not process this link.");
        return;
      }
      if (!openedSoundPlayedRef.current) {
        openedSoundPlayedRef.current = true;
        soundEngine.playUiEvent("kind_link_opened");
      }
      setResultMsg(data.message || "You received 25 starter coins.");
      window.setTimeout(() => navigate("/"), 1300);
    } catch {
      setError("Connection error. Please try again.");
    } finally {
      setClaiming(false);
    }
  };

  return (
    <div
      className="min-h-screen flex items-center justify-center p-5"
      style={{
        background:
          "radial-gradient(circle at 50% 45%, rgba(251, 191, 36, 0.12) 0%, rgba(6, 7, 11, 1) 65%)",
      }}
    >
      <div className="w-full max-w-md rounded-3xl strata-glass border border-white/15 p-7 text-center shadow-2xl">
        <div className="w-12 h-12 rounded-2xl bg-amber-400/15 border border-amber-300/30 flex items-center justify-center mx-auto mb-5">
          <Heart className="w-6 h-6 text-amber-300" />
        </div>

        <p className="text-xs uppercase tracking-[0.22em] text-slate-400">Shar</p>
        <p className="text-[11px] text-slate-500 mt-0.5">Shar means sphere in Russian.</p>

        {loading ? (
          <p className="text-sm text-slate-400 mt-4">Opening Kind Link...</p>
        ) : info ? (
          <>
            <h1 className="text-2xl font-light text-white mt-2">
              {info.senderNickname} thought of you
            </h1>
            <p className="text-sm text-slate-300 mt-3 leading-relaxed">
              They are tapping a shared 3D sphere with a crowd. Give one tap to send them +50 coins and start yourself with +25 coins.
            </p>
            <div className="mt-4 rounded-2xl bg-white/[0.04] border border-white/10 px-4 py-3 text-xs text-slate-300 italic">
              "{info.promptText}"
            </div>

            {resultMsg ? (
              <div className="mt-6 rounded-2xl bg-emerald-500/15 border border-emerald-400/30 px-4 py-3 text-sm text-emerald-200">
                {resultMsg} Joining the sphere...
              </div>
            ) : (
              <button
                type="button"
                disabled={claiming}
                onClick={handleGiveTap}
                className="mt-6 w-full min-h-[56px] rounded-2xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-semibold text-base flex items-center justify-center gap-2 transition disabled:opacity-60"
              >
                <Sparkles className="w-5 h-5" />
                {claiming ? "Sending tap..." : "Give a tap"}
              </button>
            )}

            {error && <p className="mt-4 text-xs text-rose-300">{error}</p>}
          </>
        ) : (
          <>
            <h1 className="text-xl font-light text-white mt-2">Link unavailable</h1>
            <p className="text-xs text-slate-400 mt-2">{error}</p>
            <button
              type="button"
              onClick={() => navigate("/")}
              className="mt-6 w-full min-h-[48px] rounded-2xl bg-white text-slate-950 text-sm font-medium"
            >
              Join Shar anyway
            </button>
          </>
        )}
      </div>
    </div>
  );
}
