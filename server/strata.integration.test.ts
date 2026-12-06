import { describe, expect, it } from "vitest";
import {
  COIN_SPONSOR_MATCH_PENCE,
  CORE_CELL_INDEX,
  INK_TANK_MAX,
  MINI_GAME_REWARD_COINS,
  PAINT_REFILL_COIN_COST,
  SHAR_LINK_REWARD_COINS,
  SHELL_LAYERS,
  SHOCKWAVE_BREAK_COUNT,
  SOUND_SLOT_KEYS,
  SPONSOR_MATCH_LABEL,
  STAMP_CHARITY_PENCE,
  STAMP_COIN_COST,
  TOTAL_SHELL_CELLS,
  getGoldbergLayerCells,
  getNearestCellsInLayer,
} from "../shared/strata";

const BASE = "http://127.0.0.1:3000";
const HOST_PIN = process.env.HOST_PIN || "2026";
const TINY_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
// Minimal valid 44-byte silent WAV header + 4 zero bytes
const TINY_WAV_B64 =
  "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhBAAAAAAAAA==";

async function api(path: string, opts: RequestInit = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...opts,
    headers: {
      "Content-Type": "application/json",
      ...(opts.headers || {}),
    },
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return {
    status: res.status,
    ok: res.ok,
    json,
    headers: res.headers,
    bytes: Buffer.byteLength(text, "utf8"),
  };
}

