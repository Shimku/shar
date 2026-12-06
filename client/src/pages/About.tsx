import React, { useEffect, useState } from "react";
import { Link } from "wouter";
import { ArrowLeft, Heart, ShieldCheck, Trophy } from "lucide-react";
import {
  COIN_SPONSOR_MATCH_PENCE,
  PAINT_REFILL_COIN_COST,
  POWERUPS,
  SPONSOR_MATCH_LABEL,
  STAMP_CHARITY_PENCE,
  STAMP_CHARITY_PERCENT,
  STAMP_COIN_COST,
  STAMP_PRICE_PENCE,
  formatGbp,
  formatGbpSymbol,
} from "@shared/strata";

interface LedgerData {
  prizeText: string;
  charityName: string;
  charityTotalPence: number;
  recentContributions: {
    id: number;
    nickname: string;
    powerupId: string;
    paymentMethod: "coins" | "demo_paid";
    coinsSpent: number;
    paidPence: number;
    charityPence: number;
    charitySource: string;
    createdAt: string;
  }[];
}

function formatItemLabel(id: string): string {
  switch (id) {
    case "chisel":
      return "Chisel";
    case "shockwave":
      return "Shockwave";
    case "surge":
      return "Crowd Surge";
    case "stamp":
      return "Tile Stamp";
    case "paint_refill":
      return "Paint Refill";
    default:
      return id;
  }
}

