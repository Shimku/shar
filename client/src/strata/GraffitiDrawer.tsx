import React, { useRef } from "react";
import { Coins, Eraser, ImagePlus, Paintbrush, RotateCw } from "lucide-react";
import {
  DRAW_SWATCHES,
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
  selectedColor: number;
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

  const inkPct = Math.max(0, Math.min(100, (inkTank / INK_TANK_MAX) * 100));
  const isInkEmpty = inkTank <= 0.5;
  const canRefill = coins >= PAINT_REFILL_COIN_COST && !refillBusy;

  return (
    <div className="w-full max-w-md mx-auto shar-panel rounded-2xl px-3 py-2.5 pointer-events-auto min-h-[7.75rem]">
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onToolChange("brush")}
            className={`min-h-[32px] px-3 rounded-full text-xs flex items-center gap-1.5 ${
              tool === "brush" ? "shar-pill-on" : "shar-pill"
            }`}
          >
            <Paintbrush className="w-3.5 h-3.5" />
            Draw
          </button>
          <button
            type="button"
            onClick={() => onToolChange("stamp")}
            className={`min-h-[32px] px-3 rounded-full text-xs flex items-center gap-1.5 ${
              tool === "stamp" ? "shar-pill-on" : "shar-pill"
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
                className={`min-h-[32px] px-2.5 rounded-full text-[11px] ${
                  brushSize === 1 ? "shar-pill-on" : "shar-pill"
                }`}
              >
                Thin
              </button>
              <button
                type="button"
                onClick={() => onBrushSizeChange(2)}
                aria-label="Thick brush"
                className={`min-h-[32px] px-2.5 rounded-full text-[11px] ${
                  brushSize === 2 ? "shar-pill-on" : "shar-pill"
                }`}
              >
                Thick
              </button>
            </>
          )}

          <button
            type="button"
            onClick={onToggleRotateLock}
            aria-label="Rotate"
            className={`min-h-[32px] px-2.5 rounded-full text-[11px] flex items-center gap-1 ${
              rotateLock ? "shar-pill-on" : "shar-pill"
            }`}
          >
            <RotateCw className="w-3.5 h-3.5" />
            Rotate
          </button>
        </div>
      </div>

      {tool === "brush" ? (
        <div className="space-y-2">
          <div className="flex items-center gap-2.5">
            <div className="shar-ink flex-1">
              <div
                className={`shar-ink-fill ${isInkEmpty ? "shar-ink-fill-empty" : ""}`}
                style={{ width: `${inkPct}%` }}
              />
            </div>
            {isInkEmpty && (
              <button
                type="button"
                disabled={!canRefill}
                onClick={onRefillInk}
                className="min-h-[32px] px-3 shar-pill-on text-xs shrink-0 disabled:opacity-45 flex items-center gap-1"
              >
                Refill
                <Coins className="w-3.5 h-3.5" />
                <span className="font-doto">{PAINT_REFILL_COIN_COST}</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 w-full overflow-visible">
            <button
              type="button"
              onClick={() => onSelectColor(0)}
              aria-label="Eraser"
              title="Eraser"
              className={`w-6 h-6 rounded-full shrink-0 flex items-center justify-center border ${
                selectedColor === 0 ? "border-white bg-white text-black" : "border-white"
              }`}
            >
              <Eraser className="w-3 h-3" />
            </button>
            {DRAW_SWATCHES.map((swatch) => (
              <button
                key={swatch.index}
                type="button"
                onClick={() => onSelectColor(swatch.index)}
                aria-label={swatch.name}
                title={swatch.name}
                className={`w-6 h-6 rounded-full shrink-0 border ${
                  selectedColor === swatch.index ? "border-white outline outline-1 outline-white" : "border-white/40"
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
                  className="w-11 h-11 border border-white p-0.5 shrink-0 flex items-center justify-center"
                  style={HEX_CLIP_STYLE}
                >
                  <img
                    src={preparedStamp.previewDataUrl}
                    alt="Stamp preview"
                    className="w-full h-full object-cover"
                    style={HEX_CLIP_STYLE}
                  />
                </div>
                <p className="text-xs truncate">Tap a tile</p>
              </div>
              <button
                type="button"
                onClick={() => onStampPrepared(null)}
                className="min-h-[38px] px-3 shar-pill text-xs shrink-0"
              >
                Clear
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="w-full min-h-[42px] shar-pill text-xs flex items-center justify-center gap-2"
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
