import React, { useRef } from "react";
import { Eraser, ImagePlus, Paintbrush, X } from "lucide-react";
import {
  GRAFFITI_PALETTE,
  STAMP_MAX_BYTES,
  STAMP_MAX_CELLS,
  STAMP_MAX_DIM,
  getStampPatchWithUV,
  quantiseRgbToPaletteIndex,
} from "@shared/strata";

export interface PreparedStamp {
  previewDataUrl: string;
  imageEl: HTMLImageElement;
  fileName: string;
}

export function quantiseStampOnCell(
  prepared: PreparedStamp,
  centerCellIndex: number
): [number, number][] {
  const canvas = document.createElement("canvas");
  const w = Math.max(1, Math.min(STAMP_MAX_DIM, prepared.imageEl.naturalWidth || 64));
  const h = Math.max(1, Math.min(STAMP_MAX_DIM, prepared.imageEl.naturalHeight || 64));
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return [];
  ctx.drawImage(prepared.imageEl, 0, 0, w, h);
  const imgData = ctx.getImageData(0, 0, w, h).data;

  const patch = getStampPatchWithUV(centerCellIndex, STAMP_MAX_CELLS);
  const out: [number, number][] = [];

  for (const pt of patch) {
    const px = Math.max(0, Math.min(w - 1, Math.round(pt.u * (w - 1))));
    const py = Math.max(0, Math.min(h - 1, Math.round(pt.v * (h - 1))));
    const offset = (py * w + px) * 4;
    const r = imgData[offset];
    const g = imgData[offset + 1];
    const b = imgData[offset + 2];
    const a = imgData[offset + 3];
    const paletteIndex = quantiseRgbToPaletteIndex(r, g, b, a);
    if (paletteIndex > 0) {
      out.push([pt.cellIndex, paletteIndex]);
    }
  }
  return out;
}

export interface GraffitiDrawerProps {
  tool: "brush" | "stamp";
  onToolChange: (tool: "brush" | "stamp") => void;
  selectedColor: number; // 0 = eraser, 1..16 = palette
  onSelectColor: (idx: number) => void;
  brushCooldownSec: number;
  preparedStamp: PreparedStamp | null;
  onStampPrepared: (stamp: PreparedStamp | null) => void;
  pendingStampStatus: "none" | "pending";
  showFirstHint: boolean;
  onDismissHint: () => void;
  onToast: (msg: string) => void;
}

export function GraffitiDrawer({
  tool,
  onToolChange,
  selectedColor,
  onSelectColor,
  brushCooldownSec,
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
        onStampPrepared({
          previewDataUrl: dataUrl,
          imageEl: img,
          fileName: file.name,
        });
        onToast("Tap the sphere to place your stamp.");
      };
      img.onerror = () => onToast("Could not read that image.");
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="w-full max-w-md mx-auto rounded-2xl strata-glass px-3.5 py-3 shadow-xl pointer-events-auto">
      {showFirstHint && (
        <div className="mb-2.5 flex items-center justify-between gap-2 rounded-xl bg-sky-500/15 border border-sky-400/25 px-3 py-2 text-xs text-sky-100">
          <span>Paint the layer. It lasts until someone breaks those tiles.</span>
          <button
            type="button"
            onClick={onDismissHint}
            aria-label="Dismiss hint"
            className="p-1 text-sky-200 hover:text-white"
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
            Brush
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
            Stamp
          </button>
        </div>

        {tool === "brush" && brushCooldownSec > 0 && (
          <span className="text-[11px] text-amber-300 tabular-nums">
            Ready in {brushCooldownSec}s
          </span>
        )}
        {tool === "stamp" && pendingStampStatus === "pending" && (
          <span className="text-[11px] text-amber-300">Waiting for host</span>
        )}
      </div>

      {tool === "brush" ? (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => onSelectColor(0)}
            aria-label="Clear paint"
            title="Clear paint"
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
      ) : (
        <div className="flex items-center justify-between gap-3">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg"
            onChange={handleFileChange}
            className="hidden"
          />

          {pendingStampStatus === "pending" ? (
            <div className="w-full rounded-xl bg-amber-500/10 border border-amber-400/25 px-3 py-2.5 text-xs text-amber-200">
              Waiting for host. Stamps appear for everyone once approved.
            </div>
          ) : preparedStamp ? (
            <div className="flex items-center justify-between gap-3 w-full">
              <div className="flex items-center gap-2.5 min-w-0">
                <img
                  src={preparedStamp.previewDataUrl}
                  alt="Stamp preview"
                  className="w-10 h-10 rounded-lg object-cover border border-white/20 shrink-0"
                />
                <div className="min-w-0">
                  <p className="text-xs font-medium text-white truncate">
                    Tap the sphere to stamp
                  </p>
                  <p className="text-[11px] text-slate-400 truncate">
                    Sent to host before appearing live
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
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="w-full min-h-[48px] rounded-xl bg-white/10 hover:bg-white/15 text-xs font-medium text-white flex items-center justify-center gap-2"
            >
              <ImagePlus className="w-4 h-4" />
              Choose PNG or JPEG (max 200 KB, 512 px)
            </button>
          )}
        </div>
      )}
    </div>
  );
}
