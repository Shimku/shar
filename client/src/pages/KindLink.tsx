import React, { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useRoute } from "wouter";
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
            soundEngine.playUiEvent("shar_link_opened");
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
        soundEngine.playUiEvent("shar_link_opened");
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
    <div className="min-h-screen flex items-center justify-center p-5 bg-black text-white font-grotesk">
      <div className="w-full max-w-sm shar-panel rounded-2xl p-7 text-center">
        <p className="font-doto text-xs tracking-[0.3em]">SHAR</p>

        {loading ? (
          <p className="text-sm text-neutral-400 mt-4">Loading</p>
        ) : senderNickname ? (
          <>
            <h1 className="text-2xl mt-3">{senderNickname} invited you</h1>
            <p className="mt-3 font-doto text-sm">+{SHAR_LINK_REWARD_COINS} each</p>

            {claimed ? (
              <p className="mt-6 text-sm">+{SHAR_LINK_REWARD_COINS} coins</p>
            ) : (
              <button
                type="button"
                disabled={claiming}
                onClick={handleJoin}
                className="mt-6 w-full min-h-[52px] shar-pill-on text-base disabled:opacity-60"
              >
                {claiming ? "Joining" : "Join Shar"}
              </button>
            )}

            {error && <p className="mt-4 text-xs text-[#D71921]">{error}</p>}
          </>
        ) : (
          <>
            <h1 className="text-xl mt-3">Link unavailable</h1>
            {error && <p className="text-xs text-neutral-400 mt-2">{error}</p>}
            <button
              type="button"
              onClick={() => navigate("/")}
              className="mt-6 w-full min-h-[48px] shar-pill-on text-sm"
            >
              Open Shar
            </button>
          </>
        )}
      </div>
    </div>
  );
}
