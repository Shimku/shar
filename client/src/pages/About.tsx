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
      return "Surge";
    case "stamp":
      return "Stamp";
    case "paint_refill":
      return "Ink Refill";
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
          <p className="text-sm text-slate-400 mt-3 leading-relaxed">
            Shar is a shared live-room game. Everyone who opens the link taps the same 3D sphere until the five outer shells fall away and one final tap breaks the glowing Core.
          </p>
        </div>

        {/* Live Charity Ledger Banner */}
        <section className="rounded-3xl bg-emerald-500/10 border border-emerald-400/25 p-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-xs uppercase tracking-widest text-emerald-300 font-medium">
                {formatGbpSymbol(ledger?.charityTotalPence ?? 0)} to charity
              </p>
              <p className="text-sm text-slate-300 mt-1">
                {ledger?.charityName || "A charity chosen by the crowd"}
              </p>
            </div>
            <p className="text-4xl font-semibold text-emerald-200 tabular-nums">
              {formatGbpSymbol(ledger?.charityTotalPence ?? 0)}
            </p>
          </div>

          {ledger && ledger.recentContributions.length > 0 && (
            <div className="mt-5 pt-4 border-t border-emerald-400/20">
              <p className="text-xs text-emerald-200/80 mb-2">Recent contributions</p>
              <div className="space-y-1.5 max-h-52 overflow-y-auto">
                {ledger.recentContributions.map((c) => (
                  <div
                    key={c.id}
                    className="flex items-center justify-between gap-2 text-xs text-slate-300"
                  >
                    <span className="truncate">
                      {c.nickname} · {formatItemLabel(c.powerupId)}{" "}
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

        {/* The prize */}
        <section className="rounded-3xl strata-glass p-6 space-y-3">
          <h2 className="text-lg font-medium text-white flex items-center gap-2">
            <Trophy className="w-5 h-5 text-amber-300" />
            The prize
          </h2>
          <p className="text-sm text-slate-300 leading-relaxed">
            The event host holds the round prize and hands it over directly after the Core breaks. The winner receives a 6-character claim code matching the host console, and can choose to keep the prize, give it to charity, or split it.
          </p>
        </section>

        {/* Where the money goes */}
        <section className="rounded-3xl strata-glass p-6 space-y-4">
          <h2 className="text-lg font-medium text-white flex items-center gap-2">
            <Heart className="w-5 h-5 text-rose-300" />
            Where the money goes
          </h2>
          <p className="text-sm text-slate-300 leading-relaxed">
            Every tool can be earned free with coins, or tried using the demo checkout button. This demo takes no real payments or card details.
          </p>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs uppercase tracking-wider text-slate-400 border-b border-white/10">
                <tr>
                  <th className="py-2.5 pr-4">Item</th>
                  <th className="py-2.5 pr-4">Coins</th>
                  <th className="py-2.5 pr-4">Demo price</th>
                  <th className="py-2.5">Charity share</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10 text-slate-200">
                {POWERUPS.map((p) => (
                  <tr key={p.id}>
                    <td className="py-3 pr-4 font-medium">{p.name}</td>
                    <td className="py-3 pr-4 tabular-nums">{p.coinCost}</td>
                    <td className="py-3 pr-4 tabular-nums">{formatGbp(p.pricePence)}</td>
                    <td className="py-3 text-emerald-300 tabular-nums">
                      {p.charityPercent}% ({formatGbp(p.charityPence)})
                    </td>
                  </tr>
                ))}
                <tr>
                  <td className="py-3 pr-4 font-medium">Stamp</td>
                  <td className="py-3 pr-4 tabular-nums">{STAMP_COIN_COST}</td>
                  <td className="py-3 pr-4 tabular-nums">{formatGbp(STAMP_PRICE_PENCE)}</td>
                  <td className="py-3 text-emerald-300 tabular-nums">
                    {STAMP_CHARITY_PERCENT}% ({formatGbp(STAMP_CHARITY_PENCE)})
                  </td>
                </tr>
                <tr>
                  <td className="py-3 pr-4 font-medium">Ink Refill</td>
                  <td className="py-3 pr-4 tabular-nums">{PAINT_REFILL_COIN_COST}</td>
                  <td className="py-3 pr-4 text-slate-500">Coins only</td>
                  <td className="py-3 text-emerald-300 tabular-nums">
                    {formatGbp(COIN_SPONSOR_MATCH_PENCE)} ({SPONSOR_MATCH_LABEL})
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        {/* Fair play */}
        <section className="rounded-3xl strata-glass p-6 space-y-3">
          <h2 className="text-lg font-medium text-white flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-sky-300" />
            Fair play
          </h2>
          <p className="text-sm text-slate-300 leading-relaxed">
            Taps are free and unlimited. Coins are earned by tapping, playing quick mini-games, or sharing a Shar link with a friend.
          </p>
          <p className="text-sm text-slate-300 leading-relaxed">
            Draw mode lets you sketch freehand on any exposed tile across any layer, using a free ink tank that refills slowly over 30 seconds. Eraser removes only your own strokes, and drawings and stamps disappear when their tile breaks.
          </p>
          <p className="text-sm text-slate-300 leading-relaxed">
            Shar collects no personal data, phone numbers, or contacts. Your browser stores only an anonymous device ID and your chosen nickname.
          </p>
        </section>

        <footer className="text-center text-xs text-slate-500 pt-2">
          Sound effects made with Mirelo
        </footer>
      </main>
    </div>
  );
}
