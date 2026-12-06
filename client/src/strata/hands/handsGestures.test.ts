import { describe, expect, it } from "vitest";
import {
  FIST_ENTER,
  PINCH_ENTER,
  classifyGesture,
  fistCloseness,
  pinchDistance,
  type HandLandmark,
} from "./handsGestures";

function lm(points: Array<[number, number]>): HandLandmark[] {
  return points.map(([x, y]) => ({ x, y, z: 0 }));
}

function openHand(): HandLandmark[] {
  return lm([
    [0.5, 0.7],
    [0.42, 0.62],
    [0.38, 0.52],
    [0.35, 0.42],
    [0.32, 0.32],
    [0.46, 0.58],
    [0.45, 0.44],
    [0.44, 0.32],
    [0.43, 0.2],
    [0.5, 0.56],
    [0.5, 0.4],
    [0.5, 0.28],
    [0.5, 0.16],
    [0.54, 0.58],
    [0.55, 0.44],
    [0.56, 0.32],
    [0.57, 0.2],
    [0.58, 0.6],
    [0.6, 0.48],
    [0.62, 0.38],
    [0.64, 0.28],
  ]);
}

function pinchedHand(): HandLandmark[] {
  const pts = openHand();
  pts[4] = { x: 0.44, y: 0.22 };
  pts[8] = { x: 0.45, y: 0.21 };
  return pts;
}

function fistHand(): HandLandmark[] {
  const pts = openHand();
  const palm = { x: 0.5, y: 0.6 };
  for (const i of [4, 8, 12, 16, 20]) {
    pts[i] = { x: palm.x + 0.01, y: palm.y + 0.01 };
  }
  return pts;
}

describe("hands gestures", () => {
  it("classifies an open hand as POINT", () => {
    expect(classifyGesture(openHand(), "POINT")).toBe("POINT");
  });

  it("classifies a pinch with hysteresis", () => {
    const p = pinchedHand();
    expect(pinchDistance(p)).toBeLessThan(PINCH_ENTER);
    expect(classifyGesture(p, "POINT")).toBe("PINCH");
    expect(classifyGesture(p, "PINCH")).toBe("PINCH");
  });

  it("prefers FIST over PINCH when all tips are near the palm", () => {
    const f = fistHand();
    expect(fistCloseness(f)).toBeLessThan(FIST_ENTER);
    expect(classifyGesture(f, "POINT")).toBe("FIST");
  });
});
