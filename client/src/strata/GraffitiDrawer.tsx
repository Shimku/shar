import React, { useRef } from "react";
import { Coins, Eraser, ImagePlus, Paintbrush, X } from "lucide-react";
import {
  GRAFFITI_PALETTE,
  PAINT_REFILL_COIN_COST,
  PAINT_TANK_MAX,
  SPONSOR_MATCH_LABEL,
  STAMP_CHARITY_PENCE,
  STAMP_CHARITY_PERCENT,
  STAMP_COIN_COST,
  STAMP_MAX_BYTES,
  STAMP_MAX_DIM,
  STAMP_PRICE_PENCE,
  formatGbp,
} from "@shared/strata";

export interface PreparedStamp {
  previewDataUrl: string;
  fileName: string;
}

export interface GraffitiDrawerProps {
  tool: "brush" | "stamp";
  onToolChange: (tool: "brush" | "stamp") => void;
  selectedColor: number; // 0 = eraser, 1..16 = palette
  onSelectColor: (idx: number) => void;
  paintTank: number;
  paintNextRefillInMs: number;
  coins: number;
  refillBusy: boolean;
  onRefillPaint: () => void;
  preparedStamp: PreparedStamp | null;
  onStampPrepared: (stamp: PreparedStamp | null) => void;
  pendingStampStatus: "none" | "pending";
  showFirstHint: boolean;
  onDismissHint: () => void;
  onToast: (msg: string) => void;
}

const HEX_CLIP_STYLE: React.CSSProperties = {
  clipPath: "polygon(50% 2%, 95% 26%, 95% 74%, 50% 98%, 5% 74%, 5% 26%)",
};

