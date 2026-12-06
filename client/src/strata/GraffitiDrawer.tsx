import React, { useRef } from "react";
import { Coins, Eraser, ImagePlus, Paintbrush, RotateCw } from "lucide-react";
import {
  GRAFFITI_PALETTE,
  INK_TANK_MAX,
  PAINT_REFILL_COIN_COST,
  STAMP_MAX_BYTES,
  STAMP_MAX_DIM,
  type DrawBrushSize,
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
  brushSize: DrawBrushSize;
  onBrushSizeChange: (size: DrawBrushSize) => void;
  rotateLock: boolean;
  onToggleRotateLock: () => void;
  inkTank: number;
  coins: number;
  refillBusy: boolean;
  onRefillInk: () => void;
  preparedStamp: PreparedStamp | null;
  onStampPrepared: (stamp: PreparedStamp | null) => void;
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
  brushSize,
  onBrushSizeChange,
  rotateLock,
  onToggleRotateLock,
  inkTank,
  coins,
  refillBusy,
  onRefillInk,
  preparedStamp,
  onStampPrepared,
  onToast,
}: GraffitiDrawerProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    if (!["image/png", "image/jpeg", "image/jpg"].includes(file.type.toLowerCase())) {
      onToast("PNG or JPEG only");
      return;
    }
    if (file.size > STAMP_MAX_BYTES) {
      onToast("Max 200 KB");
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || "");
      const img = new Image();
      img.onload = () => {
        if (img.naturalWidth > STAMP_MAX_DIM || img.naturalHeight > STAMP_MAX_DIM) {
          onToast("Max 512 px");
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
      };
      img.onerror = () => onToast("Invalid image");
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  };

  const inkPct = Math.max(0, Math.min(100, Math.round((inkTank / INK_TANK_MAX) * 100)));
  const isInkEmpty = inkTank <= 0.5;
  const canRefill = coins >= PAINT_REFILL_COIN_COST && !refillBusy;

  return (
    <div className="w-full max-w-md mx-auto rounded-2xl strata-glass px-3 py-2.5 shadow-xl pointer-events-auto">
      {/* Row 1: Draw / Stamp toggle + Brush tools / Ink bar */}
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onToolChange("brush")}
            className={`min-h-[36px] px-3 rounded-xl text-xs font-medium flex items-center gap-1.5 transition ${
              tool === "brush"
                ? "bg-white text-slate-950"
                : "bg-white/5 text-slate-300 hover:bg-white/10"
            }`}
          >
            <Paintbrush className="w-3.5 h-3.5" />
            Draw
          </button>
          <button
            type="button"
            onClick={() => onToolChange("stamp")}
            className={`min-h-[36px] px-3 rounded-xl text-xs font-medium flex items-center gap-1.5 transition ${
              tool === "stamp"
                ? "bg-white text-slate-950"
                : "bg-white/5 text-slate-300 hover:bg-white/10"
            }`}
          >
            <ImagePlus className="w-3.5 h-3.5" />
            Stamp
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {tool === "brush" && (
            <>
              <button
                type="button"
                onClick={() => onBrushSizeChange(1)}
                aria-label="Thin brush"
                className={`min-h-[34px] px-2.5 rounded-lg text-[11px] font-medium flex items-center gap-1 transition ${
                  brushSize === 1
                    ? "bg-white/20 text-white border border-white/35"
                    : "bg-white/5 text-slate-400 border border-transparent hover:bg-white/10"
                }`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-current" />
                Thin
              </button>
              <button
                type="button"
                onClick={() => onBrushSizeChange(2)}
                aria-label="Thick brush"
                className={`min-h-[34px] px-2.5 rounded-lg text-[11px] font-medium flex items-center gap-1 transition ${
                  brushSize === 2
                    ? "bg-white/20 text-white border border-white/35"
                    : "bg-white/5 text-slate-400 border border-transparent hover:bg-white/10"
                }`}
              >
                <span className="w-2.5 h-2.5 rounded-full bg-current" />
                Thick
              </button>
            </>
          )}

          <button
            type="button"
            onClick={onToggleRotateLock}
            aria-label="Rotate"
            className={`min-h-[34px] px-2.5 rounded-lg text-[11px] font-medium flex items-center gap-1 transition ${
              rotateLock
                ? "bg-amber-400 text-slate-950"
                : "bg-white/5 text-slate-300 hover:bg-white/10"
            }`}
          >
            <RotateCw className="w-3.5 h-3.5" />
            Rotate
          </button>
        </div>
      </div>

      {tool === "brush" ? (
        <div className="space-y-2">
          {/* Ink bar or Refill button */}
          <div className="flex items-center gap-2.5">
            <div className="flex-1 h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-150 ${
                  isInkEmpty ? "bg-amber-400" : "bg-sky-300"
                }`}
                style={{ width: `${inkPct}%` }}
              />
            </div>
            {isInkEmpty && (
              <button
                type="button"
                disabled={!canRefill}
                onClick={onRefillInk}
                className="min-h-[32px] px-3 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-semibold shrink-0 disabled:opacity-45 flex items-center gap-1 transition"
              >
                <span>Refill</span>
                <Coins className="w-3.5 h-3.5" />
                <span>{PAINT_REFILL_COIN_COST}</span>
              </button>
            )}
          </div>

          {/* Unclipped horizontal scrollable palette row */}
          <div className="-mx-1 px-2 py-1.5 flex items-center gap-2 overflow-x-auto">
            <button
              type="button"
              onClick={() => onSelectColor(0)}
              aria-label="Eraser"
              title="Eraser"
              className={`w-8 h-8 rounded-full shrink-0 flex items-center justify-center border-2 transition ${
                selectedColor === 0
                  ? "border-white bg-white/20 ring-2 ring-white/40"
                  : "border-white/20 bg-white/5 text-slate-300 hover:border-white/40"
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
                className={`w-8 h-8 rounded-full shrink-0 border-2 transition ${
                  selectedColor === swatch.index
                    ? "border-white ring-2 ring-white/50 shadow-md"
                    : "border-white/15 hover:border-white/50"
                }`}
                style={{ backgroundColor: swatch.hex }}
              />
            ))}
          </div>
        </div>
      ) : (
        <div>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg"
            onChange={handleFileChange}
            className="hidden"
          />

          {preparedStamp ? (
            <div className="flex items-center justify-between gap-3 w-full">
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className="w-11 h-11 bg-white/10 p-0.5 shrink-0 flex items-center justify-center"
                  style={HEX_CLIP_STYLE}
                >
                  <img
                    src={preparedStamp.previewDataUrl}
                    alt="Stamp preview"
                    className="w-full h-full object-cover"
                    style={HEX_CLIP_STYLE}
                  />
                </div>
                <p className="text-xs font-medium text-white truncate">Tap a tile</p>
              </div>
              <button
                type="button"
                onClick={() => onStampPrepared(null)}
                className="min-h-[38px] px-3 rounded-xl bg-white/10 hover:bg-white/15 text-xs text-slate-200 shrink-0"
              >
                Clear
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="w-full min-h-[42px] rounded-xl bg-white/10 hover:bg-white/15 text-xs font-medium text-white flex items-center justify-center gap-2 transition"
            >
              <ImagePlus className="w-4 h-4" />
              Choose image
            </button>
          )}
        </div>
      )}
    </div>
  );
}