export default function About() {
  const [ledger, setLedger] = useState<LedgerData | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      fetch("/api/strata/about-ledger", { cache: "no-store" })
        .then((r) => r.json())
        .then((d) => {
          if (!cancelled && d.ok) setLedger(d as LedgerData);
        })
        .catch(() => {});
    };
    load();
    const id = window.setInterval(load, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);

  return (
    <div className="min-h-screen bg-[#06070b] text-slate-200 pb-20">
      <header className="border-b border-white/10 bg-[#0a0c12]/90 backdrop-blur sticky top-0 z-20">
        <div className="max-w-3xl mx-auto px-5 py-4 flex items-center justify-between">
          <Link
            href="/"
            className="min-h-[48px] px-3 -ml-3 rounded-xl hover:bg-white/5 flex items-center gap-2 text-sm text-slate-300"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Shar
          </Link>
          <span className="text-xs uppercase tracking-[0.2em] text-slate-400">About Shar</span>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-5 pt-8 space-y-8">
        <div>
          <h1 className="text-3xl font-light tracking-tight text-white">
            Break it together. Reach the core.
          </h1>
          <p className="text-xs text-slate-400 mt-1">Shar means sphere in Russian.</p>
          <p className="text-sm text-slate-400 mt-3 leading-relaxed">
            Shar is a shared live-room game. Everyone who opens the link taps the exact same 3D sphere until the five outer shells fall away and one final tap breaks the glowing Core.
          </p>
        </div>

        {/* Live Charity Ledger Banner */}
        <section className="rounded-3xl bg-emerald-500/10 border border-emerald-400/25 p-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-xs uppercase tracking-widest text-emerald-300 font-medium">
                Given so far (demo total)
              </p>
              <p className="text-sm text-slate-300 mt-1">
                Beneficiary: {ledger?.charityName || "A charity chosen by the crowd"}
              </p>
            </div>
            <p className="text-4xl font-semibold text-emerald-200 tabular-nums">
              {formatGbpSymbol(ledger?.charityTotalPence ?? 0)}
            </p>
          </div>

          {ledger && ledger.recentContributions.length > 0 && (
            <div className="mt-5 pt-4 border-t border-emerald-400/20">
              <p className="text-xs text-emerald-200/80 mb-2">Recent demo contributions</p>
              <div className="space-y-1.5 max-h-52 overflow-y-auto">
                {ledger.recentContributions.map((c) => (
                  <div
                    key={c.id}
                    className="flex items-center justify-between gap-2 text-xs text-slate-300"
                  >
                    <span className="truncate">
                      {c.nickname} bought {formatItemLabel(c.powerupId)}{" "}
                      {c.paymentMethod === "coins"
                        ? `(${c.coinsSpent} coins, ${c.charitySource || SPONSOR_MATCH_LABEL})`
                        : `(${formatGbp(c.paidPence)} demo)`}
                    </span>
                    <span className="text-emerald-300 font-medium tabular-nums shrink-0">
                      +{formatGbp(c.charityPence)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Section 1: The prize */}
        <section className="rounded-3xl strata-glass p-6 space-y-3">
          <h2 className="text-lg font-medium text-white flex items-center gap-2">
            <Trophy className="w-5 h-5 text-amber-300" />
            The prize
          </h2>
          <p className="text-sm text-slate-300 leading-relaxed">
            Current round prize:{" "}
            <span className="text-amber-200 font-medium">
              {ledger?.prizeText || "A mystery prize from the host"}
            </span>
            . The event host holds the prize and hands it over in person or by direct arrangement right after the round ends.
          </p>
          <p className="text-sm text-slate-300 leading-relaxed">
            When the Core breaks, the winning player receives a unique 6-character claim code that also appears on the host console. On the winner screen, the winner can choose to keep the prize, give it to charity, or split it.
          </p>
        </section>

        {/* Section 2: Where the money goes */}
        <section className="rounded-3xl strata-glass p-6 space-y-4">
          <h2 className="text-lg font-medium text-white flex items-center gap-2">
            <Heart className="w-5 h-5 text-rose-300" />
            Where the money goes
          </h2>
          <p className="text-sm text-slate-300 leading-relaxed">
            Every tool can be earned free with coins, or tried using the demo checkout button. This demo uses no real payments and takes no card details.
          </p>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs uppercase tracking-wider text-slate-400 border-b border-white/10">
                <tr>
                  <th className="py-2.5 pr-4">Item</th>
                  <th className="py-2.5 pr-4">Coin cost</th>
                  <th className="py-2.5 pr-4">Demo price</th>
                  <th className="py-2.5">Charity share</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10 text-slate-200">
                {POWERUPS.map((p) => (
                  <tr key={p.id}>
                    <td className="py-3 pr-4 font-medium">{p.name}</td>
                    <td className="py-3 pr-4 tabular-nums">{p.coinCost} coins</td>
                    <td className="py-3 pr-4 tabular-nums">{formatGbp(p.pricePence)}</td>
                    <td className="py-3 text-emerald-300 tabular-nums">
                      {p.charityPercent}% ({formatGbp(p.charityPence)})
                    </td>
                  </tr>
                ))}
                <tr>
                  <td className="py-3 pr-4 font-medium">Tile Stamp (1 tile)</td>
                  <td className="py-3 pr-4 tabular-nums">{STAMP_COIN_COST} coins</td>
                  <td className="py-3 pr-4 tabular-nums">{formatGbp(STAMP_PRICE_PENCE)}</td>
                  <td className="py-3 text-emerald-300 tabular-nums">
                    {STAMP_CHARITY_PERCENT}% ({formatGbp(STAMP_CHARITY_PENCE)})
                  </td>
                </tr>
                <tr>
                  <td className="py-3 pr-4 font-medium">Paint Tank Refill</td>
                  <td className="py-3 pr-4 tabular-nums">{PAINT_REFILL_COIN_COST} coins</td>
                  <td className="py-3 pr-4 text-slate-500">Coins only</td>
                  <td className="py-3 text-emerald-300 tabular-nums">
                    {formatGbp(COIN_SPONSOR_MATCH_PENCE)} ({SPONSOR_MATCH_LABEL})
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <p className="text-xs text-slate-400 leading-relaxed">
            Every coin purchase (power-ups, paint refills, and tile stamps) also adds {formatGbp(COIN_SPONSOR_MATCH_PENCE)} from a sponsor pool ({SPONSOR_MATCH_LABEL}), so the charity counter grows visibly as the room plays.
          </p>
        </section>

        {/* Section 3: Fair play */}
        <section className="rounded-3xl strata-glass p-6 space-y-3">
          <h2 className="text-lg font-medium text-white flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-sky-300" />
            Fair play
          </h2>
          <p className="text-sm text-slate-300 leading-relaxed">
            Taps are always free and unlimited. There are no tap caps or paywalls to play. Power-ups only speed things up, and coins are earned simply by tapping, playing the Odd One Out puzzle, or completing small kind acts.
          </p>
          <p className="text-sm text-slate-300 leading-relaxed">
            Shar collects no personal data, phone numbers, contacts, or message content. Your device gets an anonymous random ID in your browser and a friendly editable nickname. The host verifies the winner in person or using the 6-character claim code.
          </p>
          <p className="text-sm text-slate-300 leading-relaxed">
            Paint mode includes a free 20-tile tank that tops itself up by 1 tile every 3 seconds, and painting never breaks tiles. Single-tile image stamps stay hidden until the host approves them, and disappear once that tile is broken. Anyone can report a nickname to the host at any time.
          </p>
        </section>

        <footer className="text-center text-xs text-slate-500 pt-2">
          Sound effects made with Mirelo
        </footer>
      </main>
    </div>
  );
}
