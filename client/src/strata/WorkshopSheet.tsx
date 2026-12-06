import React, { useEffect, useRef, useState } from "react";
import { Check, Coins, Share2, Sparkles, Timer, X } from "lucide-react";
import {
  MINI_GAME_REWARD_COINS,
  POWERUPS,
  SHAR_LINK_REWARD_COINS,
  formatGbp,
  formatGbpSymbol,
  type MiniGameType,
  type PowerUpDef,
} from "@shared/strata";
import { soundEngine } from "./soundEngine";

interface ColourClashRound {
  word: string;
  inkHex: string;
  options: { name: string; hex: string }[];
}

interface QuickMathsRound {
  prompt: string;
  options: number[];
}

interface MiniGameStartPayload {
  attemptToken: string;
  gameType: MiniGameType;
  timeLimitSec: number;
  rounds?: ColourClashRound[] | QuickMathsRound[];
  sequence?: number[];
  gridSize?: number;
  waitMs?: number;
}

export interface WorkshopSheetProps {
  open: boolean;
  onClose: () => void;
  deviceId: string;
  coins: number;
  chiselCharges: number;
  shockwaveCharges: number;
  charityTotalPence: number;
  charityName: string;
  oddCooldownRemainingMs: number;
  onStateChanged: (patch: {
    coins?: number;
    chiselCharges?: number;
    shockwaveCharges?: number;
    charityTotalPence?: number;
    surgeRemainingMs?: number;
  }) => void;
  onToast: (msg: string) => void;
}

