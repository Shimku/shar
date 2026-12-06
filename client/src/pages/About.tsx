import React, { useEffect, useState } from "react";
import { Link } from "wouter";
import { formatGbpSymbol } from "@shared/strata";

interface LedgerData {
  prizeText: string;
  charityName: string;
  charityTotalPence: number;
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
    <div className="min-h-screen bg-black text-white font-grotesk pb-16">
      <header className="border-b border-white sticky top-0 z-20 bg-black">
        <div className="max-w-lg mx-auto px-5 py-4 flex items-center justify-between">
          <Link href="/" className="min-h-[40px] text-sm text-neutral-300">
            Back
          </Link>
          <span className="font-doto text-xs tracking-widest">ABOUT</span>
        </div>
      </header>

      <main className="max-w-lg mx-auto px-5 pt-10 space-y-6">
        <h1 className="font-doto text-5xl tracking-wide">SHAR</h1>
        <p className="text-lg">A sphere the whole room breaks together.</p>

        <div className="space-y-3 text-sm leading-relaxed text-neutral-200">
          <p>Tap to break it, layer by layer, down to the core.</p>
          <p>Find secret tiles. Each one is a prize ticket.</p>
          <p>30% of every purchase goes to charity.</p>
        </div>

        <p className="font-doto text-xl">
          {formatGbpSymbol(ledger?.charityTotalPence ?? 0)} raised by everyone
        </p>

        <div className="space-y-2 text-sm text-neutral-400 pt-6 border-t border-white">
          <p>Made at Gaming Hack: Play with Purposes, London, December 2026.</p>
          <p>Built with Manus. Sound by Mirelo.</p>
          <p>Inspired by Curiosity: What&apos;s Inside the Cube? by 22cans.</p>
          <p>By Nikita Shimkus.</p>
        </div>
      </main>
    </div>
  );
}
