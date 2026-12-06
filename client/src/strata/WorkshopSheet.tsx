import React, { useEffect, useState } from "react";
import {
  Check,
  Coins,
  Heart,
  RefreshCw,
  Share2,
  Sparkles,
  Timer,
  X,
  Zap,
} from "lucide-react";
import {
  COIN_SPONSOR_MATCH_PENCE,
  KIND_HONOUR_WAIT_SECONDS,
  KIND_PROMPTS,
  POWERUPS,
  SPONSOR_MATCH_LABEL,
  formatGbp,
  formatGbpSymbol,
  type PowerUpDef,
} from "@shared/strata";
import { soundEngine } from "./soundEngine";

interface OddRoundClient {
  roundNum: number;
  shape: "circle" | "squircle" | "diamond" | "hex";
  tiles: { color: string; scale: number; rotationDeg: number }[];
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
  charityName,
  oddCooldownRemainingMs,
  onStateChanged,
  onToast,
}: WorkshopSheetProps) {
  const [tab, setTab] = useState<"earn" | "buy">("earn");

  // Odd One Out state
  const [oddPhase, setOddPhase] = useState<"idle" | "playing" | "result">("idle");
  const [oddToken, setOddToken] = useState<string | null>(null);
  const [oddRounds, setOddRounds] = useState<OddRoundClient[]>([]);
  const [oddIdx, setOddIdx] = useState(0);
  const [oddPicks, setOddPicks] = useState<(number | null)[]>([]);
  const [oddTimer, setOddTimer] = useState(8);
  const [oddCooldownSec, setOddCooldownSec] = useState(Math.ceil(oddCooldownRemainingMs / 1000));
  const [oddResult, setOddResult] = useState<{
    correctCount: number;
    coinsAwarded: number;
    freeChisel: boolean;
    streakBonus: number;
  } | null>(null);

  // Kind Prompt state
  const [promptIdx, setPromptIdx] = useState(() =>
    Math.floor(Math.random() * KIND_PROMPTS.length)
  );
  const [honourSecondsLeft, setHonourSecondsLeft] = useState(KIND_HONOUR_WAIT_SECONDS);
  const [honourBusy, setHonourBusy] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [kindBusy, setKindBusy] = useState(false);

  // Demo checkout modal state
  const [checkoutPowerup, setCheckoutPowerup] = useState<PowerUpDef | null>(null);
  const [buyBusy, setBuyBusy] = useState(false);

  useEffect(() => {
    setOddCooldownSec(Math.ceil(oddCooldownRemainingMs / 1000));
  }, [oddCooldownRemainingMs]);

  useEffect(() => {
    if (oddCooldownSec <= 0) return;
    const t = window.setInterval(() => {
      setOddCooldownSec((s) => Math.max(0, s - 1));
    }, 1000);
    return () => window.clearInterval(t);
  }, [oddCooldownSec > 0]);

  // Honour system 30-second countdown while sheet is open on Earn tab
  useEffect(() => {
    if (!open || tab !== "earn" || honourSecondsLeft <= 0) return;
    const t = window.setInterval(() => {
      setHonourSecondsLeft((s) => Math.max(0, s - 1));
    }, 1000);
    return () => window.clearInterval(t);
  }, [open, tab, honourSecondsLeft > 0]);

  // Odd One Out 8-second round timer
  useEffect(() => {
    if (oddPhase !== "playing") return;
    if (oddTimer <= 0) {
      void handleOddPick(null);
      return;
    }
    const t = window.setTimeout(() => setOddTimer((s) => s - 1), 1000);
    return () => window.clearTimeout(t);
  }, [oddPhase, oddTimer, oddIdx]);

  if (!open) return null;

  const startOddGame = async () => {
    soundEngine.playUiEvent("ui_tick");
    try {
      const res = await fetch("/api/strata/workshop/odd/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceId }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        if (data.cooldownRemainingMs) {
          setOddCooldownSec(Math.ceil(data.cooldownRemainingMs / 1000));
        }
        onToast(data.error || "Could not start Odd One Out.");
        return;
      }
      setOddToken(data.attemptToken);
      setOddRounds(data.rounds);
      setOddIdx(0);
      setOddPicks([]);
      setOddTimer(8);
      setOddResult(null);
      setOddPhase("playing");
    } catch {
      onToast("Connection needed for Odd One Out.");
    }
  };

  const handleOddPick = async (tileIdx: number | null) => {
    if (oddPhase !== "playing") return;
    soundEngine.playUiEvent("ui_tick");
    const nextPicks = [...oddPicks, tileIdx];
    if (oddIdx < 2) {
      setOddPicks(nextPicks);
      setOddIdx(oddIdx + 1);
      setOddTimer(8);
      return;
    }
    setOddPhase("result");
    try {
      const res = await fetch("/api/strata/workshop/odd/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceId, attemptToken: oddToken, picks: nextPicks }),
      });
      const data = await res.json();
      if (data.ok) {
        setOddResult({
          correctCount: data.correctCount,
          coinsAwarded: data.coinsAwarded,
          freeChisel: data.freeChisel,
          streakBonus: data.streakBonus,
        });
        setOddCooldownSec(Math.ceil((data.cooldownMs || 45000) / 1000));
        onStateChanged({
          coins: data.newCoins,
          chiselCharges: data.newChiselCharges,
        });
        if (data.coinsAwarded > 0) {
          soundEngine.playUiEvent("workshop_success");
          onToast(
            data.freeChisel
              ? `3 of 3! +${data.coinsAwarded} coins and a free Chisel.`
              : `2 of 3! +${data.coinsAwarded} coins.`
          );
        }
      } else {
        onToast(data.error || "Could not score attempt.");
        setOddPhase("idle");
      }
    } catch {
      onToast("Could not reach server to score attempt.");
      setOddPhase("idle");
    }
  };

  const handleSendKindLink = async () => {
    setKindBusy(true);
    soundEngine.playUiEvent("ui_tick");
    try {
      const res = await fetch("/api/strata/workshop/kind/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceId, promptIndex: promptIdx }),
      });
      const data = await res.json();
      if (!data.ok) {
        onToast(data.error || "Could not create Kind Link.");
        return;
      }
      const shareUrl = `${window.location.origin}/k/${data.token}`;
      const fullText = `${data.shareMessage} ${shareUrl}`;

      if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
        try {
          await navigator.share({
            title: "Shar",
            text: data.shareMessage,
            url: shareUrl,
          });
          onToast("Kind Link shared. You will get +50 coins when they tap it.");
          return;
        } catch {
          // User cancelled or share failed; fall back to clipboard
        }
      }

      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(fullText);
        setLinkCopied(true);
        window.setTimeout(() => setLinkCopied(false), 2500);
        onToast("Kind Link copied. Send it to a friend for +50 coins.");
      } else {
        onToast(`Share this link: ${shareUrl}`);
      }
    } catch {
      onToast("Could not create Kind Link right now.");
    } finally {
      setKindBusy(false);
    }
  };

  const handleHonourClaim = async () => {
    if (honourSecondsLeft > 0 || honourBusy) return;
    setHonourBusy(true);
    try {
      const res = await fetch("/api/strata/workshop/kind/honour", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceId }),
      });
      const data = await res.json();
      if (!data.ok) {
        onToast(data.error || "Try again a little later.");
        return;
      }
      soundEngine.playUiEvent("workshop_success");
      onStateChanged({ coins: data.newCoins });
      onToast("+20 coins. Thank you for spreading kindness.");
      setHonourSecondsLeft(KIND_HONOUR_WAIT_SECONDS);
    } catch {
      onToast("Connection needed to claim coins.");
    } finally {
      setHonourBusy(false);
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
        onToast(data.error || "Purchase could not be completed.");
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
      if (powerup.id === "surge") {
        onToast("Crowd Surge live for 20 seconds!");
      } else if (method === "coins") {
        onToast(`${powerup.name} ready. +1p added (${SPONSOR_MATCH_LABEL}).`);
      } else {
        onToast(`${powerup.name} ready to use.`);
      }
    } catch {
      onToast("Connection needed to complete purchase.");
    } finally {
      setBuyBusy(false);
    }
  };

  const renderShapeStyle = (
    shape: OddRoundClient["shape"],
    tile: { color: string; scale: number; rotationDeg: number }
  ): React.CSSProperties => {
    const base: React.CSSProperties = {
      backgroundColor: tile.color,
      transform: `scale(${tile.scale}) rotate(${
        shape === "diamond" ? 45 + tile.rotationDeg : tile.rotationDeg
      }deg)`,
    };
    if (shape === "circle") base.borderRadius = "9999px";
    else if (shape === "squircle") base.borderRadius = "14px";
    else if (shape === "diamond") base.borderRadius = "6px";
    else {
      base.clipPath = "polygon(25% 5%, 75% 5%, 100% 50%, 75% 95%, 25% 95%, 0% 50%)";
    }
    return base;
  };

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/55 backdrop-blur-xs">
      <div className="w-full max-w-lg rounded-t-3xl strata-glass border-t border-white/15 px-5 pt-4 pb-7 max-h-[86vh] overflow-y-auto shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-lg font-medium tracking-tight text-white">Tools</h2>
            <p className="text-xs text-slate-400">
              Taps are always free. Power-ups simply speed things up.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1.5 rounded-full bg-amber-500/15 border border-amber-400/25 px-3 py-1.5 text-sm font-medium text-amber-300 tabular-nums">
              <Coins className="w-4 h-4" />
              {coins}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Tools"
              className="tap-target flex items-center justify-center rounded-full bg-white/5 hover:bg-white/10 text-slate-300"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="grid grid-cols-2 gap-1.5 rounded-2xl bg-white/5 p-1 mb-5">
          <button
            type="button"
            onClick={() => setTab("earn")}
            className={`min-h-[48px] rounded-xl text-sm font-medium transition ${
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
            className={`min-h-[48px] rounded-xl text-sm font-medium transition ${
              tab === "buy"
                ? "bg-white text-slate-950 shadow-sm"
                : "text-slate-300 hover:text-white"
            }`}
          >
            Buy
          </button>
        </div>

        {tab === "earn" ? (
          <div className="space-y-4">
            {/* Card A: Odd One Out */}
            <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-4">
              <div className="flex items-start justify-between gap-3 mb-2">
                <div>
                  <h3 className="text-sm font-medium text-white flex items-center gap-1.5">
                    <Sparkles className="w-4 h-4 text-sky-300" />
                    Odd One Out
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    3 quick rounds of 8 seconds. 2 right gives +30 coins. All 3 gives +50 coins and a free Chisel.
                  </p>
                </div>
              </div>

              {oddPhase === "idle" && (
                <button
                  type="button"
                  disabled={oddCooldownSec > 0}
                  onClick={startOddGame}
                  className="mt-3 w-full min-h-[48px] rounded-xl bg-sky-400/15 hover:bg-sky-400/25 border border-sky-300/30 text-sky-200 text-sm font-medium disabled:opacity-50 transition"
                >
                  {oddCooldownSec > 0
                    ? `Ready in ${oddCooldownSec}s`
                    : "Play Odd One Out"}
                </button>
              )}

              {oddPhase === "playing" && oddRounds[oddIdx] && (
                <div className="mt-3">
                  <div className="flex items-center justify-between text-xs text-slate-300 mb-3">
                    <span>Round {oddIdx + 1} of 3</span>
                    <span className="flex items-center gap-1 tabular-nums text-amber-300">
                      <Timer className="w-3.5 h-3.5" />
                      {oddTimer}s
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-3 max-w-[240px] mx-auto">
                    {oddRounds[oddIdx].tiles.map((tile, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => handleOddPick(i)}
                        aria-label={`Shape ${i + 1}`}
                        className="aspect-square min-h-[56px] rounded-xl bg-white/5 hover:bg-white/10 flex items-center justify-center p-2 transition active:scale-95"
                      >
                        <span
                          className="w-9 h-9 block transition-transform"
                          style={renderShapeStyle(oddRounds[oddIdx].shape, tile)}
                        />
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {oddPhase === "result" && (
                <div className="mt-3 rounded-xl bg-white/5 p-3 text-center">
                  {oddResult ? (
                    <>
                      <p className="text-sm font-medium text-white">
                        {oddResult.correctCount} of 3 spotted
                      </p>
                      <p className="text-xs text-slate-300 mt-1">
                        {oddResult.coinsAwarded > 0
                          ? `Earned +${oddResult.coinsAwarded} coins${
                              oddResult.freeChisel ? " and a free Chisel" : ""
                            }${oddResult.streakBonus > 0 ? ` (includes +${oddResult.streakBonus} streak bonus)` : ""}.`
                          : "Close one. Come back in 45 seconds for another round."}
                      </p>
                    </>
                  ) : (
                    <p className="text-xs text-slate-400">Checking your answers...</p>
                  )}
                  <button
                    type="button"
                    onClick={() => setOddPhase("idle")}
                    className="mt-3 min-h-[48px] px-4 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-medium text-white"
                  >
                    Done
                  </button>
                </div>
              )}
            </div>

            {/* Card B: Kind Prompt */}
            <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-4">
              <div className="flex items-start justify-between gap-2 mb-2">
                <div>
                  <h3 className="text-sm font-medium text-white flex items-center gap-1.5">
                    <Heart className="w-4 h-4 text-rose-300" />
                    A small kind act
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setPromptIdx((i) => (i + 1) % KIND_PROMPTS.length)
                  }
                  aria-label="Another prompt"
                  className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg bg-white/5 hover:bg-white/10 text-slate-300"
                >
                  <RefreshCw className="w-4 h-4" />
                </button>
              </div>

              <p className="text-base font-light text-slate-100 leading-snug py-1">
                "{KIND_PROMPTS[promptIdx]}"
              </p>

              <div className="mt-3 space-y-2.5">
                <button
                  type="button"
                  disabled={kindBusy}
                  onClick={handleSendKindLink}
                  className="w-full min-h-[48px] rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-sm font-medium flex items-center justify-center gap-2 transition disabled:opacity-60"
                >
                  {linkCopied ? (
                    <>
                      <Check className="w-4 h-4" />
                      Copied Kind Link (+50 when opened)
                    </>
                  ) : (
                    <>
                      <Share2 className="w-4 h-4" />
                      Send a Kind Link (+50 coins)
                    </>
                  )}
                </button>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  When a friend on another device opens your link and presses Give a tap, you get +50 coins and they start with +25 coins.
                </p>

                <div className="pt-2 border-t border-white/10 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-xs text-slate-300">No proof needed. We trust you.</p>
                    <p className="text-[11px] text-slate-500">Honour system, up to 2 per hour.</p>
                  </div>
                  <button
                    type="button"
                    disabled={honourSecondsLeft > 0 || honourBusy}
                    onClick={handleHonourClaim}
                    className="min-h-[48px] px-4 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-medium text-white disabled:opacity-45 shrink-0 tabular-nums"
                  >
                    {honourSecondsLeft > 0
                      ? `I did it (${honourSecondsLeft}s)`
                      : "I did it (+20)"}
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-3.5">
            {/* Charity Running Total */}
            <div className="rounded-2xl bg-emerald-500/10 border border-emerald-400/20 px-4 py-3 flex items-center justify-between gap-3">
              <div>
                <p className="text-xs text-emerald-300 font-medium">
                  Given so far (demo total)
                </p>
                <p className="text-[11px] text-slate-400 truncate max-w-[220px]">
                  {charityName}
                </p>
              </div>
              <p className="text-lg font-semibold text-emerald-200 tabular-nums">
                {formatGbpSymbol(charityTotalPence)}
              </p>
            </div>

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
                  className="rounded-2xl bg-white/[0.04] border border-white/10 p-4"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-medium text-white">{p.name}</h3>
                        {ownedCount > 0 && (
                          <span className="rounded-full bg-amber-400/15 text-amber-300 px-2 py-0.5 text-[11px] font-medium">
                            {ownedCount} ready
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-400 mt-0.5">{p.shortDesc}</p>
                      <p className="text-[11px] text-emerald-300/80 mt-1">
                        Coins add {formatGbp(COIN_SPONSOR_MATCH_PENCE)} ({SPONSOR_MATCH_LABEL}). Paid demo gives {p.charityPercent}% ({formatGbp(p.charityPence)}) to charity.
                      </p>
                    </div>
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={!canAfford || buyBusy}
                      onClick={() => executePurchase(p, "coins")}
                      className="min-h-[48px] rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-medium disabled:opacity-40 flex items-center justify-center gap-1.5 transition"
                    >
                      <Coins className="w-3.5 h-3.5 text-amber-300" />
                      {canAfford ? `${p.coinCost} coins` : `Need ${p.coinCost} coins`}
                    </button>
                    <button
                      type="button"
                      disabled={buyBusy}
                      onClick={() => setCheckoutPowerup(p)}
                      className="min-h-[48px] rounded-xl bg-amber-400/20 hover:bg-amber-400/30 border border-amber-400/35 text-amber-200 text-xs font-medium flex items-center justify-center gap-1.5 transition"
                    >
                      <Zap className="w-3.5 h-3.5" />
                      {formatGbp(p.pricePence)} (demo)
                    </button>
                  </div>
                </div>
              );
            })}

            <p className="text-[11px] text-slate-500 text-center pt-1">
              Every coin purchase adds 1p from the sponsor pool ({SPONSOR_MATCH_LABEL}). Paid buttons use demo mode only.
            </p>
          </div>
        )}
      </div>

      {/* Demo Checkout Modal */}
      {checkoutPowerup && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-sm rounded-3xl strata-glass border border-white/15 p-5 shadow-2xl">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 border border-amber-400/30 px-3 py-1 text-xs font-medium text-amber-300 mb-3">
              Demo mode: no real payment is taken
            </div>
            <h3 className="text-lg font-medium text-white">{checkoutPowerup.name}</h3>
            <p className="text-xs text-slate-400 mt-1">{checkoutPowerup.shortDesc}</p>

            <div className="mt-4 rounded-2xl bg-white/5 border border-white/10 p-3.5 space-y-1.5 text-sm">
              <p className="text-slate-100 font-medium">
                {formatGbp(checkoutPowerup.pricePence)}: {formatGbp(checkoutPowerup.charityPence)} goes to charity
              </p>
              <p className="text-xs text-slate-400">
                Beneficiary: {charityName}
              </p>
            </div>

            <div className="mt-5 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setCheckoutPowerup(null)}
                className="min-h-[48px] rounded-xl bg-white/10 hover:bg-white/15 text-sm text-slate-200"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={buyBusy}
                onClick={() => executePurchase(checkoutPowerup, "demo_paid")}
                className="min-h-[48px] rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-sm font-semibold disabled:opacity-50"
              >
                {buyBusy ? "Processing..." : "Pay (demo)"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