export function GraffitiDrawer({
  tool,
  onToolChange,
  selectedColor,
  onSelectColor,
  paintTank,
  paintNextRefillInMs,
  coins,
  refillBusy,
  onRefillPaint,
  preparedStamp,
  onStampPrepared,
  pendingStampStatus,
  showFirstHint,
  onDismissHint,
  onToast,
}: GraffitiDrawerProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    if (!["image/png", "image/jpeg", "image/jpg"].includes(file.type.toLowerCase())) {
      onToast("Please choose a PNG or JPEG image.");
      return;
    }
    if (file.size > STAMP_MAX_BYTES) {
      onToast("Image must be 200 KB or smaller.");
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || "");
      const img = new Image();
      img.onload = () => {
        if (img.naturalWidth > STAMP_MAX_DIM || img.naturalHeight > STAMP_MAX_DIM) {
          onToast("Image must be at most 512 px on each side.");
          return;
        }
        let finalDataUrl = dataUrl;
        if (img.naturalWidth !== img.naturalHeight) {
          const side = Math.min(img.naturalWidth, img.naturalHeight);
          const sx = Math.floor((img.naturalWidth - side) / 2);
          const sy = Math.floor((img.naturalHeight - side) / 2);
          const canvas = document.createElement("canvas");
          canvas.width = side;
          canvas.height = side;
          const ctx = canvas.getContext("2d");
          if (ctx) {
            ctx.drawImage(img, sx, sy, side, side, 0, 0, side, side);
            const isPng = file.type.toLowerCase() === "image/png";
            finalDataUrl = isPng
              ? canvas.toDataURL("image/png")
              : canvas.toDataURL("image/jpeg", 0.9);
          }
        }
        onStampPrepared({
          previewDataUrl: finalDataUrl,
          fileName: file.name,
        });
        onToast("Tap any tile on the sphere to place your stamp.");
      };
      img.onerror = () => onToast("Could not read that image.");
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  };

  const tankPct = Math.max(0, Math.min(100, Math.round((paintTank / PAINT_TANK_MAX) * 100)));
  const refillSec = Math.max(1, Math.ceil(paintNextRefillInMs / 1000));
  const canRefill = coins >= PAINT_REFILL_COIN_COST && !refillBusy;

  return (
    <div className="w-full max-w-md mx-auto rounded-2xl strata-glass px-3.5 py-3 shadow-xl pointer-events-auto">
      {showFirstHint && (
        <div className="mb-2.5 flex items-center justify-between gap-2 rounded-xl bg-sky-500/15 border border-sky-400/25 px-3 py-2 text-xs text-sky-100">
          <span>
            Tap or drag to paint single tiles. Drag outside or use two fingers to rotate.
          </span>
          <button
            type="button"
            onClick={onDismissHint}
            aria-label="Dismiss hint"
            className="p-1 text-sky-200 hover:text-white shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="flex items-center justify-between gap-2 mb-2.5">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onToolChange("brush")}
            className={`min-h-[40px] px-3 rounded-xl text-xs font-medium flex items-center gap-1.5 transition ${
              tool === "brush"
                ? "bg-white text-slate-950"
                : "bg-white/5 text-slate-300 hover:bg-white/10"
            }`}
          >
            <Paintbrush className="w-3.5 h-3.5" />
            Paint
          </button>
          <button
            type="button"
            onClick={() => onToolChange("stamp")}
            className={`min-h-[40px] px-3 rounded-xl text-xs font-medium flex items-center gap-1.5 transition ${
              tool === "stamp"
                ? "bg-white text-slate-950"
                : "bg-white/5 text-slate-300 hover:bg-white/10"
            }`}
          >
            <ImagePlus className="w-3.5 h-3.5" />
            Stamp (1 tile)
          </button>
        </div>

        {tool === "brush" ? (
          <div className="flex items-center gap-2 min-w-0">
            <div className="flex flex-col items-end">
              <div className="flex items-center gap-1.5 text-[11px] tabular-nums">
                <span className={paintTank === 0 ? "text-amber-300 font-medium" : "text-slate-200"}>
                  {paintTank}/{PAINT_TANK_MAX}
                </span>
                {paintTank < PAINT_TANK_MAX && (
                  <span className="text-slate-400">+1 in {refillSec}s</span>
                )}
              </div>
              <div className="w-20 h-1.5 rounded-full bg-white/10 overflow-hidden mt-1">
                <div
                  className={`h-full rounded-full transition-all duration-200 ${
                    paintTank === 0 ? "bg-amber-400" : "bg-sky-300"
                  }`}
                  style={{ width: `${tankPct}%` }}
                />
              </div>
            </div>
          </div>
        ) : (
          pendingStampStatus === "pending" && (
            <span className="text-[11px] text-amber-300">Waiting for host</span>
          )
        )}
      </div>

      {tool === "brush" ? (
        <div className="space-y-2.5">
          {paintTank <= 0 && (
            <div className="flex items-center justify-between gap-2 rounded-xl bg-amber-500/15 border border-amber-400/30 px-3 py-2">
              <div className="min-w-0">
                <p className="text-xs text-amber-200 font-medium">Paint tank empty</p>
                <p className="text-[11px] text-amber-100/75">
                  Refills +1 every 3s for free, or refill now (+1p {SPONSOR_MATCH_LABEL}).
                </p>
              </div>
              <button
                type="button"
                disabled={!canRefill}
                onClick={onRefillPaint}
                className="min-h-[40px] px-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-semibold shrink-0 disabled:opacity-45 flex items-center gap-1.5 transition"
              >
                <Coins className="w-3.5 h-3.5" />
                {refillBusy ? "Refilling..." : `Refill paint: ${PAINT_REFILL_COIN_COST} coins`}
              </button>
            </div>
          )}

          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            <button
              type="button"
              onClick={() => onSelectColor(0)}
              aria-label="Eraser"
              title="Eraser (free)"
              className={`w-9 h-9 rounded-full shrink-0 flex items-center justify-center border transition ${
                selectedColor === 0
                  ? "border-white bg-white/20 scale-105"
                  : "border-white/20 bg-white/5 text-slate-300"
              }`}
            >
              <Eraser className="w-4 h-4" />
            </button>
            {GRAFFITI_PALETTE.map((swatch) => (
              <button
                key={swatch.index}
                type="button"
                onClick={() => onSelectColor(swatch.index)}
                aria-label={swatch.name}
                title={swatch.name}
                className={`w-9 h-9 rounded-full shrink-0 border-2 transition ${
                  selectedColor === swatch.index
                    ? "border-white scale-110 shadow-md"
                    : "border-transparent hover:scale-105"
                }`}
                style={{ backgroundColor: swatch.hex }}
              />
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg"
            onChange={handleFileChange}
            className="hidden"
          />

          {pendingStampStatus === "pending" ? (
            <div className="w-full rounded-xl bg-amber-500/10 border border-amber-400/25 px-3 py-2.5 text-xs text-amber-200">
              Waiting for host approval. Your single-tile stamp appears at full detail once approved.
            </div>
          ) : preparedStamp ? (
            <div className="flex items-center justify-between gap-3 w-full">
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className="w-12 h-12 bg-white/10 p-0.5 shrink-0 flex items-center justify-center"
                  style={HEX_CLIP_STYLE}
                >
                  <img
                    src={preparedStamp.previewDataUrl}
                    alt="Hexagon stamp preview"
                    className="w-full h-full object-cover"
                    style={HEX_CLIP_STYLE}
                  />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-medium text-white truncate">
                    Tap one tile on the sphere to stamp
                  </p>
                  <p className="text-[11px] text-slate-400">
                    {STAMP_COIN_COST} coins (+1p sponsor match) or {formatGbp(STAMP_PRICE_PENCE)} demo ({STAMP_CHARITY_PERCENT}% to charity)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onStampPrepared(null)}
                className="min-h-[40px] px-3 rounded-xl bg-white/10 text-xs text-slate-200 shrink-0"
              >
                Clear
              </button>
            </div>
          ) : (
            <div className="space-y-1.5">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-full min-h-[46px] rounded-xl bg-white/10 hover:bg-white/15 text-xs font-medium text-white flex items-center justify-center gap-2"
              >
                <ImagePlus className="w-4 h-4" />
                Choose PNG or JPEG (max 200 KB, 512 px)
              </button>
              <p className="text-[11px] text-slate-400 text-center">
                Covers 1 tile at full detail. {STAMP_COIN_COST} coins or {formatGbp(STAMP_PRICE_PENCE)} demo ({STAMP_CHARITY_PERCENT}%, {formatGbp(STAMP_CHARITY_PENCE)} to charity).
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
