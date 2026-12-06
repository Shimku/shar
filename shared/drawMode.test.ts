import { describe, expect, it } from "vitest";
import {
  CHECK_IN_PROMPTS,
  SHELL_LAYERS,
  getGoldbergCell,
  getGoldbergLayerCells,
  interpolatePointerSamples,
  pickCheckInPromptIndex,
  projectUnitPointToCellUv,
  shouldDrawInsteadOfRotate,
} from "./strata";

describe("draw pointer sampling", () => {
  it("emits the end point for a stationary move", () => {
    const samples = interpolatePointerSamples(10, 20, 10, 20);
    expect(samples).toEqual([{ x: 10, y: 20 }]);
  });

  it("fills a long drag with interpolated samples so strokes cross tiles", () => {
    const samples = interpolatePointerSamples(0, 0, 60, 0, 6, 20);
    expect(samples.length).toBe(10);
    expect(samples[0]).toEqual({ x: 6, y: 0 });
    expect(samples[samples.length - 1]).toEqual({ x: 60, y: 0 });
    for (let i = 1; i < samples.length; i++) {
      expect(samples[i].x - samples[i - 1].x).toBeCloseTo(6, 8);
    }
  });

  it("caps sample count so a fast flick stays cheap", () => {
    const samples = interpolatePointerSamples(0, 0, 400, 300, 6, 20);
    expect(samples.length).toBe(20);
    expect(samples[samples.length - 1]).toEqual({ x: 400, y: 300 });
  });

  it("draws instead of rotating in draw mode unless rotate is locked", () => {
    expect(
      shouldDrawInsteadOfRotate({
        interactionMode: "draw",
        rotateLock: false,
        isRightOrShiftRotate: false,
      })
    ).toBe(true);
    expect(
      shouldDrawInsteadOfRotate({
        interactionMode: "draw",
        rotateLock: true,
        isRightOrShiftRotate: false,
      })
    ).toBe(false);
    expect(
      shouldDrawInsteadOfRotate({
        interactionMode: "draw",
        rotateLock: false,
        isRightOrShiftRotate: true,
      })
    ).toBe(false);
    expect(
      shouldDrawInsteadOfRotate({
        interactionMode: "play",
        rotateLock: false,
        isRightOrShiftRotate: false,
      })
    ).toBe(false);
  });
});

describe("paint UVs on Goldberg tiles", () => {
  it("projects a cell centre to the middle of the 128px paint square", () => {
    const cell = getGoldbergCell(SHELL_LAYERS[0].startIndex);
    expect(cell).not.toBeNull();
    const [u, v] = projectUnitPointToCellUv(cell!, cell!.nx, cell!.ny, cell!.nz);
    expect(u).toBeCloseTo(0.5, 5);
    expect(v).toBeCloseTo(0.5, 5);
  });

  it("projects a point toward a neighbour to an off-centre UV still on the tile", () => {
    const cells = getGoldbergLayerCells(0);
    const cell = cells[0];
    const neighbour = cells.find((c) => c.index === cell.neighbours[0]);
    expect(neighbour).toBeTruthy();
    const t = 0.28;
    const px = cell.nx * (1 - t) + neighbour!.nx * t;
    const py = cell.ny * (1 - t) + neighbour!.ny * t;
    const pz = cell.nz * (1 - t) + neighbour!.nz * t;
    const len = Math.hypot(px, py, pz) || 1;
    const [u, v] = projectUnitPointToCellUv(cell, px / len, py / len, pz / len);
    expect(u).toBeGreaterThan(0);
    expect(u).toBeLessThan(1);
    expect(v).toBeGreaterThan(0);
    expect(v).toBeLessThan(1);
    expect(Math.hypot(u - 0.5, v - 0.5)).toBeGreaterThan(0.08);
  });
});

describe("check-in prompts", () => {
  it("uses the 20 UK English prompts as given", () => {
    expect([...CHECK_IN_PROMPTS]).toEqual([
      "Text someone you miss.",
      "Reply to that message you left on read.",
      "Stop ghosting your friends.",
      "Text your mum. She worries.",
      "Call your dad. Just say hi.",
      "Drink some water. Yes, now.",
      "Stop scrolling memes for one minute.",
      "Look out of a window.",
      "Stand up and stretch.",
      "Tell a friend their outfit is good.",
      "Send your group chat a nice message.",
      "Thank the person who made your coffee.",
      "Compliment a stranger in this room.",
      "Reply to the oldest unread message.",
      "Put your phone down for 30 seconds.",
      "Take three deep breaths.",
      "High five the person next to you.",
      "Tell someone you are proud of them.",
      "Send a voice note instead of a text.",
      "Ask someone how they are, and mean it.",
    ]);
  });

  it("never repeats the previous prompt", () => {
    for (let prev = 0; prev < CHECK_IN_PROMPTS.length; prev++) {
      for (let i = 0; i < 40; i++) {
        expect(pickCheckInPromptIndex(prev)).not.toBe(prev);
      }
    }
  });
});