export function WorkshopSheet({
  open,
  onClose,
  deviceId,
  coins,
  chiselCharges,
  shockwaveCharges,
  charityTotalPence,
  oddCooldownRemainingMs,
  onStateChanged,
  onToast,
}: WorkshopSheetProps) {
  const [tab, setTab] = useState<"earn" | "buy">("earn");

  // Mini-game state
  const [gamePhase, setGamePhase] = useState<"idle" | "playing" | "result">("idle");
  const [gameData, setGameData] = useState<MiniGameStartPayload | null>(null);
  const [roundIdx, setRoundIdx] = useState(0);
  const [picks, setPicks] = useState<number[]>([]);
  const [timeLeft, setTimeLeft] = useState(15);
  const [cooldownSec, setCooldownSec] = useState(Math.ceil(oddCooldownRemainingMs / 1000));
  const [gameResult, setGameResult] = useState<{
    won: boolean;
    coinsAwarded: number;
  } | null>(null);

  // Pattern mini-game playback state
  const [patternShowingIdx, setPatternShowingIdx] = useState<number | null>(null);
  const [patternPlayable, setPatternPlayable] = useState(false);

  // Reaction mini-game state
  const [reactionState, setReactionState] = useState<"waiting" | "flash" | "done">("waiting");
  const reactionFlashAtRef = useRef<number>(0);

  // Share Shar state
  const [linkCopied, setLinkCopied] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);

  // Demo checkout state
  const [checkoutPowerup, setCheckoutPowerup] = useState<PowerUpDef | null>(null);
  const [buyBusy, setBuyBusy] = useState(false);
  const submittingRef = useRef(false);

  useEffect(() => {
    setCooldownSec(Math.ceil(oddCooldownRemainingMs / 1000));
  }, [oddCooldownRemainingMs]);

  useEffect(() => {
    if (cooldownSec <= 0) return;
    const t = window.setInterval(() => {
      setCooldownSec((s) => Math.max(0, s - 1));
    }, 1000);
    return () => window.clearInterval(t);
  }, [cooldownSec > 0]);

  // Global mini-game countdown timer (non-reaction games)
  useEffect(() => {
    if (gamePhase !== "playing" || !gameData) return;
    if (gameData.gameType === "reaction") return;
    if (timeLeft <= 0) {
      void submitGameResult(gameData, { picks });
      return;
    }
    const t = window.setTimeout(() => setTimeLeft((s) => s - 1), 1000);
    return () => window.clearTimeout(t);
  }, [gamePhase, gameData, timeLeft]);

  // Pattern sequence playback
  useEffect(() => {
    if (gamePhase !== "playing" || gameData?.gameType !== "pattern" || !gameData.sequence) {
      return;
    }
    let cancelled = false;
    setPatternPlayable(false);
    setPatternShowingIdx(null);

    const seq = gameData.sequence;
    const timers: number[] = [];
    seq.forEach((tile, idx) => {
      const tOn = window.setTimeout(() => {
        if (cancelled) return;
        setPatternShowingIdx(tile);
        soundEngine.playUiEvent("ui_tick");
      }, 450 + idx * 620);
      const tOff = window.setTimeout(() => {
        if (cancelled) return;
        setPatternShowingIdx(null);
      }, 450 + idx * 620 + 400);
      timers.push(tOn, tOff);
    });
    const tReady = window.setTimeout(() => {
      if (cancelled) return;
      setPatternShowingIdx(null);
      setPatternPlayable(true);
    }, 450 + seq.length * 620 + 120);
    timers.push(tReady);

    return () => {
      cancelled = true;
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, [gamePhase, gameData]);

  // Reaction flash timer
  useEffect(() => {
    if (gamePhase !== "playing" || gameData?.gameType !== "reaction") return;
    setReactionState("waiting");
    reactionFlashAtRef.current = 0;
    const waitMs = Math.max(900, Math.min(3400, gameData.waitMs ?? 1800));
    const tFlash = window.setTimeout(() => {
      reactionFlashAtRef.current = performance.now();
      setReactionState("flash");
      soundEngine.playUiEvent("ui_tick");
    }, waitMs);
    const tMiss = window.setTimeout(() => {
      if (submittingRef.current) return;
      setReactionState("done");
      void submitGameResult(gameData, { reactionMs: 1800, early: false });
    }, waitMs + 1500);
    return () => {
      window.clearTimeout(tFlash);
      window.clearTimeout(tMiss);
    };
  }, [gamePhase, gameData]);

  if (!open) return null;

  const startQuickGame = async () => {
    soundEngine.playUiEvent("ui_tick");
    submittingRef.current = false;
    try {
      const res = await fetch("/api/strata/workshop/game/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceId }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        if (data.cooldownRemainingMs) {
          setCooldownSec(Math.ceil(data.cooldownRemainingMs / 1000));
        }
        onToast(data.error || "Try again shortly");
        return;
      }
      setGameData({
        attemptToken: data.attemptToken,
        gameType: data.gameType,
        timeLimitSec: data.timeLimitSec || 15,
        rounds: data.rounds,
        sequence: data.sequence,
        gridSize: data.gridSize,
        waitMs: data.waitMs,
      });
      setRoundIdx(0);
      setPicks([]);
      setTimeLeft(data.timeLimitSec || 15);
      setGameResult(null);
      setGamePhase("playing");
    } catch {
      onToast("Offline");
    }
  };

  const submitGameResult = async (
    activeGame: MiniGameStartPayload,
    payload: { picks?: number[]; reactionMs?: number; early?: boolean }
  ) => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setGamePhase("result");
    try {
      const res = await fetch("/api/strata/workshop/game/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          deviceId,
          attemptToken: activeGame.attemptToken,
          ...payload,
        }),
      });
      const data = await res.json();
      if (data.ok) {
        setGameResult({
          won: Boolean(data.won),
          coinsAwarded: Number(data.coinsAwarded ?? 0),
        });
        setCooldownSec(Math.ceil((data.cooldownMs || 10000) / 1000));
        onStateChanged({ coins: data.newCoins });
        if (data.won && data.coinsAwarded > 0) {
          soundEngine.playUiEvent("workshop_success");
        }
      } else {
        setGamePhase("idle");
      }
    } catch {
      setGamePhase("idle");
    } finally {
      submittingRef.current = false;
    }
  };

  const handleRoundPick = (choiceIdx: number) => {
    if (!gameData || gamePhase !== "playing") return;
    soundEngine.playUiEvent("ui_tick");
    const next = [...picks, choiceIdx];
    const total = gameData.rounds?.length ?? 0;
    if (roundIdx + 1 < total) {
      setPicks(next);
      setRoundIdx(roundIdx + 1);
    } else {
      setPicks(next);
      void submitGameResult(gameData, { picks: next });
    }
  };

  const handlePatternTap = (tileIdx: number) => {
    if (!gameData || !patternPlayable || gamePhase !== "playing") return;
    soundEngine.playUiEvent("ui_tick");
    const next = [...picks, tileIdx];
    const targetLen = gameData.sequence?.length ?? 4;
    if (next.length < targetLen) {
      setPicks(next);
    } else {
      setPicks(next);
      setPatternPlayable(false);
      void submitGameResult(gameData, { picks: next });
    }
  };

  const handleReactionTap = () => {
    if (!gameData || gamePhase !== "playing" || reactionState === "done") return;
    setReactionState("done");
    if (reactionState === "waiting") {
      void submitGameResult(gameData, { early: true, reactionMs: 0 });
      return;
    }
    const elapsed = Math.round(performance.now() - reactionFlashAtRef.current);
    soundEngine.playUiEvent("ui_tick");
    void submitGameResult(gameData, { early: false, reactionMs: elapsed });
  };

  const handleShareShar = async () => {
    setShareBusy(true);
    soundEngine.playUiEvent("ui_tick");
    try {
      const res = await fetch("/api/strata/workshop/kind/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceId }),
      });
      const data = await res.json();
      if (!data.ok) {
        onToast(data.error || "Could not create link");
        return;
      }
      const shareUrl = `${window.location.origin}/k/${data.token}`;

      if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
        try {
          await navigator.share({
            title: "Shar",
            url: shareUrl,
          });
          onToast("Shared");
          return;
        } catch {
          // fall back to clipboard
        }
      }

      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
        setLinkCopied(true);
        window.setTimeout(() => setLinkCopied(false), 2500);
        onToast("Link copied");
      } else {
        onToast(shareUrl);
      }
    } catch {
      onToast("Offline");
    } finally {
      setShareBusy(false);
    }
  };

  const executePurchase = async (powerup: PowerUpDef, method: "coins" | "demo_paid") => {
    setBuyBusy(true);
    try {
      const res = await fetch("/api/strata/workshop/buy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceId, powerupId: powerup.id, method }),
      });
      const data = await res.json();
      if (!data.ok) {
        onToast(data.error || "Not enough coins");
        return;
      }
      if (powerup.id === "surge") {
        soundEngine.playUiEvent("surge_start");
      } else {
        soundEngine.playUiEvent("powerup_buy");
      }
      onStateChanged({
        coins: data.coins,
        chiselCharges: data.chiselCharges,
        shockwaveCharges: data.shockwaveCharges,
        charityTotalPence: data.charityTotalPence,
        surgeRemainingMs: data.surgeRemainingMs,
      });
      setCheckoutPowerup(null);
      onToast(powerup.id === "surge" ? "Surge live" : `${powerup.name} ready`);
    } catch {
      onToast("Offline");
    } finally {
      setBuyBusy(false);
    }
  };

  const gameTitleMap: Record<MiniGameType, string> = {
    colour_clash: "Ink colour",
    quick_maths: "Quick maths",
    pattern: patternPlayable ? "Repeat" : "Watch",
    reaction: reactionState === "flash" ? "Tap now" : "Wait",
  };

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/55 backdrop-blur-xs">
      <div className="w-full max-w-lg rounded-t-3xl strata-glass border-t border-white/15 px-5 pt-4 pb-6 max-h-[86vh] overflow-y-auto shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 mb-4">
          <h2 className="text-lg font-medium tracking-tight text-white">Tools</h2>
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1.5 rounded-full bg-amber-500/15 border border-amber-400/25 px-3 py-1 text-sm font-medium text-amber-300 tabular-nums">
              <Coins className="w-4 h-4" />
              {coins}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="tap-target flex items-center justify-center rounded-full bg-white/5 hover:bg-white/10 text-slate-300"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="grid grid-cols-2 gap-1.5 rounded-2xl bg-white/5 p-1 mb-4">
          <button
            type="button"
            onClick={() => setTab("earn")}
            className={`min-h-[44px] rounded-xl text-sm font-medium transition ${
              tab === "earn"
                ? "bg-white text-slate-950 shadow-sm"
                : "text-slate-300 hover:text-white"
            }`}
          >
            Earn
          </button>
          <button
            type="button"
            onClick={() => setTab("buy")}
            className={`min-h-[44px] rounded-xl text-sm font-medium transition ${
              tab === "buy"
                ? "bg-white text-slate-950 shadow-sm"
                : "text-slate-300 hover:text-white"
            }`}
          >
            Buy
          </button>
        </div>

        {tab === "earn" ? (
          <div className="space-y-3">
            {/* Card 1: Quick Mini-Game */}
            <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-4">
              {gamePhase === "idle" && (
                <button
                  type="button"
                  disabled={cooldownSec > 0}
                  onClick={startQuickGame}
                  className="w-full min-h-[50px] rounded-xl bg-sky-400/15 hover:bg-sky-400/25 border border-sky-300/30 text-sky-100 text-sm font-medium disabled:opacity-50 flex items-center justify-between px-4 transition"
                >
                  <span className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-sky-300" />
                    {cooldownSec > 0 ? `Ready in ${cooldownSec}s` : "Play a quick game"}
                  </span>
                  <span className="flex items-center gap-1 text-amber-300 tabular-nums">
                    <Coins className="w-3.5 h-3.5" />+{MINI_GAME_REWARD_COINS}
                  </span>
                </button>
              )}

              {gamePhase === "playing" && gameData && (
                <div>
                  <div className="flex items-center justify-between text-xs text-slate-300 mb-3">
                    <span className="font-medium text-white">
                      {gameTitleMap[gameData.gameType]}
                    </span>
                    {gameData.gameType !== "reaction" && (
                      <span className="flex items-center gap-1 tabular-nums text-amber-300">
                        <Timer className="w-3.5 h-3.5" />
                        {timeLeft}s
                      </span>
                    )}
                  </div>

                  {/* 1. Colour Clash */}
                  {gameData.gameType === "colour_clash" &&
                    gameData.rounds &&
                    (gameData.rounds as ColourClashRound[])[roundIdx] && (() => {
                      const r = (gameData.rounds as ColourClashRound[])[roundIdx];
                      return (
                        <div className="space-y-4">
                          <div className="rounded-2xl bg-black/35 py-5 text-center">
                            <p
                              className="text-3xl font-bold tracking-wider"
                              style={{ color: r.inkHex }}
                            >
                              {r.word}
                            </p>
                          </div>
                          <div className="grid grid-cols-2 gap-2.5">
                            {r.options.map((opt, idx) => (
                              <button
                                key={opt.name}
                                type="button"
                                onClick={() => handleRoundPick(idx)}
                                className="min-h-[48px] rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 flex items-center justify-center gap-2 text-sm font-medium text-white active:scale-95 transition"
                              >
                                <span
                                  className="w-4 h-4 rounded-full"
                                  style={{ backgroundColor: opt.hex }}
                                />
                                {opt.name}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })()}

                  {/* 2. Quick Maths */}
                  {gameData.gameType === "quick_maths" &&
                    gameData.rounds &&
                    (gameData.rounds as QuickMathsRound[])[roundIdx] && (() => {
                      const r = (gameData.rounds as QuickMathsRound[])[roundIdx];
                      return (
                        <div className="space-y-4">
                          <div className="rounded-2xl bg-black/35 py-5 text-center">
                            <p className="text-3xl font-semibold tracking-tight text-white tabular-nums">
                              {r.prompt}
                            </p>
                          </div>
                          <div className="grid grid-cols-2 gap-2.5">
                            {r.options.map((opt, idx) => (
                              <button
                                key={`${opt}_${idx}`}
                                type="button"
                                onClick={() => handleRoundPick(idx)}
                                className="min-h-[48px] rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-lg font-medium text-white tabular-nums active:scale-95 transition"
                              >
                                {opt}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })()}

                  {/* 3. Pattern */}
                  {gameData.gameType === "pattern" && (
                    <div className="grid grid-cols-3 gap-2.5 max-w-[230px] mx-auto">
                      {Array.from({ length: 9 }, (_, i) => {
                        const isLit = patternShowingIdx === i;
                        const wasPicked = picks.includes(i);
                        return (
                          <button
                            key={i}
                            type="button"
                            disabled={!patternPlayable}
                            onClick={() => handlePatternTap(i)}
                            aria-label={`Tile ${i + 1}`}
                            className={`aspect-square rounded-xl border transition-all duration-150 ${
                              isLit
                                ? "bg-amber-300 border-amber-200 scale-105 shadow-[0_0_24px_rgba(251,191,36,0.75)]"
                                : wasPicked
                                ? "bg-sky-400/35 border-sky-300/60"
                                : "bg-white/5 border-white/10 hover:bg-white/10"
                            }`}
                          />
                        );
                      })}
                    </div>
                  )}

                  {/* 4. Reaction */}
                  {gameData.gameType === "reaction" && (
                    <div className="flex justify-center py-3">
                      <button
                        type="button"
                        onClick={handleReactionTap}
                        className={`w-36 h-36 rounded-full border-2 flex items-center justify-center text-base font-semibold transition-all duration-100 ${
                          reactionState === "flash"
                            ? "bg-amber-300 border-amber-100 text-slate-950 scale-105 shadow-[0_0_45px_rgba(251,191,36,0.9)]"
                            : "bg-slate-800/80 border-white/15 text-slate-400"
                        }`}
                      >
                        {reactionState === "flash" ? "Tap!" : "..."}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {gamePhase === "result" && (
                <div className="rounded-xl bg-white/5 p-3 text-center">
                  <p className="text-sm font-medium text-white">
                    {gameResult?.won ? `+${gameResult.coinsAwarded} coins` : "Missed"}
                  </p>
                  <button
                    type="button"
                    onClick={() => setGamePhase("idle")}
                    className="mt-3 min-h-[42px] px-5 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-medium text-white"
                  >
                    Done
                  </button>
                </div>
              )}
            </div>

            {/* Card 2: Shar Link */}
            <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-4">
              <button
                type="button"
                disabled={shareBusy}
                onClick={handleShareShar}
                className="w-full min-h-[50px] rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-sm font-semibold flex items-center justify-between px-4 transition disabled:opacity-60"
              >
                <span className="flex items-center gap-2">
                  {linkCopied ? <Check className="w-4 h-4" /> : <Share2 className="w-4 h-4" />}
                  {linkCopied ? "Link copied" : "Share Shar"}
                </span>
                <span className="text-xs font-semibold tabular-nums">
                  +{SHAR_LINK_REWARD_COINS} each
                </span>
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {POWERUPS.map((p) => {
              const canAfford = coins >= p.coinCost;
              const ownedCount =
                p.id === "chisel"
                  ? chiselCharges
                  : p.id === "shockwave"
                  ? shockwaveCharges
                  : 0;

              return (
                <div
                  key={p.id}
                  className="rounded-2xl bg-white/[0.04] border border-white/10 p-3.5"
                >
                  <div className="flex items-center justify-between gap-2 mb-2.5">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-medium text-white">{p.name}</h3>
                        {ownedCount > 0 && (
                          <span className="rounded-full bg-amber-400/15 text-amber-300 px-2 py-0.5 text-[11px] font-medium tabular-nums">
                            {ownedCount}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-400">{p.shortDesc}</p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={!canAfford || buyBusy}
                      onClick={() => executePurchase(p, "coins")}
                      className="min-h-[44px] rounded-xl bg-white/10 hover:bg-white/15 text-white text-sm font-medium disabled:opacity-40 flex items-center justify-center gap-1.5 tabular-nums transition"
                    >
                      <Coins className="w-4 h-4 text-amber-300" />
                      {p.coinCost}
                    </button>
                    <button
                      type="button"
                      disabled={buyBusy}
                      onClick={() => setCheckoutPowerup(p)}
                      className="min-h-[44px] rounded-xl bg-amber-400/20 hover:bg-amber-400/30 border border-amber-400/35 text-amber-200 text-sm font-medium flex items-center justify-center tabular-nums transition"
                    >
                      {formatGbp(p.pricePence)}
                    </button>
                  </div>
                </div>
              );
            })}

            <p className="text-xs text-emerald-300/90 text-center pt-1 tabular-nums">
              {formatGbpSymbol(charityTotalPence)} to charity
            </p>
          </div>
        )}
      </div>

      {/* Demo Checkout Modal */}
      {checkoutPowerup && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-xs rounded-3xl strata-glass border border-white/15 p-5 shadow-2xl">
            <h3 className="text-base font-medium text-white">{checkoutPowerup.name}</h3>
            <p className="text-xs text-slate-400 mt-1">
              {formatGbp(checkoutPowerup.pricePence)} · 30% to charity
            </p>

            <div className="mt-5 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setCheckoutPowerup(null)}
                className="min-h-[44px] rounded-xl bg-white/10 hover:bg-white/15 text-sm text-slate-200"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={buyBusy}
                onClick={() => executePurchase(checkoutPowerup, "demo_paid")}
                className="min-h-[44px] rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-sm font-semibold disabled:opacity-50"
              >
                {buyBusy ? "..." : "Confirm"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