describe("Shar Polish Pass 3 end-to-end verification", () => {
  let hostToken = "";
  let roundId = 0;

  it("1. Health check, Shar routes, classic Goldberg geometry (1,790 tiles), sound slots, and Host PIN auth", async () => {
    const health = await api("/api/health");
    expect(health.ok).toBe(true);

    const routes = await api("/manus-routes.json");
    expect(routes.ok).toBe(true);
    expect(routes.json.routes.length).toBeGreaterThanOrEqual(7);
    for (const r of routes.json.routes) {
      expect(String(r.title)).toContain("Shar");
      expect(String(r.title)).not.toContain("Strata");
      expect(String(r.title)).not.toContain("—");
    }

    // Verify classic Goldberg topology (12 pentagons + hexes) across all 5 shell layers
    expect(TOTAL_SHELL_CELLS).toBe(1790);
    expect(CORE_CELL_INDEX).toBe(1790);
    let totalCells = 0;
    for (const layer of SHELL_LAYERS) {
      const layerCells = getGoldbergLayerCells(layer.index);
      expect(layerCells.length).toBe(layer.cellCount);
      totalCells += layerCells.length;
      const pentagons = layerCells.filter((c) => c.vertices.length === 5);
      const hexagons = layerCells.filter((c) => c.vertices.length === 6);
      expect(pentagons.length).toBe(12);
      expect(hexagons.length).toBe(layer.cellCount - 12);

      // Measure polygon area uniformity on unit sphere
      const areaOf = (verts: [number, number, number][], center: [number, number, number]) => {
        let sum = 0;
        for (let i = 0; i < verts.length; i++) {
          const a = verts[i];
          const b = verts[(i + 1) % verts.length];
          const ux = a[0] - center[0];
          const uy = a[1] - center[1];
          const uz = a[2] - center[2];
          const vx = b[0] - center[0];
          const vy = b[1] - center[1];
          const vz = b[2] - center[2];
          const cx = uy * vz - uz * vy;
          const cy = uz * vx - ux * vz;
          const cz = ux * vy - uy * vx;
          sum += 0.5 * Math.hypot(cx, cy, cz);
        }
        return sum;
      };
      const pAvg =
        pentagons.reduce((s, c) => s + areaOf(c.vertices, [c.nx, c.ny, c.nz]), 0) / pentagons.length;
      const hAvg =
        hexagons.reduce((s, c) => s + areaOf(c.vertices, [c.nx, c.ny, c.nz]), 0) / hexagons.length;
      const ratio = pAvg / hAvg;
      // Classic Goldberg pentagons are smaller than hexes; only guard against degenerates.
      expect(ratio).toBeGreaterThan(0.45);
      expect(ratio).toBeLessThan(1.3);
    }
    expect(totalCells).toBe(TOTAL_SHELL_CELLS);

    expect(SOUND_SLOT_KEYS).toContain("glass_tap");
    expect(SOUND_SLOT_KEYS).toContain("paint_dab");
    expect(SOUND_SLOT_KEYS).toContain("blast_hit");
    expect(SOUND_SLOT_KEYS).toContain("sweep_activate");
    expect(SOUND_SLOT_KEYS).toContain("secret_reveal");
    expect(SOUND_SLOT_KEYS).toContain("gem_collected");
    expect(SOUND_SLOT_KEYS).toContain("prize_draw");
    expect(SOUND_SLOT_KEYS).toContain("stamp_placed");

    const badAuth = await api("/api/strata/host/auth", {
      method: "POST",
      body: JSON.stringify({ pin: "0000" }),
    });
    expect(badAuth.status).toBe(401);

    const goodAuth = await api("/api/strata/host/auth", {
      method: "POST",
      body: JSON.stringify({ pin: HOST_PIN }),
    });
    expect(goodAuth.ok).toBe(true);
    hostToken = goodAuth.json.token;

    const newRound = await api("/api/strata/host/new-round", {
      method: "POST",
      headers: { "X-Strata-Host-Token": hostToken },
      body: JSON.stringify({ expectedPlayers: 30, targetMinutes: 4, useDemoDefault1x: true }),
    });
    expect(newRound.ok).toBe(true);
    roundId = newRound.json.roundId;
  });

  it("2. Concurrent taps converge, idempotent retry deduplicates, targeted Chisel & Shockwave (7 tiles) work, compact delta < 3 KB", async () => {
    const devA = `test_a_${Date.now()}`;
    const devB = `test_b_${Date.now()}`;

    const initA = await api(`/api/strata/state?deviceId=${devA}&nickname=Quiet%20Otter`);
    const initB = await api(`/api/strata/state?deviceId=${devB}&nickname=Silver%20Finch`);
    expect(initA.json.round.id).toBe(roundId);
    expect(initA.json.player.paintTank).toBe(INK_TANK_MAX);
    expect(Array.isArray(initA.json.sync.drawStrokes)).toBe(true);

    const v0 = initA.json.round.version;
    const now = Date.now();
    const batchIdA = `bA_${now}`;
    const batchIdB = `bB_${now}`;

    const [resA, resB] = await Promise.all([
      api("/api/strata/batch", {
        method: "POST",
        body: JSON.stringify({
          roundId,
          deviceId: devA,
          batchId: batchIdA,
          sinceVersion: v0,
          taps: [
            { cellIndex: 0, ts: now - 400 },
            { cellIndex: 1, ts: now - 300 },
            { cellIndex: 2, ts: now - 200 },
            { cellIndex: 3, ts: now - 100 },
            { cellIndex: 4, ts: now },
          ],
        }),
      }),
      api("/api/strata/batch", {
        method: "POST",
        body: JSON.stringify({
          roundId,
          deviceId: devB,
          batchId: batchIdB,
          sinceVersion: v0,
          taps: [
            { cellIndex: 5, ts: now - 200 },
            { cellIndex: 6, ts: now - 100 },
            { cellIndex: 7, ts: now },
          ],
        }),
      }),
    ]);

    expect(resA.ok).toBe(true);
    expect(resB.ok).toBe(true);
    expect(resA.json.player.taps).toBe(5);
    expect(resA.json.player.coins).toBe(1);
    expect(resB.json.player.taps).toBe(3);

    // Retry exact same batchIdA
    const retryA = await api("/api/strata/batch", {
      method: "POST",
      body: JSON.stringify({
        roundId,
        deviceId: devA,
        batchId: batchIdA,
        sinceVersion: v0,
        taps: [{ cellIndex: 0, ts: now }],
      }),
    });
    expect(retryA.json.duplicate).toBe(true);
    expect(retryA.json.player.taps).toBe(5);

    const pollA = await api(`/api/strata/state?deviceId=${devA}&roundId=${roundId}&sinceVersion=${v0}`);
    const pollB = await api(`/api/strata/state?deviceId=${devB}&roundId=${roundId}&sinceVersion=${v0}`);
    expect(pollA.json.sync.mode).toBe("delta");
    expect(pollA.bytes).toBeLessThan(3072);
    expect(pollA.json.round.version).toBe(pollB.json.round.version);

    // Targeted Chisel + Shockwave arming test
    const buyChisel = await api("/api/strata/workshop/buy", {
      method: "POST",
      body: JSON.stringify({ deviceId: devA, powerupId: "chisel", method: "demo_paid" }),
    });
    expect(buyChisel.ok).toBe(true);
    expect(buyChisel.json.chiselCharges).toBe(5);

    const buyShock = await api("/api/strata/workshop/buy", {
      method: "POST",
      body: JSON.stringify({ deviceId: devA, powerupId: "shockwave", method: "demo_paid" }),
    });
    expect(buyShock.ok).toBe(true);
    expect(buyShock.json.shockwaveCharges).toBe(1);

    // Disarmed tap preserves charges
    const normalTap = await api("/api/strata/batch", {
      method: "POST",
      body: JSON.stringify({
        roundId,
        deviceId: devA,
        batchId: `nochisel_${now}`,
        taps: [{ cellIndex: 8, ts: now + 50, useChisel: false, useShockwave: false }],
      }),
    });
    expect(normalTap.json.player.chiselCharges).toBe(5);
    expect(normalTap.json.player.shockwaveCharges).toBe(1);

    // Armed Shockwave breaks chosen tile + 6 surrounding ring tiles (7 total)
    const targetRing = getNearestCellsInLayer(120, SHOCKWAVE_BREAK_COUNT);
    const vPreShock = normalTap.json.round.version;
    const shockTap = await api("/api/strata/batch", {
      method: "POST",
      body: JSON.stringify({
        roundId,
        deviceId: devA,
        batchId: `shock_${now}`,
        sinceVersion: vPreShock,
        taps: [{ cellIndex: 120, ts: now + 120, useShockwave: true }],
      }),
    });
    expect(shockTap.ok).toBe(true);
    expect(shockTap.json.player.shockwaveCharges).toBe(0);
    const brokenMap = new Map(shockTap.json.sync.hpChanges);
    for (const c of targetRing) {
      expect(brokenMap.get(c)).toBe(0);
    }
  });

  it("3. Anti-bot rate limit caps at 8 taps per second", async () => {
    const dev = `test_rate_${Date.now()}`;
    const now = Date.now();
    const taps = Array.from({ length: 14 }, (_, i) => ({
      cellIndex: 20 + i,
      ts: now,
    }));
    const res = await api("/api/strata/batch", {
      method: "POST",
      body: JSON.stringify({
        roundId,
        deviceId: dev,
        batchId: `rate_${now}`,
        taps,
      }),
    });
    expect(res.ok).toBe(true);
    expect(res.json.player.taps).toBe(8);
  });

  it("4. Quick random mini-games (+30 coins, non-repeating) and Shar Link (+50 coins each, blocks self-open)", async () => {
    const sender = `test_sender_${Date.now()}`;
    const friend = `test_friend_${Date.now()}`;

    await api(`/api/strata/state?deviceId=${sender}&nickname=Warm%20Heron`);

    // Start quick random mini-game
    const g1 = await api("/api/strata/workshop/game/start", {
      method: "POST",
      body: JSON.stringify({ deviceId: sender }),
    });
    expect(g1.ok).toBe(true);
    expect(["colour_clash", "quick_maths", "pattern", "reaction"]).toContain(g1.json.gameType);

    // Solve game 1 cleanly according to its gameType
    let submission: Record<string, unknown> = {
      deviceId: sender,
      attemptToken: g1.json.attemptToken,
    };
    if (g1.json.gameType === "colour_clash") {
      const opts = g1.json.challenge.options as { name: string; hex: string }[];
      const picks = (g1.json.challenge.items as { word: string; inkHex: string }[]).map((it) =>
        opts.findIndex((o) => o.hex === it.inkHex)
      );
      submission = { ...submission, picks };
    } else if (g1.json.gameType === "quick_maths") {
      const picks = (g1.json.challenge.questions as { prompt: string }[]).map((q) => {
        const m = q.prompt.match(/(\d+)\s*([+\-×x])\s*(\d+)/);
        if (!m) return 0;
        const a = Number(m[1]);
        const b = Number(m[3]);
        if (m[2] === "+") return a + b;
        if (m[2] === "-") return a - b;
        return a * b;
      });
      submission = { ...submission, picks };
    } else if (g1.json.gameType === "pattern") {
      submission = { ...submission, picks: g1.json.challenge.sequence };
    } else if (g1.json.gameType === "reaction") {
      const totalWait = (g1.json.challenge.delaysMs as number[]).reduce((a, b) => a + b, 0);
      await new Promise((r) => setTimeout(r, totalWait + 50));
      submission = { ...submission, reactionTimesMs: [260, 280, 250] };
    }

    const sub1 = await api("/api/strata/workshop/game/submit", {
      method: "POST",
      body: JSON.stringify(submission),
    });
    expect(sub1.ok).toBe(true);
    expect(sub1.json.won).toBe(true);
    expect(sub1.json.coinsAwarded).toBe(MINI_GAME_REWARD_COINS);
    expect(sub1.json.newCoins).toBe(30);

    // Shar Link (+50 each!)
    const created = await api("/api/strata/workshop/kind/create", {
      method: "POST",
      body: JSON.stringify({ deviceId: sender }),
    });
    expect(created.ok).toBe(true);
    expect(created.json.shareMessage).toContain("Shar");
    const token = created.json.token;

    // Self-open rejected
    const selfClaim = await api(`/api/strata/kind/${token}/claim`, {
      method: "POST",
      body: JSON.stringify({ deviceId: sender }),
    });
    expect(selfClaim.ok).toBe(false);

    // Friend claims -> BOTH get +50 coins
    const friendClaim = await api(`/api/strata/kind/${token}/claim`, {
      method: "POST",
      body: JSON.stringify({ deviceId: friend }),
    });
    expect(friendClaim.ok).toBe(true);
    expect(friendClaim.json.friendCoins).toBe(SHAR_LINK_REWARD_COINS);
    expect(friendClaim.json.senderCredited).toBe(true);

    const senderState = await api(`/api/strata/state?deviceId=${sender}`);
    expect(senderState.json.player.coins).toBe(30 + SHAR_LINK_REWARD_COINS);

    const charityBefore = senderState.json.charityTotalPence;

    // Buy Chisel with 40 coins -> adds 1p sponsor match
    const buyChisel = await api("/api/strata/workshop/buy", {
      method: "POST",
      body: JSON.stringify({ deviceId: sender, powerupId: "chisel", method: "coins" }),
    });
    expect(buyChisel.ok).toBe(true);
    expect(buyChisel.json.coins).toBe(40);
    expect(buyChisel.json.charityTotalPence).toBe(charityBefore + COIN_SPONSOR_MATCH_PENCE);

    // Buy Surge with demo checkout (30% of £2.99 = 90p)
    const buySurge = await api("/api/strata/workshop/buy", {
      method: "POST",
      body: JSON.stringify({ deviceId: sender, powerupId: "surge", method: "demo_paid" }),
    });
    expect(buySurge.ok).toBe(true);
    expect(buySurge.json.charityTotalPence).toBe(charityBefore + COIN_SPONSOR_MATCH_PENCE + 90);
    expect(buySurge.json.surgeRemainingMs).toBeGreaterThan(15000);
  }, 15000);

  it("5. Freehand draw strokes across layers, own-stroke eraser, 15-coin ink refill, instant single-tile stamp (no approval queue), and auto-clear on tile break", async () => {
    const painterA = `test_draw_a_${Date.now()}`;
    const painterB = `test_draw_b_${Date.now()}`;
    const viewer = `test_viewer_${Date.now()}`;

    const before = await api(`/api/strata/state?deviceId=${viewer}`);
    const vBefore = before.json.round.version;

    // Painter A draws on an outer Glass tile (cell 150) AND an inner Ice tile (cell 260)
    const drawA = await api("/api/strata/batch", {
      method: "POST",
      body: JSON.stringify({
        roundId,
        deviceId: painterA,
        batchId: `drawA_${Date.now()}`,
        sinceVersion: vBefore,
        drawStrokes: [
          { cellIndex: 150, colorIndex: 6, brushSize: 1, points: [20, 20, 64, 64, 108, 108] },
          { cellIndex: 260, colorIndex: 9, brushSize: 2, points: [30, 30, 90, 90] },
        ],
      }),
    });
    expect(drawA.ok).toBe(true);
    expect(drawA.json.player.paintTank).toBeLessThan(INK_TANK_MAX);

    // Drawing NEVER breaks tiles; /screen receives both strokes in delta
    const screenDelta = await api(`/api/strata/state?screen=1&roundId=${roundId}&sinceVersion=${vBefore}`);
    expect(screenDelta.json.sync.hpChanges.length).toBe(0);
    expect(screenDelta.json.sync.drawStrokeChanges.length).toBe(2);

    // Painter B tries to erase Painter A's stroke on cell 150 -> MUST NOT erase A's stroke!
    const vPreEraseB = screenDelta.json.round.version;
    const eraseByB = await api("/api/strata/batch", {
      method: "POST",
      body: JSON.stringify({
        roundId,
        deviceId: painterB,
        batchId: `eraseB_${Date.now()}`,
        sinceVersion: vPreEraseB,
        eraseOps: [{ cellIndex: 150, x: 64, y: 64, radius: 20 }],
      }),
    });
    expect(eraseByB.ok).toBe(true);
    expect(eraseByB.json.sync.drawStrokeChanges.length).toBe(0);

    // Painter A erases their OWN stroke on cell 150 -> erased!
    const eraseByA = await api("/api/strata/batch", {
      method: "POST",
      body: JSON.stringify({
        roundId,
        deviceId: painterA,
        batchId: `eraseA_${Date.now()}`,
        sinceVersion: vPreEraseB,
        eraseOps: [{ cellIndex: 150, x: 64, y: 64, radius: 20 }],
      }),
    });
    expect(eraseByA.ok).toBe(true);
    expect(eraseByA.json.sync.drawStrokeChanges.some((s: any) => s.cellIndex === 150 && s.erased)).toBe(
      true
    );

    // Give painterA 50 coins via Shar link so they can refill ink (15) & place instant stamp (20)
    const link = await api("/api/strata/workshop/kind/create", {
      method: "POST",
      body: JSON.stringify({ deviceId: painterA }),
    });
    await api(`/api/strata/kind/${link.json.token}/claim`, {
      method: "POST",
      body: JSON.stringify({ deviceId: painterB }),
    });

    const refillRes = await api("/api/strata/paint/refill", {
      method: "POST",
      body: JSON.stringify({ deviceId: painterA }),
    });
    expect(refillRes.ok).toBe(true);
    expect(refillRes.json.paintTank).toBe(INK_TANK_MAX);
    expect(refillRes.json.coins).toBe(50 - PAINT_REFILL_COIN_COST);

    // Instant single-tile stamp with 20 coins (NO approval queue!)
    const charityPreStamp = refillRes.json.charityTotalPence;
    const coinStamp = await api("/api/strata/stamp", {
      method: "POST",
      body: JSON.stringify({
        deviceId: painterA,
        centerCellIndex: 151,
        previewDataUrl: TINY_PNG,
        method: "coins",
      }),
    });
    expect(coinStamp.ok).toBe(true);
    expect(coinStamp.json.coins).toBe(50 - PAINT_REFILL_COIN_COST - STAMP_COIN_COST);
    expect(coinStamp.json.charityTotalPence).toBe(charityPreStamp + COIN_SPONSOR_MATCH_PENCE);
    expect(coinStamp.json.stamp).toBeTruthy();
    const stampId = coinStamp.json.stampId;

    // Immediately live in activeStamps for everyone & binary image serves 200 OK
    const viewerState = await api(`/api/strata/state?deviceId=${viewer}`);
    const liveStamp = viewerState.json.activeStamps.find((s: any) => s.id === stampId);
    expect(liveStamp).toBeTruthy();
    const imgRes = await fetch(`${BASE}${liveStamp.imageUrl}`);
    expect(imgRes.status).toBe(200);
    expect(imgRes.headers.get("content-type")).toContain("image/png");

    // Paid demo stamp on an exposed inner Ice tile (cell 261) adds +15p charity & is live immediately
    const demoStamp = await api("/api/strata/stamp", {
      method: "POST",
      body: JSON.stringify({
        deviceId: painterA,
        centerCellIndex: 261,
        previewDataUrl: TINY_PNG,
        method: "demo_paid",
      }),
    });
    expect(demoStamp.ok).toBe(true);
    expect(demoStamp.json.charityTotalPence).toBe(
      charityPreStamp + COIN_SPONSOR_MATCH_PENCE + STAMP_CHARITY_PENCE
    );

    // Break cell 151 -> its stamp disappears automatically
    const breakTile = await api("/api/strata/batch", {
      method: "POST",
      body: JSON.stringify({
        roundId,
        deviceId: viewer,
        batchId: `break_stamp_${Date.now()}`,
        taps: [{ cellIndex: 151, ts: Date.now() }],
      }),
    });
    expect(breakTile.ok).toBe(true);
    expect(breakTile.json.activeStamps.some((s: any) => s.id === stampId)).toBe(false);

    // Host wipe clears all remaining drawings and stamps
    const wipe = await api("/api/strata/host/graffiti/wipe", {
      method: "POST",
      headers: { "X-Strata-Host-Token": hostToken },
      body: JSON.stringify({}),
    });
    expect(wipe.ok).toBe(true);
    const afterWipe = await api(`/api/strata/state?deviceId=${viewer}`);
    expect(afterWipe.json.activeStamps.length).toBe(0);
    expect(afterWipe.json.sync.drawStrokes.length).toBe(0);
  });

  it("6. Multi-variant sound API: upload variants, persist per-slot volume, stream audio, and delete test variants", async () => {
    const up1 = await api("/api/strata/host/sounds/glass_tap", {
      method: "POST",
      headers: { "X-Strata-Host-Token": hostToken },
      body: JSON.stringify({
        dataBase64: TINY_WAV_B64,
        fileName: "test_glass_1.wav",
        mimeType: "audio/wav",
      }),
    });
    expect(up1.ok).toBe(true);
    const up2 = await api("/api/strata/host/sounds/glass_tap", {
      method: "POST",
      headers: { "X-Strata-Host-Token": hostToken },
      body: JSON.stringify({
        dataBase64: TINY_WAV_B64,
        fileName: "test_glass_2.wav",
        mimeType: "audio/wav",
      }),
    });
    expect(up2.ok).toBe(true);

    const volRes = await api("/api/strata/host/sounds/glass_tap/volume", {
      method: "PUT",
      headers: { "X-Strata-Host-Token": hostToken },
      body: JSON.stringify({ volume: 0.75 }),
    });
    expect(volRes.ok).toBe(true);

    const listRes = await api("/api/strata/sounds");
    expect(listRes.ok).toBe(true);
    expect(listRes.json.slots.glass_tap.volume).toBeCloseTo(0.75, 2);
    expect(listRes.json.slots.glass_tap.variants.length).toBeGreaterThanOrEqual(2);

    const audioRes = await fetch(`${BASE}/api/strata/sounds/variant/${up1.json.variant.id}/audio`);
    expect(audioRes.status).toBe(200);
    expect(audioRes.headers.get("content-type")).toContain("audio/wav");

    // Clean up test variants & restore volume to 1.0
    await api(`/api/strata/host/sounds/variant/${up1.json.variant.id}`, {
      method: "DELETE",
      headers: { "X-Strata-Host-Token": hostToken },
    });
    await api(`/api/strata/host/sounds/variant/${up2.json.variant.id}`, {
      method: "DELETE",
      headers: { "X-Strata-Host-Token": hostToken },
    });
    await api("/api/strata/host/sounds/glass_tap/volume", {
      method: "PUT",
      headers: { "X-Strata-Host-Token": hostToken },
      body: JSON.stringify({ volume: 1.0 }),
    });
  });

  it("7. Reports, simulated crowd, Core reveal at 1790 fires once only with claim code & Shar CSV export", async () => {
    const badPlayer = `test_bad_${Date.now()}`;
    const reporter = `test_rep_${Date.now()}`;
    await api(`/api/strata/state?deviceId=${badPlayer}&nickname=Noisy%20Fox`);
    const rep = await api("/api/strata/report", {
      method: "POST",
      body: JSON.stringify({
        reporterDeviceId: reporter,
        reportedDeviceId: badPlayer,
        reason: "Testing moderation",
      }),
    });
    expect(rep.ok).toBe(true);

    const simOn = await api("/api/strata/host/sim", {
      method: "POST",
      headers: { "X-Strata-Host-Token": hostToken },
      body: JSON.stringify({ simEnabled: true, simPlayerCount: 10, simTapRate: 2 }),
    });
    expect(simOn.ok).toBe(true);

    const screenState = await api("/api/strata/state?screen=1");
    expect(screenState.json.screen.simOnline).toBe(true);

    const dash = await api("/api/strata/host/dashboard", {
      headers: { "X-Strata-Host-Token": hostToken },
    });
    expect(dash.json.reports.some((r: any) => r.reportedDeviceId === badPlayer)).toBe(true);
    expect(dash.json.players.some((p: any) => p.isSim)).toBe(true);

    await api("/api/strata/host/sim", {
      method: "POST",
      headers: { "X-Strata-Host-Token": hostToken },
      body: JSON.stringify({ simEnabled: false }),
    });
    for (let i = 0; i < 5; i++) {
      const f = await api("/api/strata/host/force-next-layer", {
        method: "POST",
        headers: { "X-Strata-Host-Token": hostToken },
      });
      expect(f.ok).toBe(true);
    }

    const racer1 = `test_racer1_${Date.now()}`;
    const racer2 = `test_racer2_${Date.now()}`;
    await api("/api/strata/workshop/buy", {
      method: "POST",
      body: JSON.stringify({ deviceId: racer1, powerupId: "surge", method: "demo_paid" }),
    });
    await api("/api/strata/workshop/buy", {
      method: "POST",
      body: JSON.stringify({ deviceId: racer1, powerupId: "chisel", method: "demo_paid" }),
    });
    await api("/api/strata/workshop/buy", {
      method: "POST",
      body: JSON.stringify({ deviceId: racer2, powerupId: "chisel", method: "demo_paid" }),
    });

    const now = Date.now();
    await Promise.all([
      api("/api/strata/batch", {
        method: "POST",
        body: JSON.stringify({
          roundId,
          deviceId: racer1,
          nickname: "Swift Wren",
          batchId: `core1_${now}`,
          taps: Array.from({ length: 7 }, (_, i) => ({
            cellIndex: CORE_CELL_INDEX,
            ts: now - 600 + i * 80,
            useChisel: true,
          })),
        }),
      }),
      api("/api/strata/batch", {
        method: "POST",
        body: JSON.stringify({
          roundId,
          deviceId: racer2,
          nickname: "Amber Seal",
          batchId: `core2_${now}`,
          taps: Array.from({ length: 7 }, (_, i) => ({
            cellIndex: CORE_CELL_INDEX,
            ts: now - 600 + i * 80,
            useChisel: true,
          })),
        }),
      }),
    ]);

    const [r1, r2] = await Promise.all([
      api(`/api/strata/state?deviceId=${racer1}`),
      api(`/api/strata/state?deviceId=${racer2}`),
    ]);

    expect(r1.json.round.status).toBe("completed");
    expect(r2.json.round.status).toBe("completed");
    const r1Won = r1.json.round.winner.isMe;
    const r2Won = r2.json.round.winner.isMe;
    expect(r1Won !== r2Won).toBe(true);
    const winnerId = r1Won ? racer1 : racer2;
    const claimCode = r1Won ? r1.json.round.winner.claimCode : r2.json.round.winner.claimCode;
    expect(claimCode).toMatch(/^[A-Z2-9]{6}$/);

    const choice = await api("/api/strata/winner/choice", {
      method: "POST",
      body: JSON.stringify({ deviceId: winnerId, choice: "split" }),
    });
    expect(choice.ok).toBe(true);

    const deliv = await api("/api/strata/host/prize-delivered", {
      method: "POST",
      headers: { "X-Strata-Host-Token": hostToken },
    });
    expect(deliv.ok).toBe(true);

    const csv = await api("/api/strata/host/export.csv", {
      headers: { "X-Strata-Host-Token": hostToken },
    });
    expect(csv.ok).toBe(true);
    expect(csv.headers.get("content-disposition")).toContain("shar-round-summary.csv");
    expect(String(csv.json)).toContain("round_id,status,total_taps");
    expect(String(csv.json)).toContain("split,yes");

    // Clean reset to a fresh 1x demo sphere
    const reset = await api("/api/strata/host/new-round", {
      method: "POST",
      headers: { "X-Strata-Host-Token": hostToken },
      body: JSON.stringify({
        expectedPlayers: 30,
        targetMinutes: 4,
        useDemoDefault1x: true,
        prizeText: "A mystery prize from the host",
        charityName: "A charity chosen by the crowd",
      }),
    });
    expect(reset.ok).toBe(true);
  });
});
