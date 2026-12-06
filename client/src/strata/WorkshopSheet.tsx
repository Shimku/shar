import React, { useEffect, useRef, useState } from "react";
import { Check, Coins, Share2, Timer, X } from "lucide-react";
import {
  CHECK_IN_PROMPTS,
  CHECK_IN_REWARD_COINS,
  pickCheckInPromptIndex,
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
  delaysMs?: number[];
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
  const [gamePhase, setGamePhase] = useState<"idle" | "playing" | "result">("idle");
  const [gameData, setGameData] = useState<MiniGameStartPayload | null>(null);
  const [roundIdx, setRoundIdx] = useState(0);
  const [picks, setPicks] = useState<number[]>([]);
  const [timeLeft, setTimeLeft] = useState(15);
  const [cooldownSec, setCooldownSec] = useState(Math.ceil(oddCooldownRemainingMs / 1000));
  const [gameResult, setGameResult] = useState<{ won: boolean; coinsAwarded: number } | null>(
    null
  );
  const [patternShowingIdx, setPatternShowingIdx] = useState<number | null>(null);
  const [patternPlayable, setPatternPlayable] = useState(false);
  const [reactionState, setReactionState] = useState<"waiting" | "flash" | "done">("waiting");
  const [reactionStep, setReactionStep] = useState(0);
  const reactionFlashAtRef = useRef<number>(0);
  const reactionTimesRef = useRef<number[]>([]);
  const [linkCopied, setLinkCopied] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [checkoutPowerup, setCheckoutPowerup] = useState<PowerUpDef | null>(null);
  const [buyBusy, setBuyBusy] = useState(false);
  const submittingRef = useRef(false);
  const [checkInBusy, setCheckInBusy] = useState(false);
  const [checkInCooldown, setCheckInCooldown] = useState(0);
  const [promptIdx, setPromptIdx] = useState(() => pickCheckInPromptIndex(-1));

  useEffect(() => {
    setCooldownSec(Math.ceil(oddCooldownRemainingMs / 1000));
  }, [oddCooldownRemainingMs]);

  useEffect(() => {
    if (cooldownSec <= 0) return;
    const t = window.setInterval(() => setCooldownSec((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearInterval(t);
  }, [cooldownSec > 0]);

  useEffect(() => {
    if (checkInCooldown <= 0) return;
    const t = window.setInterval(() => setCheckInCooldown((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearInterval(t);
  }, [checkInCooldown > 0]);

  useEffect(() => {
    if (!open || tab !== "earn") return;
    setPromptIdx((prev) => pickCheckInPromptIndex(prev));
  }, [open, tab]);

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
      timers.push(
        window.setTimeout(() => {
          if (!cancelled) {
            setPatternShowingIdx(tile);
            soundEngine.playUiEvent("ui_tick");
          }
        }, 450 + idx * 620)
      );
      timers.push(
        window.setTimeout(() => {
          if (!cancelled) setPatternShowingIdx(null);
        }, 450 + idx * 620 + 400)
      );
    });
    timers.push(
      window.setTimeout(() => {
        if (!cancelled) {
          setPatternShowingIdx(null);
          setPatternPlayable(true);
        }
      }, 450 + seq.length * 620 + 120)
    );
    return () => {
      cancelled = true;
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, [gamePhase, gameData]);

  useEffect(() => {
    if (gamePhase !== "playing" || gameData?.gameType !== "reaction") return;
    const delays = gameData.delaysMs?.length ? gameData.delaysMs : [1800];
    const step = reactionStep;
    if (step >= delays.length) return;
    setReactionState("waiting");
    reactionFlashAtRef.current = 0;
    const waitMs = Math.max(600, delays[step] ?? 1400);
    const tFlash = window.setTimeout(() => {
      reactionFlashAtRef.current = performance.now();
      setReactionState("flash");
      soundEngine.playUiEvent("ui_tick");
    }, waitMs);
    const tMiss = window.setTimeout(() => {
      if (submittingRef.current) return;
      reactionTimesRef.current.push(1800);
      if (step + 1 >= delays.length) {
        setReactionState("done");
        void submitGameResult(gameData, { reactionTimesMs: reactionTimesRef.current });
      } else {
        setReactionStep(step + 1);
      }
    }, waitMs + 1500);
    return () => {
      window.clearTimeout(tFlash);
      window.clearTimeout(tMiss);
    };
  }, [gamePhase, gameData, reactionStep]);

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
      const ch = (data.challenge || {}) as Record<string, unknown>;
      let rounds: ColourClashRound[] | QuickMathsRound[] | undefined;
      if (data.gameType === "colour_clash") {
        const options = (ch.options as ColourClashRound["options"]) || [];
        const items = (ch.items as { word: string; inkHex: string }[]) || [];
        rounds = items.map((item) => ({ word: item.word, inkHex: item.inkHex, options }));
      } else if (data.gameType === "quick_maths") {
        rounds = (ch.questions as QuickMathsRound[]) || [];
      }
      setGameData({
        attemptToken: data.attemptToken,
        gameType: data.gameType,
        timeLimitSec: Number(ch.timeLimitSec || data.timeLimitSec || 15),
        rounds,
        sequence: ch.sequence as number[] | undefined,
        gridSize: ch.gridSize as number | undefined,
        delaysMs: ch.delaysMs as number[] | undefined,
      });
      setRoundIdx(0);
      setPicks([]);
      setTimeLeft(Number(ch.timeLimitSec || data.timeLimitSec || 15));
      setGameResult(null);
      setReactionStep(0);
      reactionTimesRef.current = [];
      setGamePhase("playing");
    } catch {
      onToast("Offline");
    }
  };

  const submitGameResult = async (
    activeGame: MiniGameStartPayload,
    payload: { picks?: number[]; reactionTimesMs?: number[] }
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
          soundEngine.playUiEvent("refuel_success");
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
    let value = choiceIdx;
    if (gameData.gameType === "quick_maths") {
      const r = (gameData.rounds as QuickMathsRound[])[roundIdx];
      value = r.options[choiceIdx];
    }
    const next = [...picks, value];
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
    const delays = gameData.delaysMs?.length ? gameData.delaysMs : [1800];
    if (reactionState === "waiting") {
      reactionTimesRef.current.push(0);
    } else {
      const elapsed = Math.round(performance.now() - reactionFlashAtRef.current);
      reactionTimesRef.current.push(elapsed);
      soundEngine.playUiEvent("ui_tick");
    }
    if (reactionStep + 1 >= delays.length) {
      setReactionState("done");
      void submitGameResult(gameData, { reactionTimesMs: reactionTimesRef.current });
    } else {
      setReactionStep(reactionStep + 1);
    }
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
          await navigator.share({ title: "Shar", url: shareUrl });
          onToast("Shared");
          return;
        } catch {
          // clipboard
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

  const handleCheckIn = async () => {
    setPromptIdx((prev) => pickCheckInPromptIndex(prev));
    setCheckInBusy(true);
    soundEngine.playUiEvent("ui_tick");
    try {
      const res = await fetch("/api/strata/workshop/check-in", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceId }),
      });
      const data = await res.json();
      if (!data.ok) {
        if (data.cooldownRemainingMs) {
          setCheckInCooldown(Math.ceil(data.cooldownRemainingMs / 1000));
        }
        onToast(data.error || "Wait a moment");
        return;
      }
      onStateChanged({ coins: data.coins });
      setCheckInCooldown(Math.ceil((data.cooldownMs || 180000) / 1000));
      onToast(`+${data.coinsAwarded} coins`);
    } catch {
      onToast("Offline");
    } finally {
      setCheckInBusy(false);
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
      if (powerup.id === "surge") soundEngine.playUiEvent("surge_start");
      else soundEngine.playUiEvent("powerup_buy");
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
    colour_clash: "Colour Clash",
    quick_maths: "Quick Maths",
    pattern: patternPlayable ? "Pattern" : "Watch",
    reaction: reactionState === "flash" ? "Tap now" : "Reaction",
  };

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/70">
      <div className="w-full max-w-lg rounded-t-3xl bg-black border-t border-x border-white px-5 pt-4 pb-6 max-h-[86vh] overflow-y-auto">
        <div className="flex items-center justify-between gap-3 mb-4">
          <h2 className="font-doto text-lg tracking-wide">Tools</h2>
          <div className="flex items-center gap-2">
            <div className="shar-pill px-3 py-1 text-sm font-doto flex items-center gap-1.5">
              <Coins className="w-4 h-4" />
              {coins}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="tap-target flex items-center justify-center"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-1 shar-pill p-1 mb-4">
          <button
            type="button"
            onClick={() => setTab("earn")}
            className={`min-h-[40px] rounded-full text-sm ${
              tab === "earn" ? "bg-white text-black" : "text-white"
            }`}
          >
            Earn
          </button>
          <button
            type="button"
            onClick={() => setTab("buy")}
            className={`min-h-[40px] rounded-full text-sm ${
              tab === "buy" ? "bg-white text-black" : "text-white"
            }`}
          >
            Buy
          </button>
        </div>

        {tab === "earn" ? (
          <div className="space-y-3">
            <div className="shar-panel rounded-2xl p-4">
              {gamePhase === "idle" && (
                <button
                  type="button"
                  disabled={cooldownSec > 0}
                  onClick={startQuickGame}
                  className="w-full min-h-[48px] shar-pill text-sm disabled:opacity-50 flex items-center justify-between px-4"
                >
                  <span>{cooldownSec > 0 ? `Ready in ${cooldownSec}s` : "Play a quick game"}</span>
                  <span className="font-doto">+{MINI_GAME_REWARD_COINS}</span>
                </button>
              )}

              {gamePhase === "playing" && gameData && (
                <div>
                  <div className="flex items-center justify-between text-xs mb-3">
                    <span>{gameTitleMap[gameData.gameType]}</span>
                    {gameData.gameType !== "reaction" && (
                      <span className="font-doto flex items-center gap-1">
                        <Timer className="w-3.5 h-3.5" />
                        {timeLeft}s
                      </span>
                    )}
                  </div>

                  {gameData.gameType === "colour_clash" &&
                    gameData.rounds &&
                    (gameData.rounds as ColourClashRound[])[roundIdx] &&
                    (() => {
                      const r = (gameData.rounds as ColourClashRound[])[roundIdx];
                      return (
                        <div className="space-y-4">
                          <div className="border border-white py-5 text-center">
                            <p className="font-doto text-3xl" style={{ color: r.inkHex }}>
                              {r.word}
                            </p>
                          </div>
                          <div className="grid grid-cols-2 gap-2.5">
                            {r.options.map((opt, idx) => (
                              <button
                                key={opt.name}
                                type="button"
                                onClick={() => handleRoundPick(idx)}
                                className="min-h-[48px] shar-pill text-sm flex items-center justify-center gap-2"
                              >
                                <span
                                  className="w-3 h-3 rounded-full border border-white"
                                  style={{ backgroundColor: opt.hex }}
                                />
                                {opt.name}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })()}

                  {gameData.gameType === "quick_maths" &&
                    gameData.rounds &&
                    (gameData.rounds as QuickMathsRound[])[roundIdx] &&
                    (() => {
                      const r = (gameData.rounds as QuickMathsRound[])[roundIdx];
                      return (
                        <div className="space-y-4">
                          <div className="border border-white py-5 text-center">
                            <p className="font-doto text-3xl">{r.prompt}</p>
                          </div>
                          <div className="grid grid-cols-2 gap-2.5">
                            {r.options.map((opt, idx) => (
                              <button
                                key={`${opt}_${idx}`}
                                type="button"
                                onClick={() => handleRoundPick(idx)}
                                className="min-h-[48px] shar-pill font-doto text-lg"
                              >
                                {opt}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })()}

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
                            className={`aspect-square border border-white ${
                              isLit
                                ? "bg-white"
                                : wasPicked
                                ? "bg-[#D71921]"
                                : "bg-black"
                            }`}
                          />
                        );
                      })}
                    </div>
                  )}

                  {gameData.gameType === "reaction" && (
                    <div className="flex justify-center py-3">
                      <button
                        type="button"
                        onClick={handleReactionTap}
                        className={`w-36 h-36 rounded-full border border-white flex items-center justify-center text-base ${
                          reactionState === "flash" ? "bg-white text-black" : "bg-black text-white"
                        }`}
                      >
                        {reactionState === "flash" ? "Tap" : "Wait"}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {gamePhase === "result" && (
                <div className="text-center">
                  <p className="text-sm">
                    {gameResult?.won ? `+${gameResult.coinsAwarded} coins` : "Missed"}
                  </p>
                  <button
                    type="button"
                    onClick={() => setGamePhase("idle")}
                    className="mt-3 min-h-[42px] px-5 shar-pill text-xs"
                  >
                    Done
                  </button>
                </div>
              )}
            </div>

            <div className="shar-panel rounded-2xl p-4">
              <button
                type="button"
                disabled={shareBusy}
                onClick={handleShareShar}
                className="w-full min-h-[48px] shar-pill-on text-sm flex items-center justify-between px-4 disabled:opacity-60"
              >
                <span className="flex items-center gap-2">
                  {linkCopied ? <Check className="w-4 h-4" /> : <Share2 className="w-4 h-4" />}
                  {linkCopied ? "Link copied" : "Share Shar"}
                </span>
                <span className="font-doto text-xs">+{SHAR_LINK_REWARD_COINS} each</span>
              </button>
            </div>

            <div className="shar-panel rounded-2xl p-4 space-y-3">
              <p className="text-sm">{CHECK_IN_PROMPTS[promptIdx]}</p>
              <button
                type="button"
                disabled={checkInBusy || checkInCooldown > 0}
                onClick={() => void handleCheckIn()}
                className="w-full min-h-[44px] shar-pill text-sm disabled:opacity-50 flex items-center justify-between px-4"
              >
                <span>{checkInCooldown > 0 ? `Wait ${checkInCooldown}s` : "Done"}</span>
                <span className="font-doto">+{CHECK_IN_REWARD_COINS}</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-xs text-center">30% of every purchase goes to charity</p>
            {POWERUPS.map((p) => {
              const canAfford = coins >= p.coinCost;
              const ownedCount =
                p.id === "chisel" ? chiselCharges : p.id === "shockwave" ? shockwaveCharges : 0;
              return (
                <div key={p.id} className="shar-panel rounded-2xl p-3.5">
                  <div className="flex items-baseline justify-between gap-2 mb-1">
                    <h3 className="text-sm">{p.name}</h3>
                    {ownedCount > 0 && <span className="font-doto text-xs">{ownedCount}</span>}
                  </div>
                  <p className="text-xs text-neutral-400 mb-3">{p.shortDesc}</p>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={!canAfford || buyBusy}
                      onClick={() => executePurchase(p, "coins")}
                      className="min-h-[44px] shar-pill text-sm disabled:opacity-40 flex items-center justify-center gap-1.5 font-doto"
                    >
                      <Coins className="w-4 h-4" />
                      {p.coinCost}
                    </button>
                    <button
                      type="button"
                      disabled={buyBusy}
                      onClick={() => setCheckoutPowerup(p)}
                      className="min-h-[44px] shar-pill text-sm flex flex-col items-center justify-center"
                    >
                      <span className="font-doto">{formatGbp(p.pricePence)}</span>
                      <span className="text-[10px] text-neutral-400">
                        {formatGbp(p.charityPence)} to charity
                      </span>
                    </button>
                  </div>
                </div>
              );
            })}
            <p className="text-xs text-center font-doto pt-1">
              {formatGbpSymbol(charityTotalPence)} raised by everyone
            </p>
          </div>
        )}
      </div>

      {checkoutPowerup && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
          <div className="w-full max-w-xs shar-panel rounded-2xl p-5">
            <h3 className="text-base">{checkoutPowerup.name}</h3>
            <p className="text-xs text-neutral-400 mt-1">{checkoutPowerup.shortDesc}</p>
            <p className="font-doto mt-2">{formatGbp(checkoutPowerup.pricePence)}</p>
            <p className="text-xs mt-1">{formatGbp(checkoutPowerup.charityPence)} to charity</p>
            <div className="mt-5 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setCheckoutPowerup(null)}
                className="min-h-[44px] shar-pill text-sm"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={buyBusy}
                onClick={() => executePurchase(checkoutPowerup, "demo_paid")}
                className="min-h-[44px] shar-pill-on text-sm disabled:opacity-50"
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
