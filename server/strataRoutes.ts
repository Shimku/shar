import crypto from "crypto";
import type { Express, NextFunction, Request, Response } from "express";
import {
  SOUND_SLOT_MAP,
  normalizeSoundSlotKey,
  parseDemoSize,
  type PowerUpDef,
} from "../shared/strata";
import { storageGetSignedUrl, storagePutPublic } from "./storage";
import {
  addHostMeme,
  addSoundVariant,
  buyPowerUp,
  claimKindLink,
  createHostToken,
  createKindLink,
  deleteHostMeme,
  deleteSlotSoundVariants,
  deleteSoundVariant,
  exportRoundSummaryCsv,
  getAboutLedger,
  getGameState,
  getHostDashboard,
  getKindLinkInfo,
  getSoundVariantById,
  getStampImageBinary,
  hostBreakLayerPercent,
  hostCreateNewRound,
  hostForceNextLayer,
  hostMarkPrizeDelivered,
  hostStartPrizeDraw,
  hostModeratePlayer,
  hostResetSphere,
  hostRevealCore,
  hostSetRoundStatus,
  hostSetSimConfig,
  hostStartSurge,
  hostUpdateCopy,
  hostWipeGraffiti,
  listHostMemes,
  listPublicPlayers,
  listSoundSlotsPayload,
  processBatch,
  recordMetricLatency,
  refillPaintTank,
  reportNickname,
  setSoundSlotVolume,
  setWinnerPrizeChoice,
  claimCheckIn,
  startQuickGame,
  submitQuickGame,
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
        console.error("[Shar API Error]", req.path, err);
        if (!res.headersSent) {
          res.status(500).json({ ok: false, error: "Server error. Retry." });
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

  // Authoritative batched taps, freehand draw strokes & own-stroke erasures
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
        drawStrokes: Array.isArray(body.drawStrokes) ? body.drawStrokes : [],
        eraseOps: Array.isArray(body.eraseOps) ? body.eraseOps : [],
      });

      res.set("Cache-Control", "no-store").json(result);
    })
  );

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

  app.get(
    "/api/strata/players",
    withLatencyTracking(async (_req, res) => {
      const players = await listPublicPlayers();
      res.json({ ok: true, players });
    })
  );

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

  // Earn: 4 random quick mini-games (+30 coins)
  app.post(
    "/api/strata/workshop/game/start",
    withLatencyTracking(async (req, res) => {
      const { deviceId } = req.body || {};
      if (typeof deviceId !== "string" || !deviceId.trim()) {
        res.status(400).json({ ok: false, error: "Missing deviceId." });
        return;
      }
      const out = await startQuickGame(deviceId.slice(0, 64));
      res.status(out.ok ? 200 : 429).json(out);
    })
  );

  app.post(
    "/api/strata/workshop/game/submit",
    withLatencyTracking(async (req, res) => {
      const { deviceId, attemptToken, picks, reactionTimesMs } = req.body || {};
      if (typeof deviceId !== "string" || typeof attemptToken !== "string") {
        res.status(400).json({ ok: false, error: "Invalid submission." });
        return;
      }
      const out = await submitQuickGame(deviceId.slice(0, 64), attemptToken, {
        picks: Array.isArray(picks) ? picks : undefined,
        reactionTimesMs: Array.isArray(reactionTimesMs) ? reactionTimesMs : undefined,
      });
      res.status(out.ok ? 200 : 400).json(out);
    })
  );

  app.post(
    "/api/strata/workshop/check-in",
    withLatencyTracking(async (req, res) => {
      const { deviceId } = req.body || {};
      if (typeof deviceId !== "string" || !deviceId.trim()) {
        res.status(400).json({ ok: false, error: "Missing deviceId." });
        return;
      }
      const out = await claimCheckIn(deviceId.slice(0, 64));
      res.status(out.ok ? 200 : 429).json(out);
    })
  );

  // Earn: Shar Link (+50 each)
  app.post(
    "/api/strata/workshop/kind/create",
    withLatencyTracking(async (req, res) => {
      const { deviceId } = req.body || {};
      if (typeof deviceId !== "string" || !deviceId.trim()) {
        res.status(400).json({ ok: false, error: "Missing deviceId." });
        return;
      }
      const out = await createKindLink(deviceId.slice(0, 64));
      res.json(out);
    })
  );

  app.get(
    "/api/strata/kind/:token",
    withLatencyTracking(async (req, res) => {
      const info = await getKindLinkInfo(req.params.token);
      if (!info) {
        res.status(404).json({ ok: false, error: "Link not found." });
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

  // Ink tank refill (15 coins)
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

  // Instant single-tile Stamp placement (no host approval)
  app.post(
    "/api/strata/stamp",
    withLatencyTracking(async (req, res) => {
      const { deviceId, centerCellIndex, previewDataUrl, method } = req.body || {};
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
        previewDataUrl,
        method: method === "demo_paid" ? "demo_paid" : "coins",
      });
      res.status(out.ok ? 200 : 400).json(out);
    })
  );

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

  app.get(
    "/api/strata/about-ledger",
    withLatencyTracking(async (_req, res) => {
      const ledger = await getAboutLedger();
      res.set("Cache-Control", "no-store").json({ ok: true, ...ledger });
    })
  );

  // Public Sound Slots list (variants + per-slot volume)
  app.get(
    "/api/strata/sounds",
    withLatencyTracking(async (_req, res) => {
      const slots = await listSoundSlotsPayload();
      res.set("Cache-Control", "no-store").json({ ok: true, slots });
    })
  );

  app.get(
    "/api/strata/sounds/variant/:id/audio",
    withLatencyTracking(async (req, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).end();
        return;
      }
      const row = await getSoundVariantById(id);
      if (!row) {
        res.status(404).json({ ok: false, error: "Sound not found." });
        return;
      }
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
      const {
        expectedPlayers,
        targetMinutes,
        startInWaiting,
        prizeText,
        charityName,
        useDemoDefault1x,
        demoSize,
        simEnabled,
        simPlayerCount,
        simTapRate,
      } = req.body || {};
      const out = await hostCreateNewRound({
        expectedPlayers: Number(expectedPlayers) || 30,
        targetMinutes: Number(targetMinutes) || 4,
        startInWaiting: Boolean(startInWaiting),
        prizeText: typeof prizeText === "string" ? prizeText : undefined,
        charityName: typeof charityName === "string" ? charityName : undefined,
        useDemoDefault1x: Boolean(useDemoDefault1x),
        demoSize: typeof demoSize === "string" ? parseDemoSize(demoSize) : undefined,
        simEnabled: simEnabled !== undefined ? Boolean(simEnabled) : undefined,
        simPlayerCount: simPlayerCount !== undefined ? Number(simPlayerCount) : undefined,
        simTapRate: simTapRate !== undefined ? Number(simTapRate) : undefined,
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
      const { simEnabled, simPlayerCount, simTapRate, simSpeed } = req.body || {};
      const out = await hostSetSimConfig({
        simEnabled: simPlayerCount !== undefined ? Number(simPlayerCount) > 0 && simEnabled !== false : Boolean(simEnabled),
        simPlayerCount: simPlayerCount !== undefined ? Number(simPlayerCount) : undefined,
        simTapRate: simTapRate !== undefined ? Number(simTapRate) : undefined,
        simSpeed: simSpeed !== undefined ? Number(simSpeed) : undefined,
      });
      res.json(out);
    })
  );

  app.post(
    "/api/strata/host/surge",
    requireHost,
    withLatencyTracking(async (_req, res) => {
      const out = await hostStartSurge();
      res.status(out.ok ? 200 : 400).json(out);
    })
  );

  app.post(
    "/api/strata/host/break-layer",
    requireHost,
    withLatencyTracking(async (req, res) => {
      const percent = Number(req.body?.percent);
      const out = await hostBreakLayerPercent(Number.isFinite(percent) ? percent : 25);
      res.status(out.ok ? 200 : 400).json(out);
    })
  );

  app.post(
    "/api/strata/host/reveal-core",
    requireHost,
    withLatencyTracking(async (_req, res) => {
      const out = await hostRevealCore();
      res.status(out.ok ? 200 : 400).json(out);
    })
  );

  app.post(
    "/api/strata/host/prize-draw",
    requireHost,
    withLatencyTracking(async (_req, res) => {
      const out = await hostStartPrizeDraw();
      res.status(out.ok ? 200 : 400).json(out);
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

  app.get(
    "/api/strata/host/memes",
    requireHost,
    withLatencyTracking(async (_req, res) => {
      const out = await listHostMemes();
      res.set("Cache-Control", "no-store").json(out);
    })
  );

  app.post(
    "/api/strata/host/memes",
    requireHost,
    withLatencyTracking(async (req, res) => {
      const { dataBase64, fileName, mimeType } = req.body || {};
      if (typeof dataBase64 !== "string" || !dataBase64) {
        res.status(400).json({ ok: false, error: "Image data required." });
        return;
      }
      const cleanMime = typeof mimeType === "string" ? mimeType.toLowerCase() : "image/png";
      if (!/^image\/(png|jpeg|jpg|webp|gif|svg\+xml)$/i.test(cleanMime)) {
        res.status(400).json({ ok: false, error: "Upload a PNG, JPEG, WebP or SVG." });
        return;
      }
      const rawB64 = dataBase64.includes(",") ? dataBase64.split(",")[1] : dataBase64;
      const buffer = Buffer.from(rawB64, "base64");
      if (buffer.length === 0 || buffer.length > 900 * 1024) {
        res.status(400).json({ ok: false, error: "File must be under 900 KB." });
        return;
      }
      const dataUrl = dataBase64.startsWith("data:")
        ? dataBase64
        : `data:${cleanMime};base64,${rawB64}`;
      const out = await addHostMeme({
        dataUrl,
        fileName: typeof fileName === "string" ? fileName : "meme.png",
        mimeType: cleanMime,
        sizeBytes: buffer.length,
      });
      res.json(out);
    })
  );

  app.delete(
    "/api/strata/host/memes/:id",
    requireHost,
    withLatencyTracking(async (req, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) {
        res.status(400).json({ ok: false, error: "Invalid meme id." });
        return;
      }
      const out = await deleteHostMeme(id);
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

  // Sound Slots Multi-Variant Upload, Delete & Per-Slot Volume (Host PIN)
  app.post(
    "/api/strata/host/sounds/:slotKey",
    requireHost,
    withLatencyTracking(async (req, res) => {
      const normKey = normalizeSoundSlotKey(req.params.slotKey);
      if (!SOUND_SLOT_MAP[normKey]) {
        res.status(400).json({ ok: false, error: "Unknown sound slot." });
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
        res.status(400).json({ ok: false, error: "Upload an MP3 or WAV file." });
        return;
      }
      const rawB64 = dataBase64.includes(",") ? dataBase64.split(",")[1] : dataBase64;
      const buffer = Buffer.from(rawB64, "base64");
      if (buffer.length === 0 || buffer.length > 10 * 1024 * 1024) {
        res.status(400).json({ ok: false, error: "File must be under 10 MB." });
        return;
      }

      const ext = cleanMime.includes("wav") ? "wav" : "mp3";
      const suffix = crypto.randomBytes(4).toString("hex");
      const uploaded = await storagePutPublic(
        `shar/sounds/${normKey}/${Date.now()}_${suffix}.${ext}`,
        buffer,
        cleanMime
      );

      const safeFileName = (typeof fileName === "string" ? fileName : `${normKey}.${ext}`).slice(
        0,
        160
      );

      const variant = await addSoundVariant({
        slotKey: normKey,
        storageKey: uploaded.key,
        publicUrl: uploaded.url,
        mimeType: cleanMime,
        fileName: safeFileName,
        sizeBytes: buffer.length,
      });

      res.json({ ok: true, variant });
    })
  );

  app.put(
    "/api/strata/host/sounds/:slotKey/volume",
    requireHost,
    withLatencyTracking(async (req, res) => {
      const vol = Number(req.body?.volume);
      if (!Number.isFinite(vol)) {
        res.status(400).json({ ok: false, error: "Invalid volume." });
        return;
      }
      const out = await setSoundSlotVolume(req.params.slotKey, vol);
      res.status(out.ok ? 200 : 400).json(out);
    })
  );

  app.delete(
    "/api/strata/host/sounds/variant/:id",
    requireHost,
    withLatencyTracking(async (req, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ ok: false, error: "Invalid variant id." });
        return;
      }
      const out = await deleteSoundVariant(id);
      res.json(out);
    })
  );

  app.delete(
    "/api/strata/host/sounds/:slotKey",
    requireHost,
    withLatencyTracking(async (req, res) => {
      const out = await deleteSlotSoundVariants(req.params.slotKey);
      res.json(out);
    })
  );
}
