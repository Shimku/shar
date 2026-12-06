import type { Express, NextFunction, Request, Response } from "express";
import { eq } from "drizzle-orm";
import { strataSounds } from "../drizzle/schema";
import { SOUND_SLOT_KEYS, type PowerUpDef } from "../shared/strata";
import { getDb } from "./db";
import { storageGetSignedUrl, storagePutPublic } from "./storage";
import {
  buyPowerUp,
  claimKindHonour,
  claimKindLink,
  createHostToken,
  createKindLink,
  exportRoundSummaryCsv,
  getAboutLedger,
  getGameState,
  getHostDashboard,
  getKindLinkInfo,
  getStampImageBinary,
  hostCreateNewRound,
  hostForceNextLayer,
  hostMarkPrizeDelivered,
  hostModeratePlayer,
  hostResetSphere,
  hostSetRoundStatus,
  hostSetSimConfig,
  hostUpdateCopy,
  hostWipeGraffiti,
  listPublicPlayers,
  listSoundSlots,
  processBatch,
  recordMetricLatency,
  refillPaintTank,
  reportNickname,
  reviewStamp,
  setWinnerPrizeChoice,
  startOddOneOut,
  submitOddOneOut,
  submitStamp,
  updateNickname,
  verifyHostPin,
  verifyHostToken,
} from "./strataEngine";

function getCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  const parts = header.split(";");
  for (const p of parts) {
    const [k, ...v] = p.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return undefined;
}

function isHostAuthorized(req: Request): boolean {
  const headerToken = req.header("x-strata-host-token");
  if (verifyHostToken(headerToken)) return true;
  const cookieToken = getCookie(req, "strata_host_token");
  if (verifyHostToken(cookieToken)) return true;
  const headerPin = req.header("x-strata-host-pin");
  if (headerPin && verifyHostPin(headerPin)) return true;
  return false;
}

function requireHost(req: Request, res: Response, next: NextFunction) {
  if (!isHostAuthorized(req)) {
    res.status(401).json({ ok: false, error: "Host PIN required." });
    return;
  }
  next();
}

function isPlainLocalHttp(req: Request): boolean {
  const xfProto = req.header("x-forwarded-proto");
  if (xfProto === "https") return false;
  const host = req.header("host") || "";
  return host.startsWith("localhost") || host.startsWith("127.0.0.1");
}

function withLatencyTracking(
  handler: (req: Request, res: Response) => Promise<void>
): (req: Request, res: Response) => void {
  return (req, res) => {
    const start = Date.now();
    handler(req, res)
      .catch((err) => {
        console.error("[Strata API Error]", req.path, err);
        if (!res.headersSent) {
          res.status(500).json({ ok: false, error: "Server error. Please retry." });
        }
      })
      .finally(() => {
        void recordMetricLatency(Date.now() - start);
      });
  };
}

