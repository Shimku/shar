import { describe, expect, it } from "vitest";
import {
  COIN_SPONSOR_MATCH_PENCE,
  CORE_CELL_INDEX,
  PAINT_REFILL_COIN_COST,
  PAINT_TANK_MAX,
  SHELL_LAYERS,
  SOUND_SLOT_KEYS,
  SPONSOR_MATCH_LABEL,
  STAMP_CHARITY_PENCE,
  STAMP_COIN_COST,
  TOTAL_SHELL_CELLS,
  getGoldbergLayerCells,
} from "../shared/strata";

const BASE = "http://127.0.0.1:3000";
const HOST_PIN = process.env.HOST_PIN || "2026";
const TINY_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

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

describe("Shar end-to-end multiplayer, Goldberg shell & polish verification", () => {
  let hostToken = "";
  let roundId = 0;

  it("1. Health check, Shar route manifest, Goldberg 1,250-tile geometry, 52 sound slots, and Host PIN auth", async () => {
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

    // Verify seamless Goldberg polyhedron topology across all 5 shell layers
    expect(TOTAL_SHELL_CELLS).toBe(1250);
    expect(CORE_CELL_INDEX).toBe(1250);
    let totalCells = 0;
    for (const layer of SHELL_LAYERS) {
      const layerCells = getGoldbergLayerCells(layer.index);
      expect(layerCells.length).toBe(layer.cellCount);
      totalCells += layerCells.length;
      const pentagons = layerCells.filter((c) => c.vertices.length === 5).length;
      const hexagons = layerCells.filter((c) => c.vertices.length === 6).length;
      expect(pentagons).toBe(12);
      expect(hexagons).toBe(layer.cellCount - 12);
    }
    expect(totalCells).toBe(TOTAL_SHELL_CELLS);

    // Verify all 6 new sound slots are registered
    expect(SOUND_SLOT_KEYS.length).toBe(52);
    for (const key of [
      "chisel_activate",
      "shockwave_hit",
      "paint_dab",
      "stamp_placed",
      "kind_link_opened",
      "layer_revealed",
    ]) {
      expect(SOUND_SLOT_KEYS).toContain(key);
    }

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
    expect(hostToken.length).toBeGreaterThan(10);

    // Start a clean 1x demo round for deterministic tests
    const newRound = await api("/api/strata/host/new-round", {
      method: "POST",
      headers: { "X-Strata-Host-Token": hostToken },
      body: JSON.stringify({ expectedPlayers: 30, targetMinutes: 4, useDemoDefault1x: true }),
    });
    expect(newRound.ok).toBe(true);
    roundId = newRound.json.roundId;
  });

  it("2. Two clients tapping concurrently converge; idempotent retry never double-counts; explicit power-up arming works; compact delta < 3 KB", async () => {
    const devA = `test_a_${Date.now()}`;
    const devB = `test_b_${Date.now()}`;

    const initA = await api(`/api/strata/state?deviceId=${devA}&nickname=Quiet%20Otter`);
    const initB = await api(`/api/strata/state?deviceId=${devB}&nickname=Silver%20Finch`);
    expect(initA.json.round.id).toBe(roundId);
    expect(initB.json.round.version).toBe(initA.json.round.version);
    expect(initA.json.player.paintTank).toBe(PAINT_TANK_MAX);
    expect(Array.isArray(initA.json.activeStamps)).toBe(true);

    const v0 = initA.json.round.version;
    const now = Date.now();
    const batchIdA = `bA_${now}`;
    const batchIdB = `bB_${now}`;

    // Tap simultaneously from A and B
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

    // Retry exact same batchIdA (simulating dropped Wi-Fi ack)
    const retryA = await api("/api/strata/batch", {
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
    });
    expect(retryA.json.duplicate).toBe(true);
    expect(retryA.json.player.taps).toBe(5);
    expect(retryA.json.player.coins).toBe(1);

    // Poll delta for both clients and check payload < 3 KB and convergence
    const pollA = await api(`/api/strata/state?deviceId=${devA}&roundId=${roundId}&sinceVersion=${v0}`);
    const pollB = await api(`/api/strata/state?deviceId=${devB}&roundId=${roundId}&sinceVersion=${v0}`);
    expect(pollA.json.sync.mode).toBe("delta");
    expect(pollA.bytes).toBeLessThan(3072);
    expect(pollA.json.round.version).toBe(pollB.json.round.version);
    const changedA = new Map(pollA.json.sync.hpChanges);
    for (let i = 0; i <= 7; i++) {
      expect(changedA.get(i)).toBe(0);
    }

    // Explicit power-up arming: useChisel: false preserves charges; useChisel: true spends 1 charge
    const buyChisel = await api("/api/strata/workshop/buy", {
      method: "POST",
      body: JSON.stringify({ deviceId: devA, powerupId: "chisel", method: "demo_paid" }),
    });
    expect(buyChisel.ok).toBe(true);
    expect(buyChisel.json.chiselCharges).toBe(5);

    const normalTap = await api("/api/strata/batch", {
      method: "POST",
      body: JSON.stringify({
        roundId,
        deviceId: devA,
        batchId: `nochisel_${now}`,
        taps: [{ cellIndex: 8, ts: now + 50, useChisel: false, useShockwave: false }],
      }),
    });
    expect(normalTap.ok).toBe(true);
    expect(normalTap.json.player.chiselCharges).toBe(5);

    const armedTap = await api("/api/strata/batch", {
      method: "POST",
      body: JSON.stringify({
        roundId,
        deviceId: devA,
        batchId: `usechisel_${now}`,
        taps: [{ cellIndex: 9, ts: now + 100, useChisel: true, useShockwave: false }],
      }),
    });
    expect(armedTap.ok).toBe(true);
    expect(armedTap.json.player.chiselCharges).toBe(4);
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

  it("4. Kind Link uses Shar copy, credits +50/+25, blocks self-open; coin purchases add 1p Sponsor match, demo; demo paid Surge adds 150p", async () => {
    const sender = `test_sender_${Date.now()}`;
    const friend = `test_friend_${Date.now()}`;

    await api(`/api/strata/state?deviceId=${sender}&nickname=Warm%20Heron`);

    const created = await api("/api/strata/workshop/kind/create", {
      method: "POST",
      body: JSON.stringify({ deviceId: sender, promptIndex: 0 }),
    });
    expect(created.ok).toBe(true);
    expect(created.json.shareMessage).toContain("Shar");
    expect(created.json.shareMessage).not.toContain("Strata");
    const token = created.json.token;

    // Self-open rejected
    const selfClaim = await api(`/api/strata/kind/${token}/claim`, {
      method: "POST",
      body: JSON.stringify({ deviceId: sender }),
    });
    expect(selfClaim.ok).toBe(false);

    // Different device claims
    const friendClaim = await api(`/api/strata/kind/${token}/claim`, {
      method: "POST",
      body: JSON.stringify({ deviceId: friend }),
    });
    expect(friendClaim.ok).toBe(true);
    expect(friendClaim.json.friendCoins).toBe(25);
    expect(friendClaim.json.senderCredited).toBe(true);

    // Sender polls and receives +50 coins and exact toast
    const senderState = await api(`/api/strata/state?deviceId=${sender}`);
    expect(senderState.json.player.coins).toBe(50);
    expect(senderState.json.player.toasts).toContain("Someone opened your link. +50 coins");

    const charityBefore = senderState.json.charityTotalPence;

    // Buy Chisel with 40 coins -> adds 1p ("Sponsor match, demo")
    const buyChisel = await api("/api/strata/workshop/buy", {
      method: "POST",
      body: JSON.stringify({ deviceId: sender, powerupId: "chisel", method: "coins" }),
    });
    expect(buyChisel.ok).toBe(true);
    expect(buyChisel.json.coins).toBe(10);
    expect(buyChisel.json.chiselCharges).toBe(5);
    expect(buyChisel.json.charityTotalPence).toBe(charityBefore + COIN_SPONSOR_MATCH_PENCE);

    const ledger = await api("/api/strata/about-ledger");
    expect(ledger.ok).toBe(true);
    expect(
      ledger.json.recentContributions.some(
        (c: any) => c.charitySource === SPONSOR_MATCH_LABEL && c.charityPence === 1
      )
    ).toBe(true);

    // Buy Crowd Surge with demo payment (+150 pence to charity total)
    const buySurge = await api("/api/strata/workshop/buy", {
      method: "POST",
      body: JSON.stringify({ deviceId: sender, powerupId: "surge", method: "demo_paid" }),
    });
    expect(buySurge.ok).toBe(true);
    expect(buySurge.json.charityTotalPence).toBe(charityBefore + COIN_SPONSOR_MATCH_PENCE + 150);
    expect(buySurge.json.surgeRemainingMs).toBeGreaterThan(15000);
  });

  it("5. Paint tank (20 tiles, free eraser, 15-coin refill + 1p match) and single-tile stamps (20 coins or 0.49 GBP, hidden until approved, coin refund on reject, disappears when broken)", async () => {
    const painter = `test_painter_${Date.now()}`;
    const viewer = `test_viewer_${Date.now()}`;

    const before = await api(`/api/strata/state?deviceId=${viewer}`);
    const vBefore = before.json.round.version;

    // Paint 20 single tiles (empties the 20-tile paint tank) + 1 extra that should be blocked
    const strokes = Array.from({ length: 21 }, (_, idx) => ({
      cellIndex: 50 + idx,
      paletteIndex: 6,
    }));
    const paintRes = await api("/api/strata/batch", {
      method: "POST",
      body: JSON.stringify({
        roundId,
        deviceId: painter,
        batchId: `paint_full_${Date.now()}`,
        sinceVersion: vBefore,
        paintStrokes: strokes,
      }),
    });
    expect(paintRes.ok).toBe(true);
    expect(paintRes.json.player.paintTank).toBe(0);
    expect(paintRes.json.player.toasts.some((t: string) => t.includes("15 coins"))).toBe(true);

    // Painting must NEVER break tiles, and /screen sees exactly 20 painted cells
    const screenDelta = await api(`/api/strata/state?screen=1&roundId=${roundId}&sinceVersion=${vBefore}`);
    expect(screenDelta.json.sync.hpChanges.length).toBe(0);
    expect(screenDelta.json.sync.paintChanges.length).toBe(20);

    // Eraser is always free even with empty paint tank
    const vPreErase = screenDelta.json.round.version;
    const eraseRes = await api("/api/strata/batch", {
      method: "POST",
      body: JSON.stringify({
        roundId,
        deviceId: painter,
        batchId: `erase_${Date.now()}`,
        sinceVersion: vPreErase,
        paintStrokes: [{ cellIndex: 50, paletteIndex: 0 }],
      }),
    });
    expect(eraseRes.ok).toBe(true);
    expect(new Map(eraseRes.json.sync.paintChanges).get(50)).toBe(0);

    // Earn coins via Kind Honour (+20 x2 = 40 coins) and refill paint tank for 15 coins (+1p sponsor match)
    const h1 = await api("/api/strata/workshop/kind/honour", {
      method: "POST",
      body: JSON.stringify({ deviceId: painter }),
    });
    expect(h1.ok).toBe(true);
    const h2 = await api("/api/strata/workshop/kind/honour", {
      method: "POST",
      body: JSON.stringify({ deviceId: painter }),
    });
    expect(h2.ok).toBe(true);
    expect(h2.json.newCoins).toBe(40);

    const charityPreRefill = eraseRes.json.charityTotalPence;
    const refillRes = await api("/api/strata/paint/refill", {
      method: "POST",
      body: JSON.stringify({ deviceId: painter }),
    });
    expect(refillRes.ok).toBe(true);
    expect(refillRes.json.paintTank).toBe(PAINT_TANK_MAX);
    expect(refillRes.json.coins).toBe(40 - PAINT_REFILL_COIN_COST); // 25 coins left
    expect(refillRes.json.charityTotalPence).toBe(charityPreRefill + COIN_SPONSOR_MATCH_PENCE);

    // Place a single-tile stamp with 20 coins (+1p sponsor match)
    // Also race a duplicate concurrent request to verify transactional lock prevents double-charge
    const [stampTry1, stampTry2] = await Promise.all([
      api("/api/strata/stamp", {
        method: "POST",
        body: JSON.stringify({
          deviceId: painter,
          centerCellIndex: 100,
          previewDataUrl: TINY_PNG,
          method: "coins",
        }),
      }),
      api("/api/strata/stamp", {
        method: "POST",
        body: JSON.stringify({
          deviceId: painter,
          centerCellIndex: 100,
          previewDataUrl: TINY_PNG,
          method: "coins",
        }),
      }),
    ]);
    expect(stampTry1.ok !== stampTry2.ok).toBe(true);
    const coinStamp = stampTry1.ok ? stampTry1 : stampTry2;
    expect(coinStamp.ok).toBe(true);
    expect(coinStamp.json.coins).toBe(25 - STAMP_COIN_COST); // 5 coins left
    expect(coinStamp.json.charityTotalPence).toBe(charityPreRefill + 2 * COIN_SPONSOR_MATCH_PENCE);
    const rejectedStampId = coinStamp.json.stampId;

    // Pending stamp MUST stay hidden from activeStamps & image endpoint returns 404
    const preReview = await api(`/api/strata/state?deviceId=${viewer}`);
    expect(preReview.json.activeStamps.some((s: any) => s.id === rejectedStampId)).toBe(false);
    const unapprovedImg = await fetch(`${BASE}/api/strata/stamps/${rejectedStampId}/image`);
    expect(unapprovedImg.status).toBe(404);

    // Host REJECTS coin stamp -> coins refunded!
    const rejectCoin = await api(`/api/strata/host/stamps/${rejectedStampId}/review`, {
      method: "POST",
      headers: { "X-Strata-Host-Token": hostToken },
      body: JSON.stringify({ approve: false }),
    });
    expect(rejectCoin.ok).toBe(true);
    expect(rejectCoin.json.refundedCoins).toBe(STAMP_COIN_COST);

    const painterAfterRefund = await api(`/api/strata/state?deviceId=${painter}`);
    expect(painterAfterRefund.json.player.coins).toBe(25);
    expect(
      painterAfterRefund.json.player.toasts.some((t: string) => t.includes("Not approved"))
    ).toBe(true);

    // Re-submit single-tile coin stamp on tile 101 and APPROVE it
    const coinStamp2 = await api("/api/strata/stamp", {
      method: "POST",
      body: JSON.stringify({
        deviceId: painter,
        centerCellIndex: 101,
        previewDataUrl: TINY_PNG,
        method: "coins",
      }),
    });
    expect(coinStamp2.ok).toBe(true);
    const approvedStampId = coinStamp2.json.stampId;

    const approveRes = await api(`/api/strata/host/stamps/${approvedStampId}/review`, {
      method: "POST",
      headers: { "X-Strata-Host-Token": hostToken },
      body: JSON.stringify({ approve: true }),
    });
    expect(approveRes.ok).toBe(true);

    // Approved stamp appears in activeStamps for viewer and serves binary PNG
    const postApprove = await api(`/api/strata/state?deviceId=${viewer}`);
    const liveStamp = postApprove.json.activeStamps.find((s: any) => s.id === approvedStampId);
    expect(liveStamp).toBeTruthy();
    expect(liveStamp.cellIndex).toBe(101);
    const approvedImg = await fetch(`${BASE}${liveStamp.imageUrl}`);
    expect(approvedImg.status).toBe(200);
    expect(approvedImg.headers.get("content-type")).toContain("image/png");

    // Break tile 101 -> stamp disappears automatically
    const breakTile = await api("/api/strata/batch", {
      method: "POST",
      body: JSON.stringify({
        roundId,
        deviceId: viewer,
        batchId: `break_stamp_${Date.now()}`,
        taps: [{ cellIndex: 101, ts: Date.now() }],
      }),
    });
    expect(breakTile.ok).toBe(true);
    expect(breakTile.json.activeStamps.some((s: any) => s.id === approvedStampId)).toBe(false);

    // Paid demo stamp (0.49 GBP -> +15p charity) -> host rejects -> "Not approved" toast, 0 coin refund
    const charityPreDemoStamp = breakTile.json.charityTotalPence;
    const demoStamp = await api("/api/strata/stamp", {
      method: "POST",
      body: JSON.stringify({
        deviceId: painter,
        centerCellIndex: 102,
        previewDataUrl: TINY_PNG,
        method: "demo_paid",
      }),
    });
    expect(demoStamp.ok).toBe(true);
    expect(demoStamp.json.charityTotalPence).toBe(charityPreDemoStamp + STAMP_CHARITY_PENCE);

    const rejectDemo = await api(`/api/strata/host/stamps/${demoStamp.json.stampId}/review`, {
      method: "POST",
      headers: { "X-Strata-Host-Token": hostToken },
      body: JSON.stringify({ approve: false }),
    });
    expect(rejectDemo.ok).toBe(true);
    expect(rejectDemo.json.refundedCoins).toBe(0);

    const painterAfterDemoReject = await api(`/api/strata/state?deviceId=${painter}`);
    expect(painterAfterDemoReject.json.player.toasts).toContain("Not approved");

    // Host wipe all graffiti
    const vPreWipe = painterAfterDemoReject.json.round.version;
    const wipe = await api("/api/strata/host/graffiti/wipe", {
      method: "POST",
      headers: { "X-Strata-Host-Token": hostToken },
      body: JSON.stringify({}),
    });
    expect(wipe.ok).toBe(true);
    expect(wipe.json.wipedCells).toBeGreaterThanOrEqual(10);

    const postWipe = await api(`/api/strata/state?deviceId=${viewer}&roundId=${roundId}&sinceVersion=${vPreWipe}`);
    const wipedMap = new Map(postWipe.json.sync.paintChanges);
    expect(wipedMap.get(51)).toBe(0);
  });

  it("6. Nickname report appears on /host; Simulated crowd works; Core reveal at index 1250 fires once only with claim code & Shar CSV export", async () => {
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

    // Enable simulated crowd
    const simOn = await api("/api/strata/host/sim", {
      method: "POST",
      headers: { "X-Strata-Host-Token": hostToken },
      body: JSON.stringify({ simEnabled: true, simPlayerCount: 10, simTapRate: 2 }),
    });
    expect(simOn.ok).toBe(true);

    // Trigger screen poll to advance sim crowd
    const screenState = await api("/api/strata/state?screen=1");
    expect(screenState.json.screen.simOnline).toBe(true);

    const dash = await api("/api/strata/host/dashboard", {
      headers: { "X-Strata-Host-Token": hostToken },
    });
    expect(dash.json.reports.some((r: any) => r.reportedDeviceId === badPlayer)).toBe(true);
    expect(dash.json.players.some((p: any) => p.isSim)).toBe(true);

    // Turn sim off and force through all 5 shell layers to expose Core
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

    // Two players race to break the 60 HP Core at CORE_CELL_INDEX (1250)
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

    // Winner picks prize choice
    const choice = await api("/api/strata/winner/choice", {
      method: "POST",
      body: JSON.stringify({ deviceId: winnerId, choice: "split" }),
    });
    expect(choice.ok).toBe(true);

    // Host marks delivered & exports Shar CSV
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

    // Clean reset back to a fresh 1x demo sphere for live users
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
