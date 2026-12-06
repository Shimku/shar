#!/usr/bin/env node
/**
 * Strata Real-API Load Test
 * Simulates concurrent clients sending batched taps + graffiti brush strokes over HTTP.
 * Usage: node scripts/load-test.mjs [baseUrl] [clients=60] [durationSec=15]
 */

const baseUrl = process.argv[2] || "http://127.0.0.1:3000";
const numClients = Number(process.argv[3] || 60);
const durationSec = Number(process.argv[4] || 15);

async function run() {
  console.log(
    `[LoadTest] Starting ${numClients} concurrent clients against ${baseUrl} for ${durationSec}s...`
  );

  // Fetch initial state to get round info
  const initRes = await fetch(`${baseUrl}/api/strata/state?deviceId=loadtest_probe`);
  const initData = await initRes.json();
  const roundId = initData.round.id;
  console.log(
    `[LoadTest] Target round #${roundId}, layer ${initData.round.currentLayer}, version ${initData.round.version}`
  );

  const latencies = [];
  const payloadBytes = [];
  let totalSentTaps = 0;
  let totalErrors = 0;
  let totalBatches = 0;
  let totalPaintBatches = 0;

  const endTime = Date.now() + durationSec * 1000;

  const clientTasks = Array.from({ length: numClients }, async (_, idx) => {
    const deviceId = `load_client_${Date.now()}_${idx}`;
    let sinceVersion = initData.round.version;
    let seq = 0;
    const isPainter = idx % 6 === 0;

    // Stagger initial start by up to 650ms
    await new Promise((r) => setTimeout(r, Math.floor(Math.random() * 650)));

    while (Date.now() < endTime) {
      seq++;
      const now = Date.now();
      const taps = [
        { cellIndex: (idx * 7 + seq) % 150, ts: now - 300 },
        { cellIndex: (idx * 7 + seq + 1) % 150, ts: now },
      ];
      totalSentTaps += taps.length;

      const paintStrokes =
        isPainter && seq % 10 === 1
          ? [{ cellIndex: (idx * 5) % 150, paletteIndex: (idx % 16) + 1 }]
          : [];
      if (paintStrokes.length > 0) totalPaintBatches++;

      const batchId = `lt_${idx}_${seq}`;
      const t0 = performance.now();
      try {
        const res = await fetch(`${baseUrl}/api/strata/batch`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            roundId,
            deviceId,
            nickname: `Load ${idx + 1}`,
            batchId,
            sinceVersion,
            taps,
            paintStrokes,
          }),
        });
        const text = await res.text();
        const elapsed = performance.now() - t0;
        latencies.push(elapsed);
        payloadBytes.push(Buffer.byteLength(text, "utf8"));
        if (!res.ok) {
          totalErrors++;
        } else {
          totalBatches++;
          const parsed = JSON.parse(text);
          if (parsed?.round?.version) sinceVersion = parsed.round.version;
        }
      } catch {
        totalErrors++;
      }

      // ~700ms interval with small jitter
      await new Promise((r) => setTimeout(r, 650 + Math.floor(Math.random() * 120)));
    }
  });

  await Promise.all(clientTasks);

  latencies.sort((a, b) => a - b);
  payloadBytes.sort((a, b) => a - b);
  const avgLat = latencies.reduce((a, b) => a + b, 0) / Math.max(1, latencies.length);
  const p50 = latencies[Math.floor(latencies.length * 0.5)] || 0;
  const p95 = latencies[Math.floor(latencies.length * 0.95)] || 0;
  const maxLat = latencies[latencies.length - 1] || 0;
  const avgBytes = payloadBytes.reduce((a, b) => a + b, 0) / Math.max(1, payloadBytes.length);
  const maxBytes = payloadBytes[payloadBytes.length - 1] || 0;

  console.log("\n=== Strata Load Test Report ===");
  console.log(`Clients:        ${numClients}`);
  console.log(`Batches OK:     ${totalBatches} (errors: ${totalErrors})`);
  console.log(`Sent taps:      ${totalSentTaps} | Paint requests: ${totalPaintBatches}`);
  console.log(
    `Latency (ms):   avg=${avgLat.toFixed(1)}  p50=${p50.toFixed(1)}  p95=${p95.toFixed(1)}  max=${maxLat.toFixed(1)}`
  );
  console.log(`Payload (B):    avg=${avgBytes.toFixed(0)}  max=${maxBytes}`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
