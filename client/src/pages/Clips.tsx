import React, { useEffect, useRef, useState } from "react";
import { EyeOff, Pause, Play } from "lucide-react";
import {
  SHELL_LAYERS,
  TOTAL_SHELL_CELLS,
  createEmptyGraffiti,
  createInitialCellHp,
  getNearestCellsInLayer,
} from "@shared/strata";
import { SphereCanvas, type SphereCanvasHandle } from "@/strata/SphereCanvas";

type ClipMode =
  | "glass"
  | "ice"
  | "stone"
  | "metal"
  | "crystal"
  | "core_reveal"
  | "graffiti_glass";

const CLIP_OPTIONS: { id: ClipMode; label: string; durationSec: number }[] = [
  { id: "glass", label: "Glass", durationSec: 3 },
  { id: "ice", label: "Ice", durationSec: 3 },
  { id: "stone", label: "Stone", durationSec: 3 },
  { id: "metal", label: "Metal", durationSec: 3 },
  { id: "crystal", label: "Crystal", durationSec: 3 },
  { id: "core_reveal", label: "Core reveal", durationSec: 5 },
  { id: "graffiti_glass", label: "Graffiti on Glass", durationSec: 3 },
];

export default function Clips() {
  const sphereRef = useRef<SphereCanvasHandle | null>(null);
  const [selected, setSelected] = useState<ClipMode>("glass");
  const [playing, setPlaying] = useState(true);
  const [hiddenUi, setHiddenUi] = useState(false);

  // Restore controls with Escape key
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && hiddenUi) setHiddenUi(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hiddenUi]);

  // Run looping scripted clip animation (silent, for screen-recording into Mirelo)
  useEffect(() => {
    if (!playing) return;
    let cancelled = false;
    const timers: number[] = [];

    const schedule = (ms: number, fn: () => void) => {
      const id = window.setTimeout(() => {
        if (!cancelled) fn();
      }, ms);
      timers.push(id);
    };

    const runCycle = () => {
      if (cancelled) return;
      const baseMax = [2, 2, 3, 4, 5];

      if (selected === "core_reveal") {
        // Empty all 5 shell layers so only the pulsing Core is visible
        const hp = new Uint8Array(TOTAL_SHELL_CELLS);
        const graf = createEmptyGraffiti();
        sphereRef.current?.syncState(hp, graf, baseMax, 5, 60, 60, false);
        schedule(350, () => {
          sphereRef.current?.syncState(hp, graf, baseMax, 5, 25, 60, false);
        });
        schedule(850, () => {
          sphereRef.current?.triggerCoreReveal();
          sphereRef.current?.syncState(hp, graf, baseMax, 5, 0, 60, false);
        });
        schedule(5400, runCycle);
        return;
      }

      if (selected === "graffiti_glass") {
        const hp = createInitialCellHp(baseMax);
        const graf = createEmptyGraffiti();
        sphereRef.current?.syncState(hp, graf, baseMax, 0, 60, 60, false);

        const cluster = getNearestCellsInLayer(72, 12);
        const strokeOrder = cluster.slice(0, 10);
        strokeOrder.forEach((cellIdx, i) => {
          schedule(350 + i * 180, () => {
            graf[cellIdx] = i < 5 ? 6 : 9; // Electric Cyan into Magenta
            sphereRef.current?.syncState(hp, graf, baseMax, 0, 60, 60, false);
            sphereRef.current?.triggerTapImpact(cellIdx, 0);
          });
        });

        schedule(4000, runCycle); // 3s clip + 1s gap
        return;
      }

      // Material shatter clip (3s action + 1s gap)
      const layerIdx = SHELL_LAYERS.findIndex((l) => l.key === selected);
      const layer = SHELL_LAYERS[Math.max(0, layerIdx)];
      const hp = createInitialCellHp(baseMax);
      const graf = createEmptyGraffiti();
      // Clear outer layers above selected material so close-up shows this material directly
      for (let l = 0; l < layer.index; l++) {
        const outer = SHELL_LAYERS[l];
        hp.fill(0, outer.startIndex, outer.startIndex + outer.cellCount);
      }

      sphereRef.current?.syncState(hp, graf, baseMax, layer.index, 60, 60, false);

      // Pick a tight front-facing patch of tiles to crack and shatter over ~2.8s
      const centreIdx = layer.startIndex + Math.floor(layer.cellCount * 0.48);
      const patch = getNearestCellsInLayer(centreIdx, 14);
      const maxHp = baseMax[layer.index];

      // Progressive hits then dramatic breaks
      patch.slice(0, 9).forEach((cellIdx, i) => {
        const hitStart = 250 + i * 240;
        // First crack
        schedule(hitStart, () => {
          hp[cellIdx] = Math.max(1, Math.floor(maxHp * 0.5));
          sphereRef.current?.triggerTapImpact(cellIdx, layer.index);
          sphereRef.current?.syncState(hp, graf, baseMax, layer.index, 60, 60, false);
        });
        // Break shatter
        schedule(hitStart + 180, () => {
          hp[cellIdx] = 0;
          sphereRef.current?.triggerBreakEffect(cellIdx, layer.index);
          sphereRef.current?.syncState(hp, graf, baseMax, layer.index, 60, 60, false);
        });
      });

      // Loop after 3s action + 1s clean gap
      schedule(4000, runCycle);
    };

    runCycle();

    return () => {
      cancelled = true;
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, [selected, playing]);

  return (
    <div
      onClick={() => {
        if (hiddenUi) setHiddenUi(false);
      }}
      className={`relative w-screen h-screen bg-black overflow-hidden select-none ${
        hiddenUi ? "cursor-none" : ""
      }`}
    >
      {/* Close-up zoomed 3D sphere */}
      <div className="absolute inset-0 scale-[1.28]">
        <SphereCanvas
          ref={sphereRef}
          interactive={false}
          screenMode={false}
          reducedMotion={false}
        />
      </div>

      {/* Minimal Recording Controls */}
      {!hiddenUi && (
        <div className="fixed bottom-6 inset-x-0 z-30 flex justify-center px-4">
          <div className="rounded-2xl bg-zinc-950/90 border border-white/15 px-3 py-2.5 flex flex-wrap items-center justify-center gap-2 shadow-2xl">
            {CLIP_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setSelected(opt.id);
                  setPlaying(true);
                }}
                className={`min-h-[44px] px-3.5 rounded-xl text-xs font-medium transition ${
                  selected === opt.id
                    ? "bg-white text-black"
                    : "bg-white/5 text-slate-300 hover:bg-white/10"
                }`}
              >
                {opt.label}
              </button>
            ))}

            <div className="w-px h-7 bg-white/15 mx-1" />

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setPlaying((p) => !p);
              }}
              className="min-h-[44px] px-3.5 rounded-xl bg-amber-400 text-black text-xs font-semibold flex items-center gap-1.5"
            >
              {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              {playing ? "Pause" : "Play"}
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setHiddenUi(true);
              }}
              className="min-h-[44px] px-3.5 rounded-xl bg-white/10 hover:bg-white/15 text-xs text-white flex items-center gap-1.5"
            >
              <EyeOff className="w-4 h-4" />
              Hide controls
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
