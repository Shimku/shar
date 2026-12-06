import React, { useEffect, useState } from "react";
import { Link } from "wouter";
import { ArrowLeft, Heart, ShieldCheck, Trophy } from "lucide-react";
import { POWERUPS, formatGbp, formatGbpSymbol } from "@shared/strata";

interface LedgerData {
  prizeText: string;
  charityName: string;
  charityTotalPence: number;
  recentContributions: {
    id: number;
    nickname: string;
    powerupId: string;
    paidPence: number;
    charityPence: number;
    createdAt: string;
  }[];
}

export default function About() {
  const [ledger, setLedger] = useState<LedgerData | null>(null);

  useEffect(() => {
    fetch("/api/strata/about-ledger", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (d.ok) setLedger(d as LedgerData);
      })
      .catch(() => {});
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
            Back to Strata
          </Link>
          <span className="text-xs uppercase tracking-[0.2em] text-slate-400">About Strata</span>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-5 pt-8 space-y-8">
        <div>
          <h1 className="text-3xl font-light tracking-tight text-white">
            Break it together. Reach the core.
          </h1>
          <p className="text-sm text-slate-400 mt-2 leading-relaxed">
            Strata is a shared live-room game. Everyone who opens the link taps the exact same 3D sphere until the five outer shells fall away and one final tap breaks the glowing Core.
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
              <div className="space-y-1.5 max-h-44 overflow-y-auto">
                {ledger.recentContributions.map((c) => (
                  <div
                    key={c.id}
                    className="flex items-center justify-between text-xs text-slate-300"
                  >
                    <span>
                      {c.nickname} bought {c.powerupId} ({formatGbp(c.paidPence)} demo)
                    </span>
                    <span className="text-emerald-300 font-medium tabular-nums">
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
            Every power-up can be earned free with coins, or tried using the demo checkout button. This demo uses no real payments and takes no card details.
          </p>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs uppercase tracking-wider text-slate-400 border-b border-white/10">
                <tr>
                  <th className="py-2.5 pr-4">Power-up</th>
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
              </tbody>
            </table>
          </div>

          <p className="text-xs text-slate-400 leading-relaxed">
            Coin purchases never add to the charity total. Only paid demo purchases are counted in the "Given so far (demo total)" ledger above.
          </p>
        </section>

        {/* Section 3: Fair play */}
        <section className="rounded-3xl strata-glass p-6 space-y-3">
          <h2 className="text-lg font-medium text-white flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-sky-300" />
            Fair play
          </h2>
          <p className="text-sm text-slate-300 leading-relaxed">
            Taps are always free and unlimited. There are no refill timers and no tap caps. Power-ups only speed things up, and coins are earned simply by tapping, playing the Odd One Out puzzle, or completing small kind acts.
          </p>
          <p className="text-sm text-slate-300 leading-relaxed">
            Strata collects no personal data, phone numbers, contacts, or message content. Your device gets an anonymous random ID in your browser and a friendly editable nickname. The host verifies the winner in person or using the 6-character claim code.
          </p>
          <p className="text-sm text-slate-300 leading-relaxed">
            Brush drawings appear live on the current outer shell until those tiles are broken. Uploaded image stamps stay hidden until the host approves them, and anyone can report a nickname to the host at any time.
          </p>
        </section>

        <footer className="text-center text-xs text-slate-500 pt-2">
          Sound effects made with Mirelo
        </footer>
      </main>
    </div>
  );
}
