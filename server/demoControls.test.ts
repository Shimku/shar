import { describe, expect, it } from "vitest";
import {
  DEMO_SIZE_PRESETS,
  SHELL_LAYERS,
  TOTAL_SHELL_CELLS,
  countTilesLeft,
  createDemoSizedCellHp,
  parseDemoSize,
  parseSimSpeed,
  pickDemoLayerTiles,
  pickWeightedWinner,
  simSpeedFromTapRate,
  tapRateFromSpeed,
} from "../shared/strata";

describe("demo size and sync helpers", () => {
  it("parses demo size and speed", () => {
    expect(parseDemoSize("small")).toBe("small");
    expect(parseDemoSize("nope")).toBe("full");
    expect(parseSimSpeed(4)).toBe(4);
    expect(simSpeedFromTapRate(2)).toBe(2);
    expect(tapRateFromSpeed(4)).toBe(4);
  });

  it("small demo keeps about 40 tiles on 3 layers plus a smaller core", () => {
    const hp = createDemoSizedCellHp("small", [1, 2, 3, 4, 5]);
    expect(hp.length).toBe(TOTAL_SHELL_CELLS);
    let glass = 0;
    let metal = 0;
    for (let i = SHELL_LAYERS[0].startIndex; i < SHELL_LAYERS[0].startIndex + SHELL_LAYERS[0].cellCount; i++) {
      if (hp[i] > 0) glass++;
    }
    for (let i = SHELL_LAYERS[3].startIndex; i < SHELL_LAYERS[3].startIndex + SHELL_LAYERS[3].cellCount; i++) {
      if (hp[i] > 0) metal++;
    }
    expect(glass).toBe(DEMO_SIZE_PRESETS.small.tilesPerLayer);
    expect(metal).toBe(0);
    expect(countTilesLeft(hp, DEMO_SIZE_PRESETS.small.coreMaxHp, 0)).toBe(glass);
    expect(pickDemoLayerTiles(0, 42).length).toBe(42);
  });

  it("weights prize tickets by gems, then taps, and prefers humans", () => {
    const gemWinner = pickWeightedWinner([
      { gems: 3, taps: 1, isSim: false, id: "a" },
      { gems: 0, taps: 90, isSim: false, id: "b" },
    ]);
    expect(gemWinner?.id).toBe("a");

    const tapWinner = pickWeightedWinner([
      { gems: 0, taps: 2, isSim: false, id: "c" },
      { gems: 0, taps: 0, isSim: false, id: "d" },
    ]);
    expect(tapWinner?.id).toBe("c");

    const humanWinner = pickWeightedWinner([
      { gems: 5, taps: 1, isSim: true, id: "bot" },
      { gems: 1, taps: 1, isSim: false, id: "human" },
    ]);
    expect(humanWinner?.id).toBe("human");
  });
});