export function registerStrataRoutes(app: Express) {
  // Compact polling endpoint for players (/) and big screen (/screen)
  app.get(
    "/api/strata/state",
    withLatencyTracking(async (req, res) => {
      const deviceId =
        typeof req.query.deviceId === "string" && req.query.deviceId.trim()
          ? req.query.deviceId.trim().slice(0, 64)
          : undefined;
      const nickname =
        typeof req.query.nickname === "string" ? req.query.nickname.trim().slice(0, 32) : undefined;
      const sinceVersion =
        typeof req.query.sinceVersion === "string" && req.query.sinceVersion !== ""
          ? Number(req.query.sinceVersion)
          : undefined;
      const roundId =
        typeof req.query.roundId === "string" && req.query.roundId !== ""
          ? Number(req.query.roundId)
          : undefined;
      const isScreen = req.query.screen === "1";

      const state = await getGameState({
        deviceId,
        nickname,
        sinceVersion: Number.isFinite(sinceVersion) ? sinceVersion : undefined,
        roundId: Number.isFinite(roundId) ? roundId : undefined,
        isScreen,
      });

      res.set("Cache-Control", "no-store").json(state);
    })
  );

  // Authoritative batched taps + graffiti brush strokes (single DB transaction, idempotent)
  app.post(
    "/api/strata/batch",
    withLatencyTracking(async (req, res) => {
      const body = req.body || {};
      const deviceId = typeof body.deviceId === "string" ? body.deviceId.trim().slice(0, 64) : "";
      const batchId = typeof body.batchId === "string" ? body.batchId.trim().slice(0, 80) : "";
      if (!deviceId || !batchId) {
        res.status(400).json({ ok: false, error: "deviceId and batchId are required." });
        return;
      }

      const result = await processBatch({
        roundId: typeof body.roundId === "number" ? body.roundId : undefined,
        deviceId,
        nickname: typeof body.nickname === "string" ? body.nickname : undefined,
        batchId,
        sinceVersion: typeof body.sinceVersion === "number" ? body.sinceVersion : undefined,
        taps: Array.isArray(body.taps) ? body.taps : [],
        paintStrokes: Array.isArray(body.paintStrokes) ? body.paintStrokes : [],
      });

      res.set("Cache-Control", "no-store").json(result);
    })
  );

  // Player nickname update
  app.post(
    "/api/strata/player/nickname",
    withLatencyTracking(async (req, res) => {
      const { deviceId, nickname } = req.body || {};
      if (typeof deviceId !== "string" || typeof nickname !== "string") {
        res.status(400).json({ ok: false, error: "Missing deviceId or nickname." });
        return;
      }
      const out = await updateNickname(deviceId.slice(0, 64), nickname);
      res.status(out.ok ? 200 : 400).json(out);
    })
  );

  // Public player list (for nickname reporting)
  app.get(
    "/api/strata/players",
    withLatencyTracking(async (_req, res) => {
      const players = await listPublicPlayers();
      res.json({ ok: true, players });
    })
  );

  // Report a nickname
  app.post(
    "/api/strata/report",
    withLatencyTracking(async (req, res) => {
      const { reporterDeviceId, reportedDeviceId, reason } = req.body || {};
      if (typeof reporterDeviceId !== "string" || typeof reportedDeviceId !== "string") {
        res.status(400).json({ ok: false, error: "Missing report fields." });
        return;
      }
      const out = await reportNickname(
        reporterDeviceId.slice(0, 64),
        reportedDeviceId.slice(0, 64),
        typeof reason === "string" ? reason : ""
      );
      res.status(out.ok ? 200 : 400).json(out);
    })
  );

  // Winner prize choice (Keep / Charity / Split)
  app.post(
    "/api/strata/winner/choice",
    withLatencyTracking(async (req, res) => {
      const { deviceId, choice } = req.body || {};
      if (
        typeof deviceId !== "string" ||
        !["keep", "charity", "split"].includes(String(choice))
      ) {
        res.status(400).json({ ok: false, error: "Invalid prize choice." });
        return;
      }
      const out = await setWinnerPrizeChoice(
        deviceId.slice(0, 64),
        choice as "keep" | "charity" | "split"
      );
      res.status(out.ok ? 200 : 400).json(out);
    })
  );

  // Power-up purchase (coins or demo paid)
  app.post(
    "/api/strata/workshop/buy",
    withLatencyTracking(async (req, res) => {
      const { deviceId, powerupId, method } = req.body || {};
      if (
        typeof deviceId !== "string" ||
        !["chisel", "shockwave", "surge"].includes(String(powerupId)) ||
        !["coins", "demo_paid"].includes(String(method))
      ) {
        res.status(400).json({ ok: false, error: "Invalid purchase request." });
        return;
      }
      const out = await buyPowerUp(
        deviceId.slice(0, 64),
        powerupId as PowerUpDef["id"],
        method as "coins" | "demo_paid"
      );
      res.status(out.ok ? 200 : 400).json(out);
    })
  );

  // Workshop: Odd One Out
  app.post(
    "/api/strata/workshop/odd/start",
    withLatencyTracking(async (req, res) => {
      const { deviceId } = req.body || {};
      if (typeof deviceId !== "string" || !deviceId.trim()) {
        res.status(400).json({ ok: false, error: "Missing deviceId." });
        return;
      }
      const out = await startOddOneOut(deviceId.slice(0, 64));
      res.status(out.ok ? 200 : 429).json(out);
    })
  );

  app.post(
    "/api/strata/workshop/odd/submit",
    withLatencyTracking(async (req, res) => {
      const { deviceId, attemptToken, picks } = req.body || {};
      if (
        typeof deviceId !== "string" ||
        typeof attemptToken !== "string" ||
        !Array.isArray(picks)
      ) {
        res.status(400).json({ ok: false, error: "Invalid submission." });
        return;
      }
      const out = await submitOddOneOut(deviceId.slice(0, 64), attemptToken, picks);
      res.status(out.ok ? 200 : 400).json(out);
    })
  );

  // Workshop: Kind Links & Honour
  app.post(
    "/api/strata/workshop/kind/create",
    withLatencyTracking(async (req, res) => {
      const { deviceId, promptIndex } = req.body || {};
      if (typeof deviceId !== "string" || !deviceId.trim()) {
        res.status(400).json({ ok: false, error: "Missing deviceId." });
        return;
      }
      const out = await createKindLink(
        deviceId.slice(0, 64),
        typeof promptIndex === "number" ? promptIndex : undefined
      );
      res.json(out);
    })
  );

  app.get(
    "/api/strata/kind/:token",
    withLatencyTracking(async (req, res) => {
      const info = await getKindLinkInfo(req.params.token);
      if (!info) {
        res.status(404).json({ ok: false, error: "Kind Link not found." });
        return;
      }
      res.json({ ok: true, ...info });
    })
  );

  app.post(
    "/api/strata/kind/:token/claim",
    withLatencyTracking(async (req, res) => {
      const { deviceId } = req.body || {};
      if (typeof deviceId !== "string" || !deviceId.trim()) {
        res.status(400).json({ ok: false, error: "Missing deviceId." });
        return;
      }
      const out = await claimKindLink(req.params.token, deviceId.slice(0, 64));
      res.status(out.ok ? 200 : 400).json(out);
    })
  );

  app.post(
    "/api/strata/workshop/kind/honour",
    withLatencyTracking(async (req, res) => {
      const { deviceId } = req.body || {};
      if (typeof deviceId !== "string" || !deviceId.trim()) {
        res.status(400).json({ ok: false, error: "Missing deviceId." });
        return;
      }
      const out = await claimKindHonour(deviceId.slice(0, 64));
      res.status(out.ok ? 200 : 429).json(out);
    })
  );

  // Graffiti Stamp submission
  // Paint tank refill (15 coins + 1p sponsor match)
  app.post(
    "/api/strata/paint/refill",
    withLatencyTracking(async (req, res) => {
      const { deviceId } = req.body || {};
      if (typeof deviceId !== "string" || !deviceId.trim()) {
        res.status(400).json({ ok: false, error: "Missing deviceId." });
        return;
      }
      const out = await refillPaintTank(deviceId.slice(0, 64));
      res.status(out.ok ? 200 : 400).json(out);
    })
  );

  // Single-tile Stamp submission (20 coins or 0.49 GBP demo)
  app.post(
    "/api/strata/stamp",
    withLatencyTracking(async (req, res) => {
      const { deviceId, centerCellIndex, quantisedCells, previewDataUrl, method } = req.body || {};
      if (
        typeof deviceId !== "string" ||
        typeof centerCellIndex !== "number" ||
        typeof previewDataUrl !== "string"
      ) {
        res.status(400).json({ ok: false, error: "Invalid stamp payload." });
        return;
      }
      const out = await submitStamp({
        deviceId: deviceId.slice(0, 64),
        centerCellIndex,
        quantisedCells: Array.isArray(quantisedCells) ? quantisedCells : [],
        previewDataUrl,
        method: method === "demo_paid" ? "demo_paid" : "coins",
      });
      res.status(out.ok ? 200 : 400).json(out);
    })
  );

  // Serve approved single-tile stamp image as binary PNG/JPEG (cached)
  app.get(
    "/api/strata/stamps/:id/image",
    withLatencyTracking(async (req, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).end();
        return;
      }
      const img = await getStampImageBinary(id);
      if (!img) {
        res.status(404).end();
        return;
      }
      res
        .set("Content-Type", img.mimeType)
        .set("Cache-Control", "public, max-age=86400")
        .send(img.buffer);
    })
  );

  // Public About Ledger
  app.get(
    "/api/strata/about-ledger",
    withLatencyTracking(async (_req, res) => {
      const ledger = await getAboutLedger();
      res.set("Cache-Control", "no-store").json({ ok: true, ...ledger });
    })
  );

  // Public Sound Slots list (for client audio engine)
  app.get(
    "/api/strata/sounds",
    withLatencyTracking(async (_req, res) => {
      const rows = await listSoundSlots();
      const slots: Record<
        string,
        { slotKey: string; audioUrl: string; publicUrl: string; fileName: string; sizeBytes: number }
      > = {};
      for (const r of rows) {
        slots[r.slotKey] = {
          slotKey: r.slotKey,
          audioUrl: `/api/strata/sounds/${encodeURIComponent(r.slotKey)}/audio`,
          publicUrl: r.publicUrl,
          fileName: r.fileName,
          sizeBytes: r.sizeBytes,
        };
      }
      res.set("Cache-Control", "no-store").json({ ok: true, slots });
    })
  );

  // Stream / redirect uploaded sound audio so it works in localhost, Preview, and Published
  app.get(
    "/api/strata/sounds/:slotKey/audio",
    withLatencyTracking(async (req, res) => {
      const db = await getDb();
      if (!db) {
        res.status(503).end();
        return;
      }
      const rows = await db
        .select()
        .from(strataSounds)
        .where(eq(strataSounds.slotKey, req.params.slotKey))
        .limit(1);
      if (rows.length === 0) {
        res.status(404).json({ ok: false, error: "Sound slot empty." });
        return;
      }
      const row = rows[0];
      try {
        const signed = await storageGetSignedUrl(row.storageKey, 600);
        res.redirect(302, signed);
      } catch {
        res.redirect(302, row.publicUrl);
      }
    })
  );

  // ============================================================================
  // HOST CONSOLE & PROTECTED SOUND SLOTS
  // ============================================================================

  app.post("/api/strata/host/auth", (req, res) => {
    const pin = typeof req.body?.pin === "string" ? req.body.pin.trim() : "";
    if (!verifyHostPin(pin)) {
      res.status(401).json({ ok: false, error: "Incorrect PIN." });
      return;
    }
    const token = createHostToken();
    const localHttp = isPlainLocalHttp(req);
    res.cookie("strata_host_token", token, {
      httpOnly: true,
      path: "/",
      maxAge: 24 * 60 * 60 * 1000,
      sameSite: localHttp ? "lax" : "none",
      secure: !localHttp,
    });
    res.json({ ok: true, token });
  });

  app.get("/api/strata/host/check", (req, res) => {
    res.json({ ok: true, authorized: isHostAuthorized(req) });
  });

  app.get(
    "/api/strata/host/dashboard",
    requireHost,
    withLatencyTracking(async (_req, res) => {
      const dash = await getHostDashboard();
      res.set("Cache-Control", "no-store").json({ ok: true, ...dash });
    })
  );

  app.post(
    "/api/strata/host/new-round",
    requireHost,
    withLatencyTracking(async (req, res) => {
      const { expectedPlayers, targetMinutes, startInWaiting, prizeText, charityName, useDemoDefault1x } =
        req.body || {};
      const out = await hostCreateNewRound({
        expectedPlayers: Number(expectedPlayers) || 30,
        targetMinutes: Number(targetMinutes) || 4,
        startInWaiting: Boolean(startInWaiting),
        prizeText: typeof prizeText === "string" ? prizeText : undefined,
        charityName: typeof charityName === "string" ? charityName : undefined,
        useDemoDefault1x: Boolean(useDemoDefault1x),
      });
      res.json(out);
    })
  );

  app.post(
    "/api/strata/host/status",
    requireHost,
    withLatencyTracking(async (req, res) => {
      const status = req.body?.status;
      if (!["active", "paused", "waiting"].includes(String(status))) {
        res.status(400).json({ ok: false, error: "Invalid status." });
        return;
      }
      const out = await hostSetRoundStatus(status);
      res.status(out.ok ? 200 : 400).json(out);
    })
  );

  app.post(
    "/api/strata/host/sim",
    requireHost,
    withLatencyTracking(async (req, res) => {
      const { simEnabled, simPlayerCount, simTapRate } = req.body || {};
      const out = await hostSetSimConfig({
        simEnabled: Boolean(simEnabled),
        simPlayerCount: simPlayerCount !== undefined ? Number(simPlayerCount) : undefined,
        simTapRate: simTapRate !== undefined ? Number(simTapRate) : undefined,
      });
      res.json(out);
    })
  );

  app.post(
    "/api/strata/host/force-next-layer",
    requireHost,
    withLatencyTracking(async (_req, res) => {
      const out = await hostForceNextLayer();
      res.status(out.ok ? 200 : 400).json(out);
    })
  );

  app.post(
    "/api/strata/host/copy",
    requireHost,
    withLatencyTracking(async (req, res) => {
      const { prizeText, charityName } = req.body || {};
      const out = await hostUpdateCopy({ prizeText, charityName });
      res.json(out);
    })
  );

  app.post(
    "/api/strata/host/reset",
    requireHost,
    withLatencyTracking(async (_req, res) => {
      const out = await hostResetSphere();
      res.json(out);
    })
  );

  app.post(
    "/api/strata/host/prize-delivered",
    requireHost,
    withLatencyTracking(async (_req, res) => {
      const out = await hostMarkPrizeDelivered();
      res.json(out);
    })
  );

  app.post(
    "/api/strata/host/stamps/:id/review",
    requireHost,
    withLatencyTracking(async (req, res) => {
      const id = Number(req.params.id);
      const approve = Boolean(req.body?.approve);
      if (!Number.isInteger(id)) {
        res.status(400).json({ ok: false, error: "Invalid stamp id." });
        return;
      }
      const out = await reviewStamp(id, approve);
      res.status(out.ok ? 200 : 400).json(out);
    })
  );

  app.post(
    "/api/strata/host/graffiti/wipe",
    requireHost,
    withLatencyTracking(async (req, res) => {
      const deviceId =
        typeof req.body?.deviceId === "string" && req.body.deviceId.trim()
          ? req.body.deviceId.trim()
          : undefined;
      const out = await hostWipeGraffiti(deviceId);
      res.json(out);
    })
  );

  app.post(
    "/api/strata/host/moderate",
    requireHost,
    withLatencyTracking(async (req, res) => {
      const { deviceId, action, newNickname, reportId } = req.body || {};
      if (
        typeof deviceId !== "string" ||
        !["rename", "remove", "dismiss"].includes(String(action))
      ) {
        res.status(400).json({ ok: false, error: "Invalid moderation action." });
        return;
      }
      const out = await hostModeratePlayer({
        deviceId,
        action,
        newNickname: typeof newNickname === "string" ? newNickname : undefined,
        reportId: typeof reportId === "number" ? reportId : undefined,
      });
      res.json(out);
    })
  );

  app.get(
    "/api/strata/host/export.csv",
    requireHost,
    withLatencyTracking(async (_req, res) => {
      const csv = await exportRoundSummaryCsv();
      res
        .set("Content-Type", "text/csv; charset=utf-8")
        .set("Content-Disposition", 'attachment; filename="shar-round-summary.csv"')
        .send(csv);
    })
  );

  // Sound Slots Upload & Delete (protected by Host PIN)
  app.post(
    "/api/strata/host/sounds/:slotKey",
    requireHost,
    withLatencyTracking(async (req, res) => {
      const slotKey = req.params.slotKey;
      if (!SOUND_SLOT_KEYS.includes(slotKey)) {
        res.status(400).json({ ok: false, error: "Unknown sound slot key." });
        return;
      }
      const { dataBase64, fileName, mimeType } = req.body || {};
      if (typeof dataBase64 !== "string" || !dataBase64) {
        res.status(400).json({ ok: false, error: "Audio data required." });
        return;
      }
      const allowedMimes = [
        "audio/mpeg",
        "audio/mp3",
        "audio/wav",
        "audio/x-wav",
        "audio/wave",
        "audio/vnd.wave",
      ];
      const cleanMime = typeof mimeType === "string" ? mimeType.toLowerCase() : "audio/mpeg";
      if (!allowedMimes.includes(cleanMime)) {
        res.status(400).json({ ok: false, error: "Please upload an MP3 or WAV file." });
        return;
      }
      const rawB64 = dataBase64.includes(",") ? dataBase64.split(",")[1] : dataBase64;
      const buffer = Buffer.from(rawB64, "base64");
      if (buffer.length === 0 || buffer.length > 10 * 1024 * 1024) {
        res.status(400).json({ ok: false, error: "Audio file must be under 10 MB." });
        return;
      }

      const ext = cleanMime.includes("wav") ? "wav" : "mp3";
      const uploaded = await storagePutPublic(
        `strata/sounds/${slotKey}.${ext}`,
        buffer,
        cleanMime
      );

      const db = await getDb();
      if (!db) throw new Error("Database unavailable");

      const safeFileName = (typeof fileName === "string" ? fileName : `${slotKey}.${ext}`).slice(
        0,
        160
      );

      await db
        .insert(strataSounds)
        .values({
          slotKey,
          storageKey: uploaded.key,
          publicUrl: uploaded.url,
          mimeType: cleanMime,
          fileName: safeFileName,
          sizeBytes: buffer.length,
        })
        .onDuplicateKeyUpdate({
          set: {
            storageKey: uploaded.key,
            publicUrl: uploaded.url,
            mimeType: cleanMime,
            fileName: safeFileName,
            sizeBytes: buffer.length,
          },
        });

      res.json({
        ok: true,
        slotKey,
        audioUrl: `/api/strata/sounds/${encodeURIComponent(slotKey)}/audio`,
        fileName: safeFileName,
        sizeBytes: buffer.length,
      });
    })
  );

  app.delete(
    "/api/strata/host/sounds/:slotKey",
    requireHost,
    withLatencyTracking(async (req, res) => {
      const slotKey = req.params.slotKey;
      const db = await getDb();
      if (!db) throw new Error("Database unavailable");
      await db.delete(strataSounds).where(eq(strataSounds.slotKey, slotKey));
      res.json({ ok: true, slotKey });
    })
  );
}
