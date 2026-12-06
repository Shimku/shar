import { describe, expect, it } from "vitest";

const BASE = "http://127.0.0.1:3000";
const HOST_PIN = process.env.HOST_PIN || "2026";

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
  return { status: res.status, ok: res.ok, json, bytes: Buffer.byteLength(text, "utf8") };
}

describe("Strata end-to-end multiplayer & resilience verification", () => {
  let hostToken = "";
  let roundId = 0;

  it("1. Health check, route manifest, and Host PIN auth", async () => {
    const health = await api("/api/health");
    expect(health.ok).toBe(true);

    const routes = await api("/manus-routes.json");
    expect(routes.ok).toBe(true);
    expect(routes.json.routes.length).toBeGreaterThanOrEqual(7);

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

  it("2. Two clients tapping concurrently converge to identical state; idempotent retry never double-counts; compact delta < 3 KB", async () => {
    const devA = `test_a_${Date.now()}`;
    const devB = `test_b_${Date.now()}`;

    const initA = await api(`/api/strata/state?deviceId=${devA}&nickname=Quiet%20Otter`);
    const initB = await api(`/api/strata/state?deviceId=${devB}&nickname=Silver%20Finch`);
    expect(initA.json.round.id).toBe(roundId);
    expect(initB.json.round.version).toBe(initA.json.round.version);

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
    // 5 taps earned 1 coin for A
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
  });

  it("3. Anti-bot rate limit caps at 8 taps per second", async () => {
    const dev = `test_rate_${Date.now()}`;
    const now = Date.now();
    // Send 14 taps inside the same 100ms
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

  it("4. Kind Link credits +50 sender & +25 friend, blocks self-open, and coins buy Chisel while demo paid Crowd Surge updates charity", async () => {
    const sender = `test_sender_${Date.now()}`;
    const friend = `test_friend_${Date.now()}`;

    await api(`/api/strata/state?deviceId=${sender}&nickname=Warm%20Heron`);

    const created = await api("/api/strata/workshop/kind/create", {
      method: "POST",
      body: JSON.stringify({ deviceId: sender, promptIndex: 0 }),
    });
    expect(created.ok).toBe(true);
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

    // Buy Chisel with 40 coins (does NOT add to charity total)
    const buyChisel = await api("/api/strata/workshop/buy", {
      method: "POST",
      body: JSON.stringify({ deviceId: sender, powerupId: "chisel", method: "coins" }),
    });
    expect(buyChisel.ok).toBe(true);
    expect(buyChisel.json.coins).toBe(10);
    expect(buyChisel.json.chiselCharges).toBe(5);
    expect(buyChisel.json.charityTotalPence).toBe(charityBefore);

    // Buy Crowd Surge with demo payment (+150 pence to charity total)
    const buySurge = await api("/api/strata/workshop/buy", {
      method: "POST",
      body: JSON.stringify({ deviceId: sender, powerupId: "surge", method: "demo_paid" }),
    });
    expect(buySurge.ok).toBe(true);
    expect(buySurge.json.charityTotalPence).toBe(charityBefore + 150);
    expect(buySurge.json.surgeRemainingMs).toBeGreaterThan(15000);
  });

  it("5. Graffiti brush syncs to other clients & /screen; stamp stays hidden until host approval then appears; host wipe clears all", async () => {
    const painter = `test_painter_${Date.now()}`;
    const viewer = `test_viewer_${Date.now()}`;

    const before = await api(`/api/strata/state?deviceId=${viewer}`);
    const vBefore = before.json.round.version;

    // Draw brush stroke
    const brush = await api("/api/strata/batch", {
      method: "POST",
      body: JSON.stringify({
        roundId,
        deviceId: painter,
        batchId: `paint_${Date.now()}`,
        sinceVersion: vBefore,
        paintStrokes: [{ cellIndex: 80, paletteIndex: 6, cells: [80, 81, 82, 83] }],
      }),
    });
    expect(brush.ok).toBe(true);

    // Viewer & /screen see painted cells in compact delta
    const screenDelta = await api(`/api/strata/state?screen=1&roundId=${roundId}&sinceVersion=${vBefore}`);
    expect(screenDelta.json.sync.paintChanges.length).toBeGreaterThanOrEqual(4);

    // Upload image stamp (1x1 valid PNG data URL)
    const tinyPng =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const vPreStamp = screenDelta.json.round.version;
    const stampRes = await api("/api/strata/stamp", {
      method: "POST",
      body: JSON.stringify({
        deviceId: painter,
        centerCellIndex: 100,
        quantisedCells: [
          [100, 1],
          [101, 2],
        ],
        previewDataUrl: tinyPng,
      }),
    });
    expect(stampRes.ok).toBe(true);
    const stampId = stampRes.json.stampId;

    // Stamp MUST stay hidden before approval
    const preApprove = await api(`/api/strata/state?deviceId=${viewer}&roundId=${roundId}&sinceVersion=${vPreStamp}`);
    expect(preApprove.json.round.version).toBe(vPreStamp);

    // Host approves stamp
    const approve = await api(`/api/strata/host/stamps/${stampId}/review`, {
      method: "POST",
      headers: { "X-Strata-Host-Token": hostToken },
      body: JSON.stringify({ approve: true }),
    });
    expect(approve.ok).toBe(true);

    // Now visible to everyone
    const postApprove = await api(`/api/strata/state?deviceId=${viewer}&roundId=${roundId}&sinceVersion=${vPreStamp}`);
    const paintMap = new Map(postApprove.json.sync.paintChanges);
    expect(paintMap.get(100)).toBe(1);
    expect(paintMap.get(101)).toBe(2);

    // Host wipe all graffiti
    const vPreWipe = postApprove.json.round.version;
    const wipe = await api("/api/strata/host/graffiti/wipe", {
      method: "POST",
      headers: { "X-Strata-Host-Token": hostToken },
      body: JSON.stringify({}),
    });
    expect(wipe.ok).toBe(true);
    expect(wipe.json.wipedCells).toBeGreaterThanOrEqual(6);

    const postWipe = await api(`/api/strata/state?deviceId=${viewer}&roundId=${roundId}&sinceVersion=${vPreWipe}`);
    const wipedMap = new Map(postWipe.json.sync.paintChanges);
    expect(wipedMap.get(80)).toBe(0);
    expect(wipedMap.get(100)).toBe(0);
  });

  it("6. Nickname report appears on /host; Simulated crowd works; Core reveal fires once only with claim code & prize choice", async () => {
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

    // Two players race to break the 60 HP Core concurrently (using Chisel / Surge)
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

    // Each Chisel tap during Surge deals 5 * 2 = 10 dmg; 5 Chisel + 2 normal = 54 dmg each
    const now = Date.now();
    await Promise.all([
      api("/api/strata/batch", {
        method: "POST",
        body: JSON.stringify({
          roundId,
          deviceId: racer1,
          nickname: "Swift Wren",
          batchId: `core1_${now}`,
          taps: Array.from({ length: 7 }, (_, i) => ({ cellIndex: 1200, ts: now - 600 + i * 80 })),
        }),
      }),
      api("/api/strata/batch", {
        method: "POST",
        body: JSON.stringify({
          roundId,
          deviceId: racer2,
          nickname: "Amber Seal",
          batchId: `core2_${now}`,
          taps: Array.from({ length: 7 }, (_, i) => ({ cellIndex: 1200, ts: now - 600 + i * 80 })),
        }),
      }),
    ]);

    const [r1, r2] = await Promise.all([
      api(`/api/strata/state?deviceId=${racer1}`),
      api(`/api/strata/state?deviceId=${racer2}`),
    ]);

    expect(r1.json.round.status).toBe("completed");
    expect(r2.json.round.status).toBe("completed");
    // Exactly ONE winner!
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

    // Host marks delivered & exports CSV
    const deliv = await api("/api/strata/host/prize-delivered", {
      method: "POST",
      headers: { "X-Strata-Host-Token": hostToken },
    });
    expect(deliv.ok).toBe(true);

    const csv = await api("/api/strata/host/export.csv", {
      headers: { "X-Strata-Host-Token": hostToken },
    });
    expect(csv.ok).toBe(true);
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
