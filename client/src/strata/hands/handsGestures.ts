export type HandGesture = "POINT" | "PINCH" | "FIST";

export interface HandLandmark {
  x: number;
  y: number;
  z?: number;
}

export const PINCH_ENTER = 0.38;
export const PINCH_EXIT = 0.55;
export const FIST_ENTER = 0.72;
export const FIST_EXIT = 0.92;
export const PINCH_DEBOUNCE_MS = 250;
export const HANDS_NICKNAME = "Hands";
export const HANDS_COLOR = "#D71921";
export const CURSOR_SMOOTH = 0.38;

const TIP_IDX = [4, 8, 12, 16, 20] as const;
const PALM_IDX = [0, 5, 9, 13, 17] as const;

function dist2d(a: HandLandmark, b: HandLandmark): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

export function handScale(lm: HandLandmark[]): number {
  if (lm.length < 10) return 0.2;
  return Math.max(0.04, dist2d(lm[0], lm[9]));
}

function palmCenter(lm: HandLandmark[]): HandLandmark {
  let x = 0;
  let y = 0;
  for (const i of PALM_IDX) {
    x += lm[i].x;
    y += lm[i].y;
  }
  const n = PALM_IDX.length;
  return { x: x / n, y: y / n };
}

export function pinchDistance(lm: HandLandmark[]): number {
  if (lm.length < 9) return 1;
  return dist2d(lm[4], lm[8]) / handScale(lm);
}

export function fistCloseness(lm: HandLandmark[]): number {
  if (lm.length < 21) return 2;
  const palm = palmCenter(lm);
  const scale = handScale(lm);
  let sum = 0;
  for (const i of TIP_IDX) {
    sum += dist2d(lm[i], palm);
  }
  return sum / (TIP_IDX.length * scale);
}

export function classifyGesture(
  lm: HandLandmark[],
  prev: HandGesture
): HandGesture {
  const fist = fistCloseness(lm);
  const pinch = pinchDistance(lm);

  const fistOn = prev === "FIST" ? fist < FIST_EXIT : fist < FIST_ENTER;
  if (fistOn) return "FIST";

  const pinchOn = prev === "PINCH" ? pinch < PINCH_EXIT : pinch < PINCH_ENTER;
  if (pinchOn) return "PINCH";

  return "POINT";
}

export function smoothCoord(prev: number, next: number, alpha = CURSOR_SMOOTH): number {
  if (!Number.isFinite(prev)) return next;
  return prev + (next - prev) * alpha;
}

export function mirroredClientPoint(
  landmark: HandLandmark,
  width: number,
  height: number
): { x: number; y: number } {
  return {
    x: (1 - landmark.x) * width,
    y: landmark.y * height,
  };
}
