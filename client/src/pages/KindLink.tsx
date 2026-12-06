import React, { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useRoute } from "wouter";
import { Coins, Share2, Sparkles } from "lucide-react";
import { SHAR_LINK_REWARD_COINS } from "@shared/strata";
import { getOrCreateDeviceId } from "@/strata/clientApi";
import { soundEngine } from "@/strata/soundEngine";

export default function KindLink() {
  const [, params] = useRoute("/k/:token");
  const [, navigate] = useLocation();
  const token = params?.token || "";
  const deviceId = useMemo(() => getOrCreateDeviceId(), []);
  const openedSoundPlayedRef = useRef(false);

  const [loading, setLoading] = useState(true);
  const [senderNickname, setSenderNickname] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [claiming, setClaiming] = useState(false);
  const [claimed, setClaimed] = useState(false);

  useEffect(() => {
    if (!token) {
      setLoading(false);
      setError("Link unavailable");
      return;
    }
    fetch(`/api/strata/kind/${encodeURIComponent(token)}`)
      .then((r) => r.json())
      .then((d) => {
        if (d.ok) {
          setSenderNickname(d.senderNickname || "A friend");
          if (!openedSoundPlayedRef.current && soundEngine.isRunning()) {
            openedSoundPlayedRef.current = true;
            soundEngine.playUiEvent("kind_link_opened");
          }
        } else {
          setError(d.error || "Link unavailable");
        }
      })
      .catch(() => setError("Offline"))
      .finally(() => setLoading(false));
  }, [token]);

  const handleJoin = async () => {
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
        setError(data.error || "Could not claim");
        return;
      }
      if (!openedSoundPlayedRef.current) {
        openedSoundPlayedRef.current = true;
        soundEngine.playUiEvent("kind_link_opened");
      }
      setClaimed(true);
      window.setTimeout(() => navigate("/"), 1000);
    } catch {
      setError("Offline");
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
      <div className="w-full max-w-sm rounded-3xl strata-glass border border-white/15 p-7 text-center shadow-2xl">
        <div className="w-12 h-12 rounded-2xl bg-amber-400/15 border border-amber-300/30 flex items-center justify-center mx-auto mb-5">
          <Share2 className="w-6 h-6 text-amber-300" />
        </div>

        <p className="text-xs uppercase tracking-[0.22em] text-slate-400">Shar</p>

        {loading ? (
          <p className="text-sm text-slate-400 mt-4">Loading...</p>
        ) : senderNickname ? (
          <>
            <h1 className="text-2xl font-light text-white mt-2">
              {senderNickname} invited you
            </h1>

            <div className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-amber-400/15 border border-amber-300/30 px-3.5 py-1.5 text-sm font-medium text-amber-200 tabular-nums">
              <Coins className="w-4 h-4 text-amber-300" />
              +{SHAR_LINK_REWARD_COINS} each
            </div>

            {claimed ? (
              <div className="mt-6 rounded-2xl bg-emerald-500/15 border border-emerald-400/30 px-4 py-3 text-sm text-emerald-200">
                +{SHAR_LINK_REWARD_COINS} coins
              </div>
            ) : (
              <button
                type="button"
                disabled={claiming}
                onClick={handleJoin}
                className="mt-6 w-full min-h-[54px] rounded-2xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-semibold text-base flex items-center justify-center gap-2 transition disabled:opacity-60"
              >
                <Sparkles className="w-5 h-5" />
                {claiming ? "Joining..." : "Join Shar"}
              </button>
            )}

            {error && <p className="mt-4 text-xs text-rose-300">{error}</p>}
          </>
        ) : (
          <>
            <h1 className="text-xl font-light text-white mt-2">Link unavailable</h1>
            {error && <p className="text-xs text-slate-400 mt-2">{error}</p>}
            <button
              type="button"
              onClick={() => navigate("/")}
              className="mt-6 w-full min-h-[48px] rounded-2xl bg-white text-slate-950 text-sm font-medium"
            >
              Open Shar
            </button>
          </>
        )}
      </div>
    </div>
  );
}
