import crypto from "crypto";
import { and, asc, desc, eq, gt, gte, inArray, lt, lte, sql } from "drizzle-orm";
import {
  strataBatches,
  strataDeltas,
  strataDrawStrokes,
  strataEvents,
  strataKindClaims,
  strataKindHonours,
  strataKindLinks,
  strataMemes,
  strataMetrics,
  strataOddAttempts,
  strataPlayers,
  strataPurchases,
  strataReports,
  strataRounds,
  strataSoundSettings,
  strataSoundVariants,
  strataStamps,
  type StrataPlayer,
  type StrataRound,
} from "../drizzle/schema";
import {
  CHECK_IN_COOLDOWN_MS,
  CHECK_IN_REWARD_COINS,
  CHISEL_CHARGES_PER_BUY,
  COIN_SPONSOR_MATCH_PENCE,
  COMBO_MILESTONES,
  COMBO_WINDOW_MS,
  DRAW_TEX_SIZE,
  INK_TANK_MAX,
  KIND_LINK_MAX_PER_HOUR,
  MAX_TAPS_PER_SECOND,
  MINI_GAME_COOLDOWN_MS,
  MINI_GAME_REWARD_COINS,
  MINI_GAME_TYPES,
  PAINT_REFILL_COIN_COST,
  POWERUP_MAP,
  SHAR_LINK_REWARD_COINS,
  SHELL_LAYERS,
  SHOCKWAVE_BREAK_COUNT,
  BUNDLED_SOUND_BASE,
  BUNDLED_SOUND_FILES,
  DEFAULT_PRIZE_TEXT,
  PLACEHOLDER_MEME_URLS,
  SECRET_BREAK_TAPS,
  SOUND_SLOT_DEFS,
  SOUND_SLOT_MAP,
  SPONSOR_MATCH_LABEL,
  hiddenSecretCells,
  pickSecretTiles,
  pickWeightedWinner,
  publicSecretsFrom,
  STAMP_COIN_COST,
  SURGE_DURATION_MS,
  SURGE_NEIGHBOUR_COUNT,
  SWEEP_DURATION_MS,
  TAPS_PER_COIN,
  TOTAL_SHELL_CELLS,
  HUMAN_BOT_TAP_RATE,
  base64ToUint8,
  computeAutoBalance,
  computeCurrentLayer,
  computeDemoDefaultBalance,
  computeRefilledPaintTank,
  computeStrokeInkCost,
  countTilesLeft,
  createDemoSizedCellHp,
  createEmptyGraffiti,
  createInitialCellHp,
  DEMO_SIZE_PRESETS,
  generateClaimCode,
  generateFriendlyNickname,
  parseDemoSize,
  parseSimSpeed,
  playerColourFromId,
  simSpeedFromTapRate,
  tapRateFromSpeed,
  type DemoSize,
  type RecentTapEvent,
  getGoldbergCell,
  getLayerForCell,
  getNearestCellsInLayer,
  normalizeSoundSlotKey,
  sanitiseNickname,
  uint8ToBase64,
  type BatchDrawStrokeInput,
  type BatchEraseOpInput,
  type DrawBrushSize,
  type DrawStrokeItem,
  type LastSecretReveal,
  type MiniGameType,
  type PowerUpDef,
  type SecretTileState,
} from "../shared/strata";
import { getDb } from "./db";
import { paymentAdapter } from "./paymentAdapter";

async function requireDb() {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db;
}

export function getHostPin(): string {
  return (process.env.HOST_PIN || "2026").trim();
}

export function verifyHostPin(pin: string): boolean {
  const expected = getHostPin();
  if (!pin || pin.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(pin), Buffer.from(expected));
}

export function createHostToken(): string {
  const secret = process.env.JWT_SECRET || "strata-host-secret-fallback";
  const pin = getHostPin();
  return crypto.createHmac("sha256", secret).update(`strata-host:${pin}`).digest("hex");
}

export function verifyHostToken(token: string | undefined): boolean {
  if (!token) return false;
  const expected = createHostToken();
  if (token.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(token), Buffer.from(expected));
}

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function parseSecrets(raw: string | null | undefined): SecretTileState[] {
  return parseJsonSafe<SecretTileState[]>(raw, []);
}

function parseLastReveal(raw: string | null | undefined): LastSecretReveal | null {
  return parseJsonSafe<LastSecretReveal | null>(raw, null);
}

async function listMemePoolUrls(db: Awaited<ReturnType<typeof requireDb>>): Promise<string[]> {
  try {
    const rows = await db
      .select({ publicUrl: strataMemes.publicUrl })
      .from(strataMemes)
      .orderBy(asc(strataMemes.id));
    const urls = rows.map((r) => r.publicUrl).filter(Boolean);
    return urls.length > 0 ? urls : [...PLACEHOLDER_MEME_URLS];
  } catch {
    return [...PLACEHOLDER_MEME_URLS];
  }
}

async function ensureSecretsOnRound(
  db: Awaited<ReturnType<typeof requireDb>>,
  round: StrataRound
): Promise<SecretTileState[]> {
  const existing = parseSecrets(round.secretsJson);
  if (existing.length > 0) return existing;
  const urls = await listMemePoolUrls(db);
  const secrets = pickSecretTiles(urls);
  try {
    await db
      .update(strataRounds)
      .set({ secretsJson: JSON.stringify(secrets) })
      .where(eq(strataRounds.id, round.id));
  } catch {
    // Column may not exist until migration; keep in-memory for this request.
  }
  return secrets;
}

function applySecretTap(
  secret: SecretTileState,
  player: { deviceId: string; nickname: string },
  instantBreak: boolean,
  now: number
): { skipHp: boolean; gem: boolean; revealedNow: boolean; lastReveal: LastSecretReveal | null } {
  if (secret.broken) return { skipHp: false, gem: false, revealedNow: false, lastReveal: null };

  if (!secret.revealed) {
    secret.revealed = true;
    secret.finderDeviceId = player.deviceId;
    secret.finderNickname = player.nickname;
    const lastReveal: LastSecretReveal = {
      cellIndex: secret.cellIndex,
      memeUrl: secret.memeUrl,
      finderNickname: player.nickname,
      at: now,
    };
    if (!instantBreak) {
      return { skipHp: true, gem: false, revealedNow: true, lastReveal };
    }
    secret.extraHits = SECRET_BREAK_TAPS;
    secret.broken = true;
    secret.breakerDeviceId = player.deviceId;
    secret.breakerNickname = player.nickname;
    return { skipHp: false, gem: true, revealedNow: true, lastReveal };
  }

  secret.extraHits += 1;
  if (instantBreak || secret.extraHits >= SECRET_BREAK_TAPS) {
    secret.broken = true;
    secret.breakerDeviceId = player.deviceId;
    secret.breakerNickname = player.nickname;
    return { skipHp: false, gem: true, revealedNow: false, lastReveal: null };
  }
  return { skipHp: true, gem: false, revealedNow: false, lastReveal: null };
}

function selectPrizeWinnerFromRows(
  rows: { deviceId: string; nickname: string; gems: number; taps: number; isSim: boolean }[]
) {
  return pickWeightedWinner(rows);
}

function mergeRecentTaps(
  raw: string | null | undefined,
  additions: RecentTapEvent[],
  now: number
): string {
  const prev = parseJsonSafe<RecentTapEvent[]>(raw, []);
  const kept = prev.filter((t) => now - Number(t.ts) < 2500);
  return JSON.stringify([...kept, ...additions].slice(-24));
}

function botNickname(_index: number): string {
  return generateFriendlyNickname().slice(0, 16);
}

export async function recordMetricLatency(latencyMs: number): Promise<void> {
  try {
    if (latencyMs < 500 && Math.random() > 0.2) return;
    const db = await getDb();
    if (!db) return;
    const now = Date.now();
    await db.insert(strataMetrics).values({
      latencyMs: Math.max(0, Math.min(60000, Math.round(latencyMs))),
      createdAt: now,
    });
    if (Math.random() < 0.02) {
      await db.delete(strataMetrics).where(lt(strataMetrics.createdAt, now - 5 * 60 * 1000));
    }
  } catch {
    // Non-fatal telemetry write
  }
}

export async function ensureCurrentRound(): Promise<StrataRound> {
  const db = await requireDb();
  const existing = await db
    .select()
    .from(strataRounds)
    .where(eq(strataRounds.isCurrent, true))
    .orderBy(desc(strataRounds.id))
    .limit(1);

  if (existing.length > 0) {
    const byteLen = Buffer.from(existing[0].cellHpB64, "base64").length;
    if (byteLen === TOTAL_SHELL_CELLS) return existing[0];
    await db
      .update(strataRounds)
      .set({ isCurrent: false })
      .where(eq(strataRounds.id, existing[0].id));
  }

  const bal = computeDemoDefaultBalance();
  const cellHp = createInitialCellHp(bal.layerMaxHp);
  const graffiti = createEmptyGraffiti();
  const memeUrls = await listMemePoolUrls(db);
  const secrets = pickSecretTiles(memeUrls);

  const [inserted] = await db
    .insert(strataRounds)
    .values({
      isCurrent: true,
      status: "active",
      expectedPlayers: 30,
      targetMinutes: 4,
      autoBalanceFactor: bal.factor,
      currentLayer: 0,
      version: 1,
      cellHpB64: uint8ToBase64(cellHp),
      layerMaxHpJson: JSON.stringify(bal.layerMaxHp),
      coreHp: bal.coreMaxHp,
      coreMaxHp: bal.coreMaxHp,
      graffitiB64: uint8ToBase64(graffiti),
      graffitiOwnersJson: "{}",
      prizeText: DEFAULT_PRIZE_TEXT,
      charityName: "Charity",
      secretsJson: JSON.stringify(secrets),
      prizeDrawStartedAt: 0,
    })
    .$returningId();

  const created = await db
    .select()
    .from(strataRounds)
    .where(eq(strataRounds.id, inserted.id))
    .limit(1);

  await db.insert(strataEvents).values({
    roundId: inserted.id,
    kind: "round_start",
    message: "New sphere ready.",
    actorNickname: null,
  });

  return created[0];
}

export async function ensurePlayer(
  roundId: number,
  deviceId: string,
  requestedNickname?: string,
  isSim = false
): Promise<StrataPlayer> {
  const db = await requireDb();
  const now = Date.now();
  const existing = await db
    .select()
    .from(strataPlayers)
    .where(and(eq(strataPlayers.roundId, roundId), eq(strataPlayers.deviceId, deviceId)))
    .limit(1);

  if (existing.length > 0) {
    return existing[0];
  }

  let nickname = generateFriendlyNickname();
  if (requestedNickname) {
    const check = sanitiseNickname(requestedNickname);
    if (check.ok) nickname = check.value;
  }

  try {
    await db.insert(strataPlayers).values({
      roundId,
      deviceId,
      nickname,
      pendingToastsJson: "[]",
      paintTank: INK_TANK_MAX,
      paintTankUpdatedAt: now,
      isSim,
      lastSeenAt: now,
    });
  } catch (err: unknown) {
    const e = err as { code?: string; errno?: number; cause?: { code?: string; errno?: number } };
    const code = e?.code || e?.cause?.code;
    const errno = e?.errno || e?.cause?.errno;
    if (code !== "ER_DUP_ENTRY" && errno !== 1062) throw err;
  }

  const rows = await db
    .select()
    .from(strataPlayers)
    .where(and(eq(strataPlayers.roundId, roundId), eq(strataPlayers.deviceId, deviceId)))
    .limit(1);
  return rows[0];
}

export async function getCharityTotalPence(roundId?: number): Promise<number> {
  const db = await requireDb();
  const query = roundId
    ? db
        .select({ total: sql<number>`COALESCE(SUM(${strataPurchases.charityPence}), 0)` })
        .from(strataPurchases)
        .where(eq(strataPurchases.roundId, roundId))
    : db
        .select({ total: sql<number>`COALESCE(SUM(${strataPurchases.charityPence}), 0)` })
        .from(strataPurchases);
  const res = await query;
  return Number(res[0]?.total ?? 0);
}

export interface ActiveStampItem {
  id: number;
  cellIndex: number;
  layerIndex: number;
  nickname: string;
  imageUrl: string;
}

export async function getActiveStampsForRound(
  roundId: number,
  cellHpB64: string
): Promise<ActiveStampItem[]> {
  const db = await requireDb();
  const rows = await db
    .select({
      id: strataStamps.id,
      centerCellIndex: strataStamps.centerCellIndex,
      layerIndex: strataStamps.layerIndex,
      nickname: strataStamps.nickname,
    })
    .from(strataStamps)
    .where(and(eq(strataStamps.roundId, roundId), eq(strataStamps.status, "approved")))
    .orderBy(strataStamps.id);

  if (rows.length === 0) return [];
  const cellHp = base64ToUint8(cellHpB64);
  const byCell = new Map<number, ActiveStampItem>();
  for (const r of rows) {
    if (
      r.centerCellIndex >= 0 &&
      r.centerCellIndex < TOTAL_SHELL_CELLS &&
      cellHp[r.centerCellIndex] > 0
    ) {
      byCell.set(r.centerCellIndex, {
        id: r.id,
        cellIndex: r.centerCellIndex,
        layerIndex: r.layerIndex,
        nickname: r.nickname,
        imageUrl: `/api/strata/stamps/${r.id}/image`,
      });
    }
  }
  return Array.from(byCell.values());
}

export async function getStampImageBinary(
  stampId: number
): Promise<{ mimeType: string; buffer: Buffer } | null> {
  const db = await requireDb();
  const rows = await db
    .select({
      status: strataStamps.status,
      previewDataUrl: strataStamps.previewDataUrl,
    })
    .from(strataStamps)
    .where(eq(strataStamps.id, stampId))
    .limit(1);
  if (rows.length === 0) return null;
  const row = rows[0];
  if (row.status !== "approved" || !row.previewDataUrl) return null;
  const match = /^data:(image\/(?:png|jpeg|jpg));base64,(.+)$/i.exec(row.previewDataUrl);
  if (!match) return null;
  const mimeType = match[1].toLowerCase() === "image/jpg" ? "image/jpeg" : match[1].toLowerCase();
  return { mimeType, buffer: Buffer.from(match[2], "base64") };
}

function strokeHitsPoint(points: number[], x: number, y: number, radius: number): boolean {
  const rSq = radius * radius;
  for (let i = 0; i < points.length; i += 2) {
    const dx = points[i] - x;
    const dy = points[i + 1] - y;
    if (dx * dx + dy * dy <= rSq) return true;
    if (i >= 2) {
      const mx = (points[i] + points[i - 2]) * 0.5;
      const my = (points[i + 1] + points[i - 1]) * 0.5;
      const mdx = mx - x;
      const mdy = my - y;
      if (mdx * mdx + mdy * mdy <= rSq) return true;
    }
  }
  return false;
}

/**
 * Autoscale-safe simulated crowd tick. Guarded by row lock & DB timestamp.
 */
export async function maybeTickSimulatedCrowd(roundId: number): Promise<void> {
  const db = await requireDb();
  const now = Date.now();

  await db.transaction(async (tx) => {
    const [round] = await tx
      .select()
      .from(strataRounds)
      .where(eq(strataRounds.id, roundId))
      .for("update");

    if (!round || !round.simEnabled || round.status !== "active") return;
    const simCount = Math.max(0, Math.min(30, round.simPlayerCount));
    if (simCount < 1) return;
    const speed = simSpeedFromTapRate(Number(round.simTapRate || HUMAN_BOT_TAP_RATE));
    const minTickMs = Math.max(280, Math.round(700 / speed));
    const elapsedMs = now - Number(round.simLastTickAt || 0);
    if (elapsedMs < minTickMs) return;

    const tapRate = Math.max(0.2, Math.min(8, Number(round.simTapRate || HUMAN_BOT_TAP_RATE)));
    const elapsedSec = Math.min(2.0, elapsedMs / 1000);
    const totalSimTaps = Math.max(1, Math.min(180, Math.round(simCount * tapRate * elapsedSec)));

    const cellHp = base64ToUint8(round.cellHpB64);
    const graffiti = base64ToUint8(round.graffitiB64);
    const graffitiOwners = parseJsonSafe<Record<string, string>>(round.graffitiOwnersJson, {});
    const surgeActive = Number(round.surgeEndsAt) > now;

    const hpChangesMap = new Map<number, number>();
    const paintChangesMap = new Map<number, number>();
    const brokenCells: number[] = [];
    let currentLayer = round.currentLayer;
    let coreHp = round.coreHp;
    let status: StrataRound["status"] = round.status;
    let layersBrokenCount = round.layersBrokenCount;
    let winnerDeviceId = round.winnerDeviceId;
    let winnerNickname = round.winnerNickname;
    let claimCode = round.claimCode;
    let completedAt = round.completedAt;
    let prizeDrawStartedAt = Number(round.prizeDrawStartedAt || 0);
    const secrets = parseSecrets(round.secretsJson);
    const secretByCell = new Map(secrets.map((s) => [s.cellIndex, s]));

    const recentTapAdds: RecentTapEvent[] = [];
    const botTapCounts = new Map<string, { id?: number; name: string; taps: number; gems: number }>();
    let appliedTaps = 0;

    for (let t = 0; t < totalSimTaps; t++) {
      if (status !== "active") break;
      appliedTaps++;
      const botIdx = (t % simCount) + 1;
      const simDeviceId = `sim_bot_${botIdx}`;
      const existingMeta = botTapCounts.get(simDeviceId);
      const simName = existingMeta?.name ?? botNickname(botIdx);
      botTapCounts.set(simDeviceId, {
        id: existingMeta?.id,
        name: simName,
        taps: (existingMeta?.taps ?? 0) + 1,
        gems: existingMeta?.gems ?? 0,
      });

      if (currentLayer < SHELL_LAYERS.length) {
        const layer = SHELL_LAYERS[currentLayer];
        const alive: number[] = [];
        for (let i = layer.startIndex; i < layer.startIndex + layer.cellCount; i++) {
          if (cellHp[i] > 0) alive.push(i);
        }
        if (alive.length === 0) {
          currentLayer = computeCurrentLayer(cellHp, coreHp);
          continue;
        }
        const target = alive[Math.floor(Math.random() * alive.length)];
        const secret = secretByCell.get(target);
        if (secret && !secret.broken) {
          const hit = applySecretTap(
            secret,
            { deviceId: simDeviceId, nickname: simName },
            surgeActive,
            now
          );
          if (hit.gem) {
            const meta = botTapCounts.get(simDeviceId);
            if (meta) meta.gems += 1;
          }
          if (hit.skipHp) continue;
        }
        const simTargets = surgeActive ? selectSurgeTargets(target, cellHp) : [target];
        recentTapAdds.push({
          cellIndex: target,
          deviceId: simDeviceId,
          nickname: simName,
          colour: playerColourFromId(simDeviceId),
          ts: now,
          isSim: true,
        });
        for (const cIdx of simTargets) {
          if (cellHp[cIdx] <= 0) continue;
          const nextHp = surgeActive ? 0 : Math.max(0, cellHp[cIdx] - 1);
          cellHp[cIdx] = nextHp;
          hpChangesMap.set(cIdx, nextHp);
          if (nextHp === 0) {
            brokenCells.push(cIdx);
            if (graffiti[cIdx] !== 0) {
              graffiti[cIdx] = 0;
              delete graffitiOwners[String(cIdx)];
              paintChangesMap.set(cIdx, 0);
            }
          }
        }
        if (!alive.some((i) => cellHp[i] > 0)) {
          layersBrokenCount++;
          currentLayer = computeCurrentLayer(cellHp, coreHp);
          await tx.insert(strataEvents).values({
            roundId: round.id,
            kind: "layer_break",
            message: `${simName} broke ${layer.name}`,
            actorNickname: simName,
          });
        }
      } else if (currentLayer === 5 && coreHp > 0) {
        coreHp = Math.max(0, coreHp - (surgeActive ? 3 : 1));
        if (coreHp === 0) {
          status = "completed";
          currentLayer = 6;
          completedAt = new Date();
          await tx.insert(strataEvents).values({
            roundId: round.id,
            kind: "core_break",
            message: `${simName} broke the core`,
            actorNickname: simName,
          });
          break;
        }
      }
    }

    if (status === "completed" && prizeDrawStartedAt === 0) {
      const ticketRows = await tx
        .select({
          deviceId: strataPlayers.deviceId,
          nickname: strataPlayers.nickname,
          gems: strataPlayers.gems,
          taps: strataPlayers.taps,
          isSim: strataPlayers.isSim,
        })
        .from(strataPlayers)
        .where(and(eq(strataPlayers.roundId, round.id), eq(strataPlayers.isRemoved, false)));
      const picked = selectPrizeWinnerFromRows(ticketRows);
      if (picked) {
        winnerDeviceId = picked.deviceId;
        winnerNickname = picked.nickname;
        claimCode = generateClaimCode();
        prizeDrawStartedAt = now;
        await tx.insert(strataEvents).values({
          roundId: round.id,
          kind: "prize_winner",
          message: `${picked.nickname} won the prize`,
          actorNickname: picked.nickname,
        });
      }
    }

    const nextVersion = round.version + 1;
    if (brokenCells.length > 0) {
      await tx
        .update(strataDrawStrokes)
        .set({ erased: true, version: nextVersion })
        .where(
          and(
            eq(strataDrawStrokes.roundId, round.id),
            eq(strataDrawStrokes.erased, false),
            inArray(strataDrawStrokes.cellIndex, brokenCells)
          )
        );
    }

    await tx
      .update(strataRounds)
      .set({
        status,
        currentLayer,
        version: nextVersion,
        cellHpB64: uint8ToBase64(cellHp),
        coreHp,
        graffitiB64: uint8ToBase64(graffiti),
        graffitiOwnersJson: JSON.stringify(graffitiOwners),
        layersBrokenCount,
        winnerDeviceId,
        winnerNickname,
        claimCode,
        completedAt,
        simLastTickAt: now,
        totalTaps: round.totalTaps + appliedTaps,
        secretsJson: JSON.stringify(secrets),
        prizeDrawStartedAt,
        recentTapsJson: mergeRecentTaps(round.recentTapsJson, recentTapAdds, now),
      })
      .where(eq(strataRounds.id, round.id));

    await tx.insert(strataDeltas).values({
      roundId: round.id,
      version: nextVersion,
      hpChangesJson: JSON.stringify(Array.from(hpChangesMap.entries())),
      paintChangesJson: JSON.stringify(Array.from(paintChangesMap.entries())),
    });

    for (const [sid, meta] of botTapCounts) {
      await tx
        .insert(strataPlayers)
        .values({
          roundId: round.id,
          deviceId: sid,
          nickname: meta.name,
          taps: meta.taps,
          gems: meta.gems,
          pendingToastsJson: "[]",
          paintTank: INK_TANK_MAX,
          paintTankUpdatedAt: now,
          isSim: true,
          lastSeenAt: now,
          lastTapAt: now,
        })
        .onDuplicateKeyUpdate({
          set: {
            taps: sql`${strataPlayers.taps} + ${meta.taps}`,
            gems: sql`${strataPlayers.gems} + ${meta.gems}`,
            lastSeenAt: now,
            lastTapAt: now,
          },
        });
    }
  });
}

export interface CompactDeltaOrSnapshot {
  mode: "delta" | "snapshot";
  hpChanges?: [number, number][];
  paintChanges?: [number, number][];
  drawStrokeChanges?: DrawStrokeItem[];
  cellHpB64?: string;
  graffitiB64?: string;
  drawStrokes?: DrawStrokeItem[];
}

function mapStrokeRow(row: {
  id: number;
  cellIndex: number;
  deviceId: string;
  colorIndex: number;
  brushSize: number;
  pointsJson: string;
  erased: boolean;
}): DrawStrokeItem {
  return {
    id: row.id,
    cellIndex: row.cellIndex,
    deviceId: row.deviceId,
    colorIndex: row.colorIndex,
    brushSize: row.brushSize === 2 ? 2 : 1,
    points: row.erased ? [] : parseJsonSafe<number[]>(row.pointsJson, []),
    erased: row.erased,
  };
}

async function buildSyncPayload(
  round: StrataRound,
  sinceVersion: number | undefined
): Promise<CompactDeltaOrSnapshot> {
  const db = await requireDb();
  if (
    typeof sinceVersion === "number" &&
    Number.isFinite(sinceVersion) &&
    sinceVersion >= 1 &&
    sinceVersion <= round.version &&
    round.version - sinceVersion <= 80
  ) {
    if (sinceVersion === round.version) {
      return { mode: "delta", hpChanges: [], paintChanges: [], drawStrokeChanges: [] };
    }
    const [deltas, strokeRows] = await Promise.all([
      db
        .select()
        .from(strataDeltas)
        .where(and(eq(strataDeltas.roundId, round.id), gt(strataDeltas.version, sinceVersion)))
        .orderBy(strataDeltas.version),
      db
        .select({
          id: strataDrawStrokes.id,
          cellIndex: strataDrawStrokes.cellIndex,
          deviceId: strataDrawStrokes.deviceId,
          colorIndex: strataDrawStrokes.colorIndex,
          brushSize: strataDrawStrokes.brushSize,
          pointsJson: strataDrawStrokes.pointsJson,
          erased: strataDrawStrokes.erased,
        })
        .from(strataDrawStrokes)
        .where(
          and(
            eq(strataDrawStrokes.roundId, round.id),
            gt(strataDrawStrokes.version, sinceVersion)
          )
        )
        .orderBy(asc(strataDrawStrokes.id))
        .limit(600),
    ]);

    if (deltas.length > 0 && deltas[0].version <= sinceVersion + 1) {
      const hpMap = new Map<number, number>();
      const paintMap = new Map<number, number>();
      for (const d of deltas) {
        const hpPairs = parseJsonSafe<[number, number][]>(d.hpChangesJson, []);
        for (const [idx, val] of hpPairs) hpMap.set(idx, val);
        const pPairs = parseJsonSafe<[number, number][]>(d.paintChangesJson, []);
        for (const [idx, val] of pPairs) paintMap.set(idx, val);
      }
      if (hpMap.size + paintMap.size <= 220) {
        return {
          mode: "delta",
          hpChanges: Array.from(hpMap.entries()),
          paintChanges: Array.from(paintMap.entries()),
          drawStrokeChanges: strokeRows.map(mapStrokeRow),
        };
      }
    }
  }

  const cellHp = base64ToUint8(round.cellHpB64);
  const allStrokeRows = await db
    .select({
      id: strataDrawStrokes.id,
      cellIndex: strataDrawStrokes.cellIndex,
      deviceId: strataDrawStrokes.deviceId,
      colorIndex: strataDrawStrokes.colorIndex,
      brushSize: strataDrawStrokes.brushSize,
      pointsJson: strataDrawStrokes.pointsJson,
      erased: strataDrawStrokes.erased,
    })
    .from(strataDrawStrokes)
    .where(and(eq(strataDrawStrokes.roundId, round.id), eq(strataDrawStrokes.erased, false)))
    .orderBy(asc(strataDrawStrokes.id))
    .limit(3000);

  const liveStrokes = allStrokeRows
    .filter((s) => s.cellIndex >= 0 && s.cellIndex < TOTAL_SHELL_CELLS && cellHp[s.cellIndex] > 0)
    .map(mapStrokeRow);

  return {
    mode: "snapshot",
    cellHpB64: round.cellHpB64,
    graffitiB64: round.graffitiB64,
    drawStrokes: liveStrokes,
  };
}

export async function getGameState(opts: {
  deviceId?: string;
  nickname?: string;
  sinceVersion?: number;
  roundId?: number;
  isScreen?: boolean;
}) {
  const db = await requireDb();
  let round = await ensureCurrentRound();

  if (round.simEnabled && round.status === "active") {
    const now = Date.now();
    if (now - Number(round.simLastTickAt || 0) >= 850) {
      try {
        await maybeTickSimulatedCrowd(round.id);
        const refreshed = await db
          .select()
          .from(strataRounds)
          .where(eq(strataRounds.id, round.id))
          .limit(1);
        if (refreshed.length > 0) round = refreshed[0];
      } catch {
        // Ignore lock contention on sim tick
      }
    }
  }

  const effectiveSince =
    opts.roundId && opts.roundId !== round.id ? undefined : opts.sinceVersion;

  const sync = await buildSyncPayload(round, effectiveSince);
  const now = Date.now();

  let playerData: {
    deviceId: string;
    nickname: string;
    taps: number;
    coins: number;
    combo: number;
    bestCombo: number;
    chiselCharges: number;
    shockwaveCharges: number;
    gems: number;
    paintTank: number;
    paintTankMax: number;
    paintNextRefillInMs: number;
    oddCooldownRemainingMs: number;
    isRemoved: boolean;
    toasts: string[];
  } | null = null;

  if (opts.deviceId) {
    const player = await ensurePlayer(round.id, opts.deviceId, opts.nickname, false);
    const toasts = parseJsonSafe<string[]>(player.pendingToastsJson, []);

    await db
      .update(strataPlayers)
      .set({
        lastSeenAt: now,
        ...(toasts.length > 0 ? { pendingToastsJson: "[]" } : {}),
      })
      .where(eq(strataPlayers.id, player.id));

    const gameElapsed = now - Number(player.lastOddOneOutAt || 0);
    const oddCooldownRemainingMs =
      player.lastOddOneOutAt && gameElapsed < MINI_GAME_COOLDOWN_MS
        ? MINI_GAME_COOLDOWN_MS - gameElapsed
        : 0;

    const tankState = computeRefilledPaintTank(
      player.paintTank,
      Number(player.paintTankUpdatedAt || 0),
      now
    );

    playerData = {
      deviceId: player.deviceId,
      nickname: player.nickname,
      taps: player.taps,
      coins: player.coins,
      combo: now - Number(player.lastTapAt || 0) <= COMBO_WINDOW_MS ? player.combo : 0,
      bestCombo: player.bestCombo,
      chiselCharges: player.chiselCharges,
      shockwaveCharges: player.shockwaveCharges,
      gems: player.gems ?? 0,
      paintTank: tankState.tank,
      paintTankMax: INK_TANK_MAX,
      paintNextRefillInMs: tankState.nextRefillInMs,
      oddCooldownRemainingMs,
      isRemoved: player.isRemoved,
      toasts,
    };
  }

  const [charityTotalPence, activeStamps] = await Promise.all([
    getCharityTotalPence(),
    getActiveStampsForRound(round.id, round.cellHpB64),
  ]);
  const surgeRemainingMs = Math.max(0, Number(round.surgeEndsAt || 0) - now);
  const secrets = await ensureSecretsOnRound(db, round);
  const lastSecretReveal = parseLastReveal(round.lastSecretRevealJson);

  const base = {
    serverTime: now,
    round: {
      id: round.id,
      status: round.status,
      currentLayer: round.currentLayer,
      version: round.version,
      layerMaxHp: parseJsonSafe<number[]>(round.layerMaxHpJson, [1, 2, 3, 4, 5]),
      coreHp: round.coreHp,
      coreMaxHp: round.coreMaxHp,
      autoBalanceFactor: round.autoBalanceFactor,
      prizeText: round.prizeText || DEFAULT_PRIZE_TEXT,
      charityName: round.charityName,
      surgeRemainingMs,
      surgeByNickname: surgeRemainingMs > 0 ? round.surgeByNickname : null,
      simEnabled: round.simEnabled,
      totalTaps: round.totalTaps,
      prizeDrawStartedAt: Number(round.prizeDrawStartedAt || 0),
      demoSize: parseDemoSize(round.demoSize),
      prizeDraw:
        Number(round.prizeDrawStartedAt || 0) > 0
          ? { startedAt: Number(round.prizeDrawStartedAt), active: true }
          : null,
      winner:
        round.winnerNickname
          ? {
              nickname: round.winnerNickname,
              isMe: Boolean(opts.deviceId && round.winnerDeviceId === opts.deviceId),
              claimCode:
                opts.deviceId && round.winnerDeviceId === opts.deviceId ? round.claimCode : null,
              prizeChoice: round.prizeChoice,
              prizeDelivered: round.prizeDelivered,
              gems: playerData?.gems ?? 0,
            }
          : null,
    },
    secrets: publicSecretsFrom(secrets),
    hiddenSecretCells: hiddenSecretCells(secrets),
    lastSecretReveal,
    sync,
    activeStamps,
    charityTotalPence,
    player: playerData,
    recentTaps: parseJsonSafe<RecentTapEvent[]>(round.recentTapsJson, []).filter(
      (t) => now - Number(t.ts) < 2500
    ),
  };

  if (!opts.isScreen) {
    return base;
  }

  const onlineCutoff = now - 15_000;
  const onlineRows = await db
    .select({
      count: sql<number>`COUNT(*)`,
      simCount: sql<number>`SUM(CASE WHEN ${strataPlayers.isSim} = 1 THEN 1 ELSE 0 END)`,
    })
    .from(strataPlayers)
    .where(
      and(
        eq(strataPlayers.roundId, round.id),
        eq(strataPlayers.isRemoved, false),
        gte(strataPlayers.lastSeenAt, onlineCutoff)
      )
    );

  const topPlayers = await db
    .select({
      deviceId: strataPlayers.deviceId,
      nickname: strataPlayers.nickname,
      taps: strataPlayers.taps,
      isSim: strataPlayers.isSim,
    })
    .from(strataPlayers)
    .where(and(eq(strataPlayers.roundId, round.id), eq(strataPlayers.isRemoved, false)))
    .orderBy(desc(strataPlayers.taps))
    .limit(5);

  const recentEvents = await db
    .select({
      id: strataEvents.id,
      kind: strataEvents.kind,
      message: strataEvents.message,
      actorNickname: strataEvents.actorNickname,
      createdAt: strataEvents.createdAt,
    })
    .from(strataEvents)
    .where(eq(strataEvents.roundId, round.id))
    .orderBy(desc(strataEvents.id))
    .limit(12);

  const fiveSecAgo = new Date(now - 5000);
  const recentDeltas = await db
    .select({ hpChangesJson: strataDeltas.hpChangesJson })
    .from(strataDeltas)
    .where(and(eq(strataDeltas.roundId, round.id), gte(strataDeltas.createdAt, fiveSecAgo)));

  let recentHits = 0;
  for (const d of recentDeltas) {
    recentHits += parseJsonSafe<[number, number][]>(d.hpChangesJson, []).length;
  }
  const tapsPerSecond = Math.round((recentHits / 5) * 10) / 10;

  return {
    ...base,
    screen: {
      onlinePlayers: Math.max(
        Number(onlineRows[0]?.count ?? 0),
        round.simEnabled ? round.simPlayerCount : 0
      ),
      simOnline: round.simEnabled,
      tapsPerSecond,
      topPlayers,
      events: recentEvents,
    },
  };
}

export interface BatchTapInput {
  cellIndex: number;
  ts?: number;
  useChisel?: boolean;
  useShockwave?: boolean;
}

export interface ProcessBatchInput {
  roundId?: number;
  deviceId: string;
  nickname?: string;
  batchId: string;
  sinceVersion?: number;
  taps?: BatchTapInput[];
  drawStrokes?: BatchDrawStrokeInput[];
  eraseOps?: BatchEraseOpInput[];
}

function selectSurgeTargets(cellIndex: number, cellHp: Uint8Array): number[] {
  const wanted = 1 + SURGE_NEIGHBOUR_COUNT;
  const chosen: number[] = [];
  if (cellHp[cellIndex] > 0) chosen.push(cellIndex);
  const cell = getGoldbergCell(cellIndex);
  if (cell) {
    for (const nIdx of cell.neighbours) {
      if (chosen.length >= wanted) break;
      if (cellHp[nIdx] > 0 && !chosen.includes(nIdx)) chosen.push(nIdx);
    }
  }
  if (chosen.length < wanted) {
    for (const c of getNearestCellsInLayer(cellIndex, 8)) {
      if (chosen.length >= wanted) break;
      if (cellHp[c] > 0 && !chosen.includes(c)) chosen.push(c);
    }
  }
  return chosen;
}

function selectShockwaveTargets(cellIndex: number, cellHp: Uint8Array): number[] {
  const chosen = new Set<number>();
  if (cellHp[cellIndex] > 0) chosen.add(cellIndex);

  const cell = getGoldbergCell(cellIndex);
  if (cell) {
    for (const nIdx of cell.neighbours) {
      if (chosen.size >= SHOCKWAVE_BREAK_COUNT) break;
      if (cellHp[nIdx] > 0) chosen.add(nIdx);
    }
  }
  if (chosen.size < SHOCKWAVE_BREAK_COUNT) {
    const nearby = getNearestCellsInLayer(cellIndex, 18);
    for (const c of nearby) {
      if (chosen.size >= SHOCKWAVE_BREAK_COUNT) break;
      if (cellHp[c] > 0) chosen.add(c);
    }
  }
  return Array.from(chosen);
}

/**
 * Process batched taps, targeted power-ups, freehand draw strokes, and own-stroke erasures
 * inside ONE database transaction. Idempotent via (roundId, deviceId, batchId).
 */
export async function processBatch(input: ProcessBatchInput) {
  const db = await requireDb();
  const currentRound = await ensureCurrentRound();
  const now = Date.now();
  await ensurePlayer(currentRound.id, input.deviceId, input.nickname);

  const result = await db.transaction(async (tx) => {
    const playerRows = await tx
      .select()
      .from(strataPlayers)
      .where(
        and(eq(strataPlayers.roundId, currentRound.id), eq(strataPlayers.deviceId, input.deviceId))
      )
      .for("update");

    const player = playerRows[0];
    if (!player) throw new Error("Player missing");
    if (player.isRemoved) {
      return {
        duplicate: false,
        removed: true,
        round: currentRound,
        player,
        toasts: ["Session removed."],
        shockwaveCells: [] as number[],
        brokenLayers: [] as string[],
      };
    }

    try {
      await tx.insert(strataBatches).values({
        roundId: currentRound.id,
        deviceId: input.deviceId,
        batchId: input.batchId.slice(0, 80),
      });
    } catch (err: unknown) {
      const e = err as { code?: string; errno?: number; cause?: { code?: string; errno?: number } };
      const code = e?.code || e?.cause?.code;
      const errno = e?.errno || e?.cause?.errno;
      if (code === "ER_DUP_ENTRY" || errno === 1062) {
        return {
          duplicate: true,
          removed: false,
          round: currentRound,
          player,
          toasts: [] as string[],
          shockwaveCells: [] as number[],
          brokenLayers: [] as string[],
        };
      }
      throw err;
    }

    const [round] = await tx
      .select()
      .from(strataRounds)
      .where(eq(strataRounds.id, currentRound.id))
      .for("update");

    if (!round) throw new Error("Active round missing");

    const cellHp = base64ToUint8(round.cellHpB64);
    const graffiti = base64ToUint8(round.graffitiB64);
    const graffitiOwners = parseJsonSafe<Record<string, string>>(round.graffitiOwnersJson, {});

    let currentLayer = round.currentLayer;
    let coreHp = round.coreHp;
    let status = round.status;
    let layersBrokenCount = round.layersBrokenCount;
    let winnerDeviceId = round.winnerDeviceId;
    let winnerNickname = round.winnerNickname;
    let claimCode = round.claimCode;
    let completedAt = round.completedAt;
    let totalTaps = round.totalTaps;

    let pTaps = player.taps;
    let pTapRem = player.tapCoinRemainder;
    let pCoins = player.coins;
    let pCoinsEarned = player.coinsEarnedTotal;
    let pCombo = player.combo;
    let pBestCombo = player.bestCombo;
    let pLastTapAt = Number(player.lastTapAt || 0);
    let pRateStart = Number(player.rateWindowStart || 0);
    let pRateCount = player.rateWindowTaps;
    let pChisel = player.chiselCharges;
    let pShockwave = player.shockwaveCharges;
    let pGems = player.gems ?? 0;
    const secrets = parseSecrets(round.secretsJson);
    const secretByCell = new Map(secrets.map((s) => [s.cellIndex, s]));
    let lastSecretReveal = parseLastReveal(round.lastSecretRevealJson);
    let prizeDrawStartedAt = Number(round.prizeDrawStartedAt || 0);
    let pSweepEndsAt = Number(player.lastBrushAt || 0);
    const refilledTank = computeRefilledPaintTank(
      player.paintTank,
      Number(player.paintTankUpdatedAt || 0),
      now
    );
    let pPaintTank = refilledTank.tank;
    let pPaintTankUpdatedAt = refilledTank.updatedAt;

    const immediateToasts = parseJsonSafe<string[]>(player.pendingToastsJson, []);
    const hpChangesMap = new Map<number, number>();
    const paintChangesMap = new Map<number, number>();
    const brokenCells: number[] = [];
    const shockwaveCells: number[] = [];
    const brokenLayers: string[] = [];

    const surgeActive = Number(round.surgeEndsAt || 0) > now;
    let stateMutated = false;

    const taps = Array.isArray(input.taps) ? input.taps.slice(0, 24) : [];
    const recentTapAdds: RecentTapEvent[] = [];

    for (let i = 0; i < taps.length; i++) {
      if (status !== "active") break;
      const tap = taps[i];
      const tapTs =
        typeof tap.ts === "number" && Number.isFinite(tap.ts)
          ? Math.max(now - 30_000, Math.min(now, tap.ts))
          : now;

      if (pRateStart === 0 || tapTs - pRateStart >= 1000) {
        pRateStart = tapTs;
        pRateCount = 0;
      }
      const sweepLive = pSweepEndsAt > now;
      const rateCap = sweepLive || tap.useChisel === true ? 40 : MAX_TAPS_PER_SECOND;
      if (pRateCount >= rateCap) {
        continue;
      }
      pRateCount++;

      if (pLastTapAt > 0 && tapTs - pLastTapAt <= COMBO_WINDOW_MS) {
        pCombo += 1;
      } else {
        pCombo = 1;
      }
      if (pCombo > pBestCombo) pBestCombo = pCombo;
      pLastTapAt = tapTs;

      pTaps += 1;
      totalTaps += 1;
      pTapRem += 1;
      if (pTapRem >= TAPS_PER_COIN) {
        const gained = Math.floor(pTapRem / TAPS_PER_COIN);
        pTapRem = pTapRem % TAPS_PER_COIN;
        pCoins += gained;
        pCoinsEarned += gained;
      }

      const milestoneBonus = COMBO_MILESTONES[pCombo];
      if (milestoneBonus) {
        pCoins += milestoneBonus;
        pCoinsEarned += milestoneBonus;
        immediateToasts.push(`x${pCombo} streak, +${milestoneBonus} coins`);
      }

      if (currentLayer < SHELL_LAYERS.length) {
        const layer = SHELL_LAYERS[currentLayer];
        const idx = tap.cellIndex;
        const inLayer = idx >= layer.startIndex && idx < layer.startIndex + layer.cellCount;

        if (inLayer && cellHp[idx] > 0) {
          let targetCells = [idx];
          let instantBreak = false;

          // Targeted power-ups ONLY fire when explicitly armed by the player
          if (pShockwave > 0 && tap.useShockwave === true) {
            pShockwave -= 1;
            targetCells = selectShockwaveTargets(idx, cellHp);
            shockwaveCells.push(...targetCells);
            instantBreak = true;
          } else if (tap.useChisel === true && (pSweepEndsAt > now || pChisel > 0)) {
            if (pSweepEndsAt <= now && pChisel > 0) {
              pChisel -= 1;
              pSweepEndsAt = now + SWEEP_DURATION_MS;
            }
            instantBreak = true;
          } else if (surgeActive) {
            targetCells = selectSurgeTargets(idx, cellHp);
            instantBreak = true;
          }

          for (const cIdx of targetCells) {
            if (cellHp[cIdx] <= 0) continue;
            const secret = secretByCell.get(cIdx);
            if (secret && !secret.broken) {
              const hit = applySecretTap(
                secret,
                { deviceId: player.deviceId, nickname: player.nickname },
                instantBreak,
                now
              );
              if (hit.revealedNow && hit.lastReveal) {
                lastSecretReveal = hit.lastReveal;
                immediateToasts.push("Secret tile");
                await tx.insert(strataEvents).values({
                  roundId: round.id,
                  kind: "secret_reveal",
                  message: `${player.nickname} found a secret`,
                  actorNickname: player.nickname,
                });
              }
              if (hit.gem) {
                pGems += 1;
                immediateToasts.push("Gem collected");
                await tx.insert(strataEvents).values({
                  roundId: round.id,
                  kind: "gem_collected",
                  message: `${player.nickname} found a gem`,
                  actorNickname: player.nickname,
                });
              }
              if (hit.skipHp) {
                stateMutated = true;
                continue;
              }
            }
            const nextHp = instantBreak ? 0 : Math.max(0, cellHp[cIdx] - 1);
            cellHp[cIdx] = nextHp;
            hpChangesMap.set(cIdx, nextHp);
            stateMutated = true;
            recentTapAdds.push({
              cellIndex: cIdx,
              deviceId: player.deviceId,
              nickname: player.nickname,
              colour: playerColourFromId(player.deviceId),
              ts: tapTs,
              isSim: false,
            });

            if (nextHp === 0) {
              brokenCells.push(cIdx);
              if (graffiti[cIdx] !== 0) {
                graffiti[cIdx] = 0;
                delete graffitiOwners[String(cIdx)];
                paintChangesMap.set(cIdx, 0);
              }
            }
          }

          let anyAlive = false;
          for (let k = layer.startIndex; k < layer.startIndex + layer.cellCount; k++) {
            if (cellHp[k] > 0) {
              anyAlive = true;
              break;
            }
          }
          if (!anyAlive) {
            layersBrokenCount++;
            currentLayer = computeCurrentLayer(cellHp, coreHp);
            brokenLayers.push(layer.name);
            immediateToasts.push(`${layer.name} broken`);
            await tx.insert(strataEvents).values({
              roundId: round.id,
              kind: "layer_break",
              message: `${player.nickname} broke ${layer.name}`,
              actorNickname: player.nickname,
            });
          }
        }
      } else if (currentLayer === 5 && coreHp > 0) {
        let coreStep = surgeActive ? 3 : 1;
        if (pShockwave > 0 && tap.useShockwave === true) {
          pShockwave -= 1;
          coreStep = 15;
        } else if (tap.useChisel === true && (pSweepEndsAt > now || pChisel > 0)) {
          if (pSweepEndsAt <= now && pChisel > 0) {
            pChisel -= 1;
            pSweepEndsAt = now + SWEEP_DURATION_MS;
          }
          coreStep = 10;
        }
        coreHp = Math.max(0, coreHp - coreStep);
        stateMutated = true;

        if (coreHp === 0 && status === "active") {
          status = "completed";
          currentLayer = 6;
          completedAt = new Date();
          await tx.insert(strataEvents).values({
            roundId: round.id,
            kind: "core_break",
            message: `${player.nickname} broke the core`,
            actorNickname: player.nickname,
          });
        }
      }
    }

    if (status === "completed" && prizeDrawStartedAt === 0) {
      const ticketRows = await tx
        .select({
          deviceId: strataPlayers.deviceId,
          nickname: strataPlayers.nickname,
          gems: strataPlayers.gems,
          taps: strataPlayers.taps,
          isSim: strataPlayers.isSim,
        })
        .from(strataPlayers)
        .where(and(eq(strataPlayers.roundId, round.id), eq(strataPlayers.isRemoved, false)));
      const selfRow = {
        deviceId: player.deviceId,
        nickname: player.nickname,
        gems: pGems,
        taps: pTaps,
        isSim: player.isSim,
      };
      const merged = ticketRows.map((r) =>
        r.deviceId === player.deviceId ? selfRow : r
      );
      if (!merged.some((r) => r.deviceId === player.deviceId)) merged.push(selfRow);
      const picked = selectPrizeWinnerFromRows(merged);
      if (picked) {
        winnerDeviceId = picked.deviceId;
        winnerNickname = picked.nickname;
        claimCode = generateClaimCode();
        prizeDrawStartedAt = now;
        await tx.insert(strataEvents).values({
          roundId: round.id,
          kind: "prize_winner",
          message: `${picked.nickname} won the prize`,
          actorNickname: picked.nickname,
        });
      }
      stateMutated = true;
    }

    const nextVersionCandidate = round.version + 1;

    // Freehand draw strokes (works on ANY exposed intact tile on ANY shell layer; never breaks tiles)
    const incomingStrokes = Array.isArray(input.drawStrokes) ? input.drawStrokes.slice(0, 32) : [];
    const acceptedStrokes: {
      cellIndex: number;
      colorIndex: number;
      brushSize: DrawBrushSize;
      points: number[];
    }[] = [];
    let sentEmptyTankToast = false;

    for (const s of incomingStrokes) {
      if (status !== "active") break;
      const c = s.cellIndex;
      if (!Number.isInteger(c) || c < 0 || c >= TOTAL_SHELL_CELLS || cellHp[c] <= 0) continue;
      const colorIndex = Math.max(1, Math.min(16, Math.round(Number(s.colorIndex) || 1)));
      const brushSize: DrawBrushSize = s.brushSize === 2 ? 2 : 1;
      if (!Array.isArray(s.points) || s.points.length < 2) continue;

      const cleanPts: number[] = [];
      const limit = Math.min(s.points.length, 160);
      for (let pi = 0; pi + 1 < limit; pi += 2) {
        const x = Math.max(0, Math.min(DRAW_TEX_SIZE - 1, Math.round(Number(s.points[pi]) || 0)));
        const y = Math.max(
          0,
          Math.min(DRAW_TEX_SIZE - 1, Math.round(Number(s.points[pi + 1]) || 0))
        );
        cleanPts.push(x, y);
      }
      if (cleanPts.length < 2) continue;

      const cost = computeStrokeInkCost(cleanPts);
      if (pPaintTank <= 0) {
        if (!sentEmptyTankToast) {
          immediateToasts.push("Ink empty");
          sentEmptyTankToast = true;
        }
        continue;
      }
      if (pPaintTank === INK_TANK_MAX) {
        pPaintTankUpdatedAt = now;
      }
      pPaintTank = Math.max(0, pPaintTank - cost);
      acceptedStrokes.push({ cellIndex: c, colorIndex, brushSize, points: cleanPts });
    }

    if (acceptedStrokes.length > 0) {
      stateMutated = true;
      await tx.insert(strataDrawStrokes).values(
        acceptedStrokes.map((st) => ({
          roundId: round.id,
          version: nextVersionCandidate,
          cellIndex: st.cellIndex,
          deviceId: player.deviceId,
          colorIndex: st.colorIndex,
          brushSize: st.brushSize,
          pointsJson: JSON.stringify(st.points),
          erased: false,
        }))
      );
    }

    // Own-stroke eraser (ALWAYS free, erases ONLY strokes owned by player.deviceId)
    const eraseOps = Array.isArray(input.eraseOps) ? input.eraseOps.slice(0, 32) : [];
    if (eraseOps.length > 0 && status === "active") {
      const targetCellsSet = new Set<number>();
      for (const op of eraseOps) {
        if (Number.isInteger(op.cellIndex) && op.cellIndex >= 0 && op.cellIndex < TOTAL_SHELL_CELLS) {
          targetCellsSet.add(op.cellIndex);
        }
      }
      const targetCells = Array.from(targetCellsSet);
      if (targetCells.length > 0) {
        const ownStrokes = await tx
          .select({
            id: strataDrawStrokes.id,
            cellIndex: strataDrawStrokes.cellIndex,
            brushSize: strataDrawStrokes.brushSize,
            pointsJson: strataDrawStrokes.pointsJson,
          })
          .from(strataDrawStrokes)
          .where(
            and(
              eq(strataDrawStrokes.roundId, round.id),
              eq(strataDrawStrokes.deviceId, player.deviceId),
              eq(strataDrawStrokes.erased, false),
              inArray(strataDrawStrokes.cellIndex, targetCells)
            )
          );

        const eraseIds: number[] = [];
        for (const st of ownStrokes) {
          const pts = parseJsonSafe<number[]>(st.pointsJson, []);
          const strokePad = st.brushSize === 2 ? 12 : 7;
          for (const op of eraseOps) {
            if (op.cellIndex !== st.cellIndex) continue;
            const radius = Math.max(8, Math.min(48, Number(op.radius) || 18)) + strokePad;
            if (strokeHitsPoint(pts, Number(op.x) || 64, Number(op.y) || 64, radius)) {
              eraseIds.push(st.id);
              break;
            }
          }
        }
        if (eraseIds.length > 0) {
          stateMutated = true;
          await tx
            .update(strataDrawStrokes)
            .set({ erased: true, version: nextVersionCandidate })
            .where(inArray(strataDrawStrokes.id, eraseIds));
        }
      }
    }

    // Clear drawings on any tiles broken in this batch
    if (brokenCells.length > 0) {
      await tx
        .update(strataDrawStrokes)
        .set({ erased: true, version: nextVersionCandidate })
        .where(
          and(
            eq(strataDrawStrokes.roundId, round.id),
            eq(strataDrawStrokes.erased, false),
            inArray(strataDrawStrokes.cellIndex, brokenCells)
          )
        );
    }

    const mergedRecentTaps = mergeRecentTaps(round.recentTapsJson, recentTapAdds, now);
    let nextVersion = round.version;
    if (stateMutated) {
      nextVersion = nextVersionCandidate;
      await tx
        .update(strataRounds)
        .set({
          status,
          currentLayer,
          version: nextVersion,
          cellHpB64: uint8ToBase64(cellHp),
          coreHp,
          graffitiB64: uint8ToBase64(graffiti),
          graffitiOwnersJson: JSON.stringify(graffitiOwners),
          layersBrokenCount,
          winnerDeviceId,
          winnerNickname,
          claimCode,
          completedAt,
          totalTaps,
          secretsJson: JSON.stringify(secrets),
          prizeDrawStartedAt,
          lastSecretRevealJson: lastSecretReveal ? JSON.stringify(lastSecretReveal) : null,
          recentTapsJson: mergedRecentTaps,
        })
        .where(eq(strataRounds.id, round.id));

      await tx.insert(strataDeltas).values({
        roundId: round.id,
        version: nextVersion,
        hpChangesJson: JSON.stringify(Array.from(hpChangesMap.entries())),
        paintChangesJson: JSON.stringify(Array.from(paintChangesMap.entries())),
      });

      if (nextVersion % 30 === 0 && nextVersion > 160) {
        await tx
          .delete(strataDeltas)
          .where(
            and(eq(strataDeltas.roundId, round.id), lte(strataDeltas.version, nextVersion - 150))
          );
      }
    } else if (totalTaps !== round.totalTaps) {
      await tx
        .update(strataRounds)
        .set({ totalTaps })
        .where(eq(strataRounds.id, round.id));
    }

    await tx
      .update(strataPlayers)
      .set({
        taps: pTaps,
        tapCoinRemainder: pTapRem,
        coins: Math.max(0, pCoins),
        coinsEarnedTotal: pCoinsEarned,
        combo: pCombo,
        bestCombo: pBestCombo,
        lastTapAt: pLastTapAt,
        rateWindowStart: pRateStart,
        rateWindowTaps: pRateCount,
        chiselCharges: pChisel,
        shockwaveCharges: pShockwave,
        gems: pGems,
        lastBrushAt: pSweepEndsAt,
        paintTank: pPaintTank,
        paintTankUpdatedAt: pPaintTankUpdatedAt,
        pendingToastsJson: "[]",
        lastSeenAt: now,
      })
      .where(eq(strataPlayers.id, player.id));

    const updatedRound: StrataRound = {
      ...round,
      status,
      currentLayer,
      version: nextVersion,
      cellHpB64: uint8ToBase64(cellHp),
      coreHp,
      graffitiB64: uint8ToBase64(graffiti),
      graffitiOwnersJson: JSON.stringify(graffitiOwners),
      layersBrokenCount,
      winnerDeviceId,
      winnerNickname,
      claimCode,
      completedAt,
      totalTaps,
      secretsJson: JSON.stringify(secrets),
      prizeDrawStartedAt,
      lastSecretRevealJson: lastSecretReveal ? JSON.stringify(lastSecretReveal) : null,
      recentTapsJson: mergedRecentTaps,
    };

    const updatedPlayer: StrataPlayer = {
      ...player,
      taps: pTaps,
      tapCoinRemainder: pTapRem,
      coins: Math.max(0, pCoins),
      coinsEarnedTotal: pCoinsEarned,
      combo: pCombo,
      bestCombo: pBestCombo,
      lastTapAt: pLastTapAt,
      chiselCharges: pChisel,
      shockwaveCharges: pShockwave,
      gems: pGems,
      lastBrushAt: pSweepEndsAt,
      paintTank: pPaintTank,
      paintTankUpdatedAt: pPaintTankUpdatedAt,
    };

    return {
      duplicate: false,
      removed: false,
      round: updatedRound,
      player: updatedPlayer,
      toasts: immediateToasts,
      shockwaveCells,
      brokenLayers,
    };
  });

  const effectiveSince =
    input.roundId && input.roundId !== result.round.id ? undefined : input.sinceVersion;
  const [sync, charityTotalPence, activeStamps] = await Promise.all([
    buildSyncPayload(result.round, effectiveSince),
    getCharityTotalPence(),
    getActiveStampsForRound(result.round.id, result.round.cellHpB64),
  ]);
  const surgeRemainingMs = Math.max(0, Number(result.round.surgeEndsAt || 0) - Date.now());
  const tankAfter = computeRefilledPaintTank(
    result.player.paintTank,
    Number(result.player.paintTankUpdatedAt || 0),
    Date.now()
  );

  return {
    ok: true,
    duplicate: result.duplicate,
    removed: result.removed,
    serverTime: Date.now(),
    round: {
      id: result.round.id,
      status: result.round.status,
      currentLayer: result.round.currentLayer,
      version: result.round.version,
      layerMaxHp: parseJsonSafe<number[]>(result.round.layerMaxHpJson, [1, 2, 3, 4, 5]),
      coreHp: result.round.coreHp,
      coreMaxHp: result.round.coreMaxHp,
      autoBalanceFactor: result.round.autoBalanceFactor,
      prizeText: result.round.prizeText || DEFAULT_PRIZE_TEXT,
      charityName: result.round.charityName,
      prizeDrawStartedAt: Number(result.round.prizeDrawStartedAt || 0),
      surgeRemainingMs,
      surgeByNickname: surgeRemainingMs > 0 ? result.round.surgeByNickname : null,
      simEnabled: result.round.simEnabled,
      totalTaps: result.round.totalTaps,
      demoSize: parseDemoSize(result.round.demoSize),
      prizeDraw:
        Number(result.round.prizeDrawStartedAt || 0) > 0
          ? { startedAt: Number(result.round.prizeDrawStartedAt), active: true }
          : null,
      winner:
        result.round.winnerNickname
          ? {
              nickname: result.round.winnerNickname,
              isMe: result.round.winnerDeviceId === input.deviceId,
              claimCode:
                result.round.winnerDeviceId === input.deviceId ? result.round.claimCode : null,
              prizeChoice: result.round.prizeChoice,
              prizeDelivered: result.round.prizeDelivered,
              gems: result.player.gems ?? 0,
            }
          : null,
    },
    secrets: publicSecretsFrom(parseSecrets(result.round.secretsJson)),
    hiddenSecretCells: hiddenSecretCells(parseSecrets(result.round.secretsJson)),
    lastSecretReveal: parseLastReveal(result.round.lastSecretRevealJson),
    sync,
    activeStamps,
    charityTotalPence,
    player: {
      deviceId: result.player.deviceId,
      nickname: result.player.nickname,
      taps: result.player.taps,
      coins: result.player.coins,
      combo: result.player.combo,
      bestCombo: result.player.bestCombo,
      chiselCharges: result.player.chiselCharges,
      shockwaveCharges: result.player.shockwaveCharges,
      gems: result.player.gems ?? 0,
      paintTank: tankAfter.tank,
      paintTankMax: INK_TANK_MAX,
      paintNextRefillInMs: tankAfter.nextRefillInMs,
      isRemoved: result.player.isRemoved,
      toasts: result.toasts,
    },
    shockwaveCells: result.shockwaveCells,
    brokenLayers: result.brokenLayers,
    recentTaps: parseJsonSafe<RecentTapEvent[]>(result.round.recentTapsJson, []),
  };
}

export async function updateNickname(deviceId: string, rawNickname: string) {
  const check = sanitiseNickname(rawNickname);
  if (!check.ok) {
    return { ok: false, error: check.reason || "Invalid nickname." };
  }
  const db = await requireDb();
  const round = await ensureCurrentRound();
  const player = await ensurePlayer(round.id, deviceId);
  await db
    .update(strataPlayers)
    .set({ nickname: check.value })
    .where(eq(strataPlayers.id, player.id));
  return { ok: true, nickname: check.value };
}

export async function reportNickname(
  reporterDeviceId: string,
  reportedDeviceId: string,
  reason = ""
) {
  const db = await requireDb();
  const round = await ensureCurrentRound();
  const targetRows = await db
    .select()
    .from(strataPlayers)
    .where(and(eq(strataPlayers.roundId, round.id), eq(strataPlayers.deviceId, reportedDeviceId)))
    .limit(1);

  if (targetRows.length === 0) {
    return { ok: false, error: "Player not found." };
  }

  await db.insert(strataReports).values({
    roundId: round.id,
    reportedDeviceId,
    reportedNickname: targetRows[0].nickname,
    reporterDeviceId,
    reason: reason.trim().slice(0, 160),
    status: "open",
  });

  return { ok: true };
}

export async function setWinnerPrizeChoice(
  deviceId: string,
  choice: "keep" | "charity" | "split"
) {
  const db = await requireDb();
  const round = await ensureCurrentRound();
  if (round.status !== "completed" || round.winnerDeviceId !== deviceId) {
    return { ok: false, error: "Only the winner can choose." };
  }
  await db
    .update(strataRounds)
    .set({ prizeChoice: choice })
    .where(eq(strataRounds.id, round.id));
  return { ok: true, prizeChoice: choice };
}

export async function buyPowerUp(
  deviceId: string,
  powerupId: PowerUpDef["id"],
  method: "coins" | "demo_paid"
) {
  const db = await requireDb();
  const def = POWERUP_MAP[powerupId];
  if (!def) return { ok: false, error: "Unknown tool." };
  const currentRound = await ensureCurrentRound();
  const now = Date.now();

  let paymentRes = null as Awaited<ReturnType<typeof paymentAdapter.charge>> | null;
  if (method === "demo_paid") {
    paymentRes = await paymentAdapter.charge({
      roundId: currentRound.id,
      deviceId,
      powerupId,
    });
    if (!paymentRes.ok) return { ok: false, error: "Payment failed." };
  }

  return db.transaction(async (tx) => {
    const [round] = await tx
      .select()
      .from(strataRounds)
      .where(eq(strataRounds.id, currentRound.id))
      .for("update");

    let pRows = await tx
      .select()
      .from(strataPlayers)
      .where(and(eq(strataPlayers.roundId, round.id), eq(strataPlayers.deviceId, deviceId)))
      .for("update");

    if (pRows.length === 0) {
      await tx.insert(strataPlayers).values({
        roundId: round.id,
        deviceId,
        nickname: generateFriendlyNickname(),
        paintTank: INK_TANK_MAX,
        paintTankUpdatedAt: now,
        pendingToastsJson: "[]",
        lastSeenAt: now,
      });
      pRows = await tx
        .select()
        .from(strataPlayers)
        .where(and(eq(strataPlayers.roundId, round.id), eq(strataPlayers.deviceId, deviceId)))
        .for("update");
    }

    const player = pRows[0];
    let coins = player.coins;
    let chiselCharges = player.chiselCharges;
    let shockwaveCharges = player.shockwaveCharges;

    if (method === "coins") {
      if (coins < def.coinCost) {
        return { ok: false, error: "Not enough coins." };
      }
      coins = Math.max(0, coins - def.coinCost);
    }

    if (powerupId === "chisel") {
      chiselCharges += CHISEL_CHARGES_PER_BUY;
    } else if (powerupId === "shockwave") {
      shockwaveCharges += 1;
    } else if (powerupId === "surge") {
      const baseEnd = Math.max(now, Number(round.surgeEndsAt || 0));
      const nextEnd = baseEnd + SURGE_DURATION_MS;
      await tx
        .update(strataRounds)
        .set({
          surgeEndsAt: nextEnd,
          surgeByNickname: player.nickname,
        })
        .where(eq(strataRounds.id, round.id));

      await tx.insert(strataEvents).values({
        roundId: round.id,
        kind: "surge",
        message: `Surge by ${player.nickname}`,
        actorNickname: player.nickname,
      });
    }

    await tx
      .update(strataPlayers)
      .set({
        coins,
        chiselCharges,
        shockwaveCharges,
        lastSeenAt: now,
      })
      .where(eq(strataPlayers.id, player.id));

    await tx.insert(strataPurchases).values({
      roundId: round.id,
      deviceId: player.deviceId,
      nickname: player.nickname,
      powerupId,
      paymentMethod: method,
      coinsSpent: method === "coins" ? def.coinCost : 0,
      paidPence: paymentRes ? paymentRes.paidPence : 0,
      charityPence:
        method === "coins"
          ? COIN_SPONSOR_MATCH_PENCE
          : paymentRes
          ? paymentRes.charityPence
          : 0,
      charitySource: method === "coins" ? SPONSOR_MATCH_LABEL : "Demo payment",
      providerRef: paymentRes ? paymentRes.providerRef : null,
    });

    const totalCharityRows = await tx
      .select({ total: sql<number>`COALESCE(SUM(${strataPurchases.charityPence}), 0)` })
      .from(strataPurchases);

    return {
      ok: true,
      coins,
      chiselCharges,
      shockwaveCharges,
      charityTotalPence: Number(totalCharityRows[0]?.total ?? 0),
      surgeRemainingMs:
        powerupId === "surge"
          ? Math.max(0, Math.max(now, Number(round.surgeEndsAt || 0)) + SURGE_DURATION_MS - now)
          : Math.max(0, Number(round.surgeEndsAt || 0) - now),
    };
  });
}

// ============================================================================
// EARN: 4 RANDOM QUICK MINI-GAMES (different each time, ~15s, +30 coins)
// ============================================================================

const COLOUR_CLASH_OPTIONS = [
  { name: "Red", hex: "#ef4444" },
  { name: "Blue", hex: "#3b82f6" },
  { name: "Green", hex: "#22c55e" },
  { name: "Yellow", hex: "#facc15" },
] as const;

function pickNextMiniGame(lastType: string | null | undefined): MiniGameType {
  const pool = MINI_GAME_TYPES.filter((t) => t !== lastType);
  return pool[Math.floor(Math.random() * pool.length)] ?? "colour_clash";
}

function buildQuickMathsQuestion(): { prompt: string; answer: number; options: number[] } {
  const op = Math.floor(Math.random() * 3);
  let prompt = "";
  let answer = 0;
  if (op === 0) {
    const a = 7 + Math.floor(Math.random() * 24);
    const b = 6 + Math.floor(Math.random() * 19);
    answer = a + b;
    prompt = `${a} + ${b}`;
  } else if (op === 1) {
    const a = 18 + Math.floor(Math.random() * 28);
    const b = 5 + Math.floor(Math.random() * (a - 6));
    answer = a - b;
    prompt = `${a} - ${b}`;
  } else {
    const a = 3 + Math.floor(Math.random() * 7);
    const b = 3 + Math.floor(Math.random() * 7);
    answer = a * b;
    prompt = `${a} × ${b}`;
  }

  const opts = new Set<number>([answer]);
  const deltas = [-6, -4, -3, -2, -1, 1, 2, 3, 4, 5, 6, 8];
  while (opts.size < 4) {
    const d = deltas[Math.floor(Math.random() * deltas.length)];
    const candidate = answer + d;
    if (candidate > 0 && candidate !== answer) opts.add(candidate);
  }
  const shuffled = Array.from(opts).sort(() => Math.random() - 0.5);
  return { prompt, answer, options: shuffled };
}

export async function startQuickGame(deviceId: string) {
  const db = await requireDb();
  const round = await ensureCurrentRound();
  const player = await ensurePlayer(round.id, deviceId);
  const now = Date.now();

  const elapsed = now - Number(player.lastOddOneOutAt || 0);
  if (player.lastOddOneOutAt && elapsed < MINI_GAME_COOLDOWN_MS) {
    return {
      ok: false,
      cooldownRemainingMs: MINI_GAME_COOLDOWN_MS - elapsed,
      error: "Wait a moment before the next game.",
    };
  }

  const gameType = pickNextMiniGame(player.lastGameType);
  const token = crypto.randomBytes(16).toString("hex");

  let solutionPayload: unknown;
  let clientChallenge: Record<string, unknown>;

  if (gameType === "colour_clash") {
    const answers: number[] = [];
    const items: { word: string; inkHex: string }[] = [];
    for (let i = 0; i < 5; i++) {
      const wordIdx = Math.floor(Math.random() * 4);
      let inkIdx = Math.floor(Math.random() * 4);
      if (inkIdx === wordIdx) inkIdx = (inkIdx + 1 + Math.floor(Math.random() * 3)) % 4;
      answers.push(inkIdx);
      items.push({
        word: COLOUR_CLASH_OPTIONS[wordIdx].name,
        inkHex: COLOUR_CLASH_OPTIONS[inkIdx].hex,
      });
    }
    solutionPayload = { answers };
    clientChallenge = {
      title: "Colour Clash",
      timeLimitSec: 16,
      options: COLOUR_CLASH_OPTIONS,
      items,
    };
  } else if (gameType === "quick_maths") {
    const questions = [
      buildQuickMathsQuestion(),
      buildQuickMathsQuestion(),
      buildQuickMathsQuestion(),
    ];
    solutionPayload = { answers: questions.map((q) => q.answer) };
    clientChallenge = {
      title: "Quick Maths",
      timeLimitSec: 16,
      questions: questions.map((q) => ({ prompt: q.prompt, options: q.options })),
    };
  } else if (gameType === "pattern") {
    const sequence: number[] = [];
    for (let i = 0; i < 4; i++) {
      let next = Math.floor(Math.random() * 9);
      if (i > 0 && next === sequence[i - 1]) {
        next = (next + 1 + Math.floor(Math.random() * 8)) % 9;
      }
      sequence.push(next);
    }
    solutionPayload = { sequence };
    clientChallenge = {
      title: "Pattern",
      timeLimitSec: 15,
      gridSize: 9,
      sequence,
    };
  } else {
    // reaction: 3 sphere flashes
    const delaysMs = [
      1400 + Math.floor(Math.random() * 1400),
      1100 + Math.floor(Math.random() * 1300),
      1100 + Math.floor(Math.random() * 1300),
    ];
    const minTotalWaitMs = delaysMs.reduce((a, b) => a + b, 0);
    solutionPayload = { delaysMs, minTotalWaitMs };
    clientChallenge = {
      title: "Reaction",
      timeLimitSec: 16,
      delaysMs,
      maxReactionMs: 900,
    };
  }

  await db.insert(strataOddAttempts).values({
    token,
    roundId: round.id,
    deviceId,
    gameType,
    answersJson: JSON.stringify(solutionPayload),
    completed: false,
    createdAt: now,
  });

  await db
    .update(strataPlayers)
    .set({ lastGameType: gameType })
    .where(eq(strataPlayers.id, player.id));

  return {
    ok: true,
    attemptToken: token,
    gameType,
    rewardCoins: MINI_GAME_REWARD_COINS,
    challenge: clientChallenge,
  };
}

export async function submitQuickGame(
  deviceId: string,
  attemptToken: string,
  submission: { picks?: (number | null)[]; reactionTimesMs?: number[] }
) {
  const db = await requireDb();
  const now = Date.now();

  return db.transaction(async (tx) => {
    const [attempt] = await tx
      .select()
      .from(strataOddAttempts)
      .where(eq(strataOddAttempts.token, attemptToken))
      .for("update");

    if (!attempt || attempt.deviceId !== deviceId) {
      return { ok: false, error: "Game not found." };
    }
    if (attempt.completed) {
      return { ok: false, error: "Already scored." };
    }

    const solution = parseJsonSafe<Record<string, unknown>>(attempt.answersJson, {});
    const picks = Array.isArray(submission.picks) ? submission.picks : [];
    const reactions = Array.isArray(submission.reactionTimesMs) ? submission.reactionTimesMs : [];

    let won = false;
    let score = 0;
    let total = 0;

    if (attempt.gameType === "colour_clash") {
      const answers = Array.isArray(solution.answers) ? (solution.answers as number[]) : [];
      total = answers.length;
      for (let i = 0; i < total; i++) {
        if (picks[i] === answers[i]) score++;
      }
      won = total > 0 && score >= Math.max(4, total - 1);
    } else if (attempt.gameType === "quick_maths") {
      const answers = Array.isArray(solution.answers) ? (solution.answers as number[]) : [];
      total = answers.length;
      for (let i = 0; i < total; i++) {
        if (picks[i] === answers[i]) score++;
      }
      won = total > 0 && score === total;
    } else if (attempt.gameType === "pattern") {
      const seq = Array.isArray(solution.sequence) ? (solution.sequence as number[]) : [];
      total = seq.length;
      for (let i = 0; i < total; i++) {
        if (picks[i] === seq[i]) score++;
      }
      won = total > 0 && score === total;
    } else if (attempt.gameType === "reaction") {
      const delays = Array.isArray(solution.delaysMs) ? (solution.delaysMs as number[]) : [];
      const minTotalWaitMs = Number(solution.minTotalWaitMs || 3000);
      total = delays.length;
      for (let i = 0; i < total; i++) {
        const rt = Number(reactions[i]);
        if (Number.isFinite(rt) && rt >= 50 && rt <= 950) score++;
      }
      const elapsed = now - Number(attempt.createdAt || 0);
      won = total > 0 && score === total && elapsed >= Math.max(1000, minTotalWaitMs - 750);
    }

    const [player] = await tx
      .select()
      .from(strataPlayers)
      .where(and(eq(strataPlayers.roundId, attempt.roundId), eq(strataPlayers.deviceId, deviceId)))
      .for("update");

    if (!player) return { ok: false, error: "Player missing." };

    const coinsAwarded = won ? MINI_GAME_REWARD_COINS : 0;

    await tx
      .update(strataOddAttempts)
      .set({ completed: true })
      .where(eq(strataOddAttempts.id, attempt.id));

    await tx
      .update(strataPlayers)
      .set({
        coins: player.coins + coinsAwarded,
        coinsEarnedTotal: player.coinsEarnedTotal + coinsAwarded,
        lastOddOneOutAt: now,
      })
      .where(eq(strataPlayers.id, player.id));

    return {
      ok: true,
      won,
      gameType: attempt.gameType as MiniGameType,
      score,
      total,
      coinsAwarded,
      newCoins: player.coins + coinsAwarded,
      cooldownMs: MINI_GAME_COOLDOWN_MS,
    };
  });
}

export async function claimCheckIn(deviceId: string) {
  const db = await requireDb();
  const round = await ensureCurrentRound();
  const player = await ensurePlayer(round.id, deviceId);
  const now = Date.now();

  return db.transaction(async (tx) => {
    const recent = await tx
      .select()
      .from(strataKindHonours)
      .where(
        and(
          eq(strataKindHonours.deviceId, deviceId),
          gt(strataKindHonours.claimedAt, now - CHECK_IN_COOLDOWN_MS)
        )
      )
      .limit(1);

    if (recent.length > 0) {
      const remaining = CHECK_IN_COOLDOWN_MS - (now - Number(recent[0].claimedAt));
      return {
        ok: false,
        error: "Wait a moment.",
        cooldownRemainingMs: Math.max(0, remaining),
      };
    }

    await tx.insert(strataKindHonours).values({
      roundId: round.id,
      deviceId,
      claimedAt: now,
    });

    const nextCoins = player.coins + CHECK_IN_REWARD_COINS;
    await tx
      .update(strataPlayers)
      .set({
        coins: nextCoins,
        coinsEarnedTotal: player.coinsEarnedTotal + CHECK_IN_REWARD_COINS,
        lastSeenAt: now,
      })
      .where(eq(strataPlayers.id, player.id));

    return {
      ok: true,
      coinsAwarded: CHECK_IN_REWARD_COINS,
      coins: nextCoins,
      cooldownMs: CHECK_IN_COOLDOWN_MS,
    };
  });
}

// ============================================================================
// EARN: SHAR LINK (+50 COINS EACH)
// ============================================================================

export async function createKindLink(deviceId: string) {
  const db = await requireDb();
  const round = await ensureCurrentRound();
  const player = await ensurePlayer(round.id, deviceId);

  const token = crypto.randomBytes(6).toString("base64url");
  await db.insert(strataKindLinks).values({
    token,
    roundId: round.id,
    senderDeviceId: player.deviceId,
    senderNickname: player.nickname,
    promptText: "Play Shar",
  });

  return {
    ok: true,
    token,
    shareMessage: "Play Shar with me:",
  };
}

export async function getKindLinkInfo(token: string) {
  const db = await requireDb();
  const rows = await db
    .select()
    .from(strataKindLinks)
    .where(eq(strataKindLinks.token, token))
    .limit(1);

  if (rows.length === 0) return null;
  const link = rows[0];
  return {
    token: link.token,
    senderNickname: link.senderNickname,
  };
}

export async function claimKindLink(token: string, claimerDeviceId: string) {
  const db = await requireDb();
  const now = Date.now();
  const oneHourAgo = now - 60 * 60 * 1000;

  return db.transaction(async (tx) => {
    const linkRows = await tx
      .select()
      .from(strataKindLinks)
      .where(eq(strataKindLinks.token, token))
      .limit(1);

    if (linkRows.length === 0) {
      return { ok: false, error: "Link not found." };
    }
    const link = linkRows[0];

    if (link.senderDeviceId === claimerDeviceId) {
      return {
        ok: false,
        selfOpen: true,
        error: "Send this link to a friend.",
      };
    }

    const existingClaim = await tx
      .select()
      .from(strataKindClaims)
      .where(
        and(
          eq(strataKindClaims.token, token),
          eq(strataKindClaims.claimerDeviceId, claimerDeviceId)
        )
      )
      .limit(1);

    if (existingClaim.length > 0) {
      return {
        ok: true,
        alreadyClaimed: true,
        friendCoins: 0,
        senderCredited: false,
        message: "Already claimed.",
      };
    }

    const senderHourRows = await tx
      .select({ cnt: sql<number>`COUNT(*)` })
      .from(strataKindClaims)
      .where(
        and(
          eq(strataKindClaims.senderDeviceId, link.senderDeviceId),
          gte(strataKindClaims.claimedAt, oneHourAgo)
        )
      );
    const senderClaimsLastHour = Number(senderHourRows[0]?.cnt ?? 0);

    await tx.insert(strataKindClaims).values({
      token,
      senderDeviceId: link.senderDeviceId,
      claimerDeviceId,
      claimedAt: now,
    });

    const activeRounds = await tx
      .select()
      .from(strataRounds)
      .where(eq(strataRounds.isCurrent, true))
      .orderBy(desc(strataRounds.id))
      .limit(1);
    const activeRoundId = activeRounds[0]?.id ?? link.roundId;

    const friendRows = await tx
      .select()
      .from(strataPlayers)
      .where(
        and(
          eq(strataPlayers.roundId, activeRoundId),
          eq(strataPlayers.deviceId, claimerDeviceId)
        )
      )
      .for("update");

    if (friendRows.length === 0) {
      await tx.insert(strataPlayers).values({
        roundId: activeRoundId,
        deviceId: claimerDeviceId,
        nickname: generateFriendlyNickname(),
        coins: SHAR_LINK_REWARD_COINS,
        coinsEarnedTotal: SHAR_LINK_REWARD_COINS,
        paintTank: INK_TANK_MAX,
        paintTankUpdatedAt: now,
        pendingToastsJson: JSON.stringify([`+${SHAR_LINK_REWARD_COINS} coins`]),
        lastSeenAt: now,
      });
    } else {
      await tx
        .update(strataPlayers)
        .set({
          coins: friendRows[0].coins + SHAR_LINK_REWARD_COINS,
          coinsEarnedTotal: friendRows[0].coinsEarnedTotal + SHAR_LINK_REWARD_COINS,
        })
        .where(eq(strataPlayers.id, friendRows[0].id));
    }

    let senderCredited = false;
    if (senderClaimsLastHour < KIND_LINK_MAX_PER_HOUR) {
      const senderRows = await tx
        .select()
        .from(strataPlayers)
        .where(
          and(
            eq(strataPlayers.roundId, activeRoundId),
            eq(strataPlayers.deviceId, link.senderDeviceId)
          )
        )
        .for("update");

      if (senderRows.length > 0) {
        const toasts = parseJsonSafe<string[]>(senderRows[0].pendingToastsJson, []);
        toasts.push(`Shar link opened, +${SHAR_LINK_REWARD_COINS} coins`);
        await tx
          .update(strataPlayers)
          .set({
            coins: senderRows[0].coins + SHAR_LINK_REWARD_COINS,
            coinsEarnedTotal: senderRows[0].coinsEarnedTotal + SHAR_LINK_REWARD_COINS,
            pendingToastsJson: JSON.stringify(toasts.slice(-8)),
          })
          .where(eq(strataPlayers.id, senderRows[0].id));
        senderCredited = true;
      }
    }

    return {
      ok: true,
      alreadyClaimed: false,
      friendCoins: SHAR_LINK_REWARD_COINS,
      senderCredited,
      message: `+${SHAR_LINK_REWARD_COINS} coins added.`,
    };
  });
}

// ============================================================================
// INK TANK REFILL (15 COINS)
// ============================================================================

export async function refillPaintTank(deviceId: string) {
  const db = await requireDb();
  const currentRound = await ensureCurrentRound();
  const now = Date.now();

  return db.transaction(async (tx) => {
    let pRows = await tx
      .select()
      .from(strataPlayers)
      .where(and(eq(strataPlayers.roundId, currentRound.id), eq(strataPlayers.deviceId, deviceId)))
      .for("update");

    if (pRows.length === 0) {
      await tx.insert(strataPlayers).values({
        roundId: currentRound.id,
        deviceId,
        nickname: generateFriendlyNickname(),
        paintTank: INK_TANK_MAX,
        paintTankUpdatedAt: now,
        pendingToastsJson: "[]",
        lastSeenAt: now,
      });
      pRows = await tx
        .select()
        .from(strataPlayers)
        .where(and(eq(strataPlayers.roundId, currentRound.id), eq(strataPlayers.deviceId, deviceId)))
        .for("update");
    }

    const player = pRows[0];
    if (player.coins < PAINT_REFILL_COIN_COST) {
      return { ok: false, error: `Need ${PAINT_REFILL_COIN_COST} coins.` };
    }

    const nextCoins = player.coins - PAINT_REFILL_COIN_COST;
    await tx
      .update(strataPlayers)
      .set({
        coins: nextCoins,
        paintTank: INK_TANK_MAX,
        paintTankUpdatedAt: now,
        lastSeenAt: now,
      })
      .where(eq(strataPlayers.id, player.id));

    await tx.insert(strataPurchases).values({
      roundId: currentRound.id,
      deviceId: player.deviceId,
      nickname: player.nickname,
      powerupId: "paint_refill",
      paymentMethod: "coins",
      coinsSpent: PAINT_REFILL_COIN_COST,
      paidPence: 0,
      charityPence: COIN_SPONSOR_MATCH_PENCE,
      charitySource: SPONSOR_MATCH_LABEL,
      providerRef: null,
    });

    const totalCharityRows = await tx
      .select({ total: sql<number>`COALESCE(SUM(${strataPurchases.charityPence}), 0)` })
      .from(strataPurchases);

    return {
      ok: true,
      coins: nextCoins,
      paintTank: INK_TANK_MAX,
      paintTankMax: INK_TANK_MAX,
      paintNextRefillInMs: 0,
      charityTotalPence: Number(totalCharityRows[0]?.total ?? 0),
    };
  });
}

// ============================================================================
// INSTANT SINGLE-TILE IMAGE STAMPS (NO APPROVAL, ANY EXPOSED LAYER)
// ============================================================================

export async function submitStamp(opts: {
  deviceId: string;
  centerCellIndex: number;
  previewDataUrl: string;
  method?: "coins" | "demo_paid";
}) {
  const db = await requireDb();
  const round = await ensureCurrentRound();
  if (round.status !== "active") {
    return { ok: false, error: "Round not active." };
  }

  if (!/^data:image\/(png|jpeg|jpg);base64,/i.test(opts.previewDataUrl)) {
    return { ok: false, error: "Use a PNG or JPEG image." };
  }
  const b64Part = opts.previewDataUrl.split(",")[1] || "";
  const imgBuf = Buffer.from(b64Part, "base64");
  if (imgBuf.length === 0 || imgBuf.length > 200 * 1024) {
    return { ok: false, error: "Image must be under 200 KB." };
  }

  let imgW = 0;
  let imgH = 0;
  if (
    imgBuf.length >= 24 &&
    imgBuf[0] === 0x89 &&
    imgBuf[1] === 0x50 &&
    imgBuf[2] === 0x4e &&
    imgBuf[3] === 0x47
  ) {
    imgW = imgBuf.readUInt32BE(16);
    imgH = imgBuf.readUInt32BE(20);
  } else if (imgBuf.length >= 4 && imgBuf[0] === 0xff && imgBuf[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < imgBuf.length) {
      if (imgBuf[offset] !== 0xff) {
        offset++;
        continue;
      }
      const marker = imgBuf[offset + 1];
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        imgH = imgBuf.readUInt16BE(offset + 5);
        imgW = imgBuf.readUInt16BE(offset + 7);
        break;
      }
      const segLen = imgBuf.readUInt16BE(offset + 2);
      if (segLen < 2) break;
      offset += 2 + segLen;
    }
  }
  if (imgW > 512 || imgH > 512) {
    return { ok: false, error: "Image must be 512 px or smaller." };
  }

  const player = await ensurePlayer(round.id, opts.deviceId);
  if (player.isRemoved) {
    return { ok: false, error: "Session not active." };
  }

  const targetCell = opts.centerCellIndex;
  const method: "coins" | "demo_paid" = opts.method === "demo_paid" ? "demo_paid" : "coins";
  const now = Date.now();

  return db.transaction(async (tx) => {
    const [lockedRound] = await tx
      .select()
      .from(strataRounds)
      .where(eq(strataRounds.id, round.id))
      .for("update");

    const cellHp = base64ToUint8(lockedRound.cellHpB64);
    if (
      !Number.isInteger(targetCell) ||
      targetCell < 0 ||
      targetCell >= TOTAL_SHELL_CELLS ||
      cellHp[targetCell] <= 0
    ) {
      return { ok: false, error: "Tap an intact tile." };
    }

    const tileLayer = getLayerForCell(targetCell);

    const [pRow] = await tx
      .select()
      .from(strataPlayers)
      .where(and(eq(strataPlayers.roundId, round.id), eq(strataPlayers.deviceId, player.deviceId)))
      .for("update");

    if (!pRow) return { ok: false, error: "Player missing." };

    let paymentRes = null as Awaited<ReturnType<typeof paymentAdapter.charge>> | null;
    if (method === "demo_paid") {
      paymentRes = await paymentAdapter.charge({
        roundId: round.id,
        deviceId: player.deviceId,
        powerupId: "stamp",
      });
      if (!paymentRes.ok) {
        return { ok: false, error: "Payment failed." };
      }
    }

    let coins = pRow.coins;
    if (method === "coins") {
      if (coins < STAMP_COIN_COST) {
        return { ok: false, error: `Need ${STAMP_COIN_COST} coins.` };
      }
      coins -= STAMP_COIN_COST;
      await tx
        .update(strataPlayers)
        .set({ coins, lastSeenAt: now })
        .where(eq(strataPlayers.id, pRow.id));
    }

    await tx.insert(strataPurchases).values({
      roundId: round.id,
      deviceId: pRow.deviceId,
      nickname: pRow.nickname,
      powerupId: "stamp",
      paymentMethod: method,
      coinsSpent: method === "coins" ? STAMP_COIN_COST : 0,
      paidPence: paymentRes ? paymentRes.paidPence : 0,
      charityPence:
        method === "coins"
          ? COIN_SPONSOR_MATCH_PENCE
          : paymentRes
          ? paymentRes.charityPence
          : 0,
      charitySource: method === "coins" ? SPONSOR_MATCH_LABEL : "Demo payment",
      providerRef: paymentRes ? paymentRes.providerRef : null,
    });

    const [ins] = await tx
      .insert(strataStamps)
      .values({
        roundId: round.id,
        deviceId: pRow.deviceId,
        nickname: pRow.nickname,
        centerCellIndex: targetCell,
        layerIndex: tileLayer.index,
        quantisedCellsJson: "[]",
        previewDataUrl: opts.previewDataUrl,
        paymentMethod: method,
        coinsSpent: method === "coins" ? STAMP_COIN_COST : 0,
        paidPence: paymentRes ? paymentRes.paidPence : 0,
        status: "approved",
        resolvedAt: new Date(),
      })
      .$returningId();

    const nextVersion = lockedRound.version + 1;
    await tx
      .update(strataRounds)
      .set({ version: nextVersion })
      .where(eq(strataRounds.id, lockedRound.id));

    await tx.insert(strataDeltas).values({
      roundId: lockedRound.id,
      version: nextVersion,
      hpChangesJson: "[]",
      paintChangesJson: "[]",
    });

    await tx.insert(strataEvents).values({
      roundId: lockedRound.id,
      kind: "paint",
      message: `${pRow.nickname} stamped ${tileLayer.name}`,
      actorNickname: pRow.nickname,
    });

    const totalCharityRows = await tx
      .select({ total: sql<number>`COALESCE(SUM(${strataPurchases.charityPence}), 0)` })
      .from(strataPurchases);

    return {
      ok: true,
      stampId: ins.id,
      status: "approved" as const,
      stamp: {
        id: ins.id,
        cellIndex: targetCell,
        layerIndex: tileLayer.index,
        nickname: pRow.nickname,
        imageUrl: `/api/strata/stamps/${ins.id}/image`,
      },
      coins,
      charityTotalPence: Number(totalCharityRows[0]?.total ?? 0),
    };
  });
}

// ============================================================================
// HOST OPERATIONS
// ============================================================================

export async function hostCreateNewRound(opts: {
  expectedPlayers: number;
  targetMinutes: number;
  startInWaiting?: boolean;
  prizeText?: string;
  charityName?: string;
  useDemoDefault1x?: boolean;
  demoSize?: DemoSize;
  simEnabled?: boolean;
  simPlayerCount?: number;
  simTapRate?: number;
}) {
  const db = await requireDb();
  const prev = await ensureCurrentRound();
  const demoSize = parseDemoSize(opts.demoSize ?? prev.demoSize);

  const bal = opts.useDemoDefault1x
    ? computeDemoDefaultBalance()
    : computeAutoBalance(opts.expectedPlayers, opts.targetMinutes);

  const preset = DEMO_SIZE_PRESETS[demoSize];
  const cellHp = createDemoSizedCellHp(demoSize, bal.layerMaxHp);
  const graffiti = createEmptyGraffiti();
  const memeUrls = await listMemePoolUrls(db);
  const secrets = pickSecretTiles(memeUrls);
  const prizeText = (opts.prizeText ?? prev.prizeText ?? DEFAULT_PRIZE_TEXT).slice(0, 240);
  const coreMaxHp = demoSize === "full" ? bal.coreMaxHp : preset.coreMaxHp;
  const simPlayerCount =
    opts.simPlayerCount !== undefined
      ? Math.max(0, Math.min(30, Math.round(opts.simPlayerCount)))
      : Math.max(0, Math.min(30, prev.simPlayerCount));
  const simTapRate =
    opts.simTapRate !== undefined
      ? Math.max(0.2, Math.min(8, Number(opts.simTapRate)))
      : prev.simTapRate;
  const simEnabled =
    opts.simEnabled !== undefined ? Boolean(opts.simEnabled) && simPlayerCount > 0 : prev.simEnabled && simPlayerCount > 0;

  await db
    .update(strataRounds)
    .set({ isCurrent: false })
    .where(eq(strataRounds.isCurrent, true));

  const [inserted] = await db
    .insert(strataRounds)
    .values({
      isCurrent: true,
      status: opts.startInWaiting ? "waiting" : "active",
      expectedPlayers: bal.expectedPlayers,
      targetMinutes: bal.targetMinutes,
      autoBalanceFactor: bal.factor,
      currentLayer: 0,
      version: 1,
      cellHpB64: uint8ToBase64(cellHp),
      layerMaxHpJson: JSON.stringify(bal.layerMaxHp),
      coreHp: coreMaxHp,
      coreMaxHp: coreMaxHp,
      graffitiB64: uint8ToBase64(graffiti),
      graffitiOwnersJson: "{}",
      prizeText,
      charityName: (opts.charityName ?? prev.charityName).slice(0, 160),
      secretsJson: JSON.stringify(secrets),
      demoSize,
      simEnabled,
      simPlayerCount,
      simTapRate,
      prizeDrawStartedAt: 0,
      recentTapsJson: "[]",
    })
    .$returningId();

  await db.insert(strataEvents).values({
    roundId: inserted.id,
    kind: "round_start",
    message: opts.startInWaiting ? "Waiting to start." : "New round started.",
    actorNickname: null,
  });

  return { ok: true, roundId: inserted.id, balance: bal, demoSize };
}

export async function hostSetRoundStatus(status: "active" | "paused" | "waiting") {
  const db = await requireDb();
  const round = await ensureCurrentRound();
  if (round.status === "completed") {
    return { ok: false, error: "Round already completed." };
  }
  await db.update(strataRounds).set({ status }).where(eq(strataRounds.id, round.id));
  if (status === "active" && round.status === "waiting") {
    await db.insert(strataEvents).values({
      roundId: round.id,
      kind: "round_start",
      message: "Round live.",
      actorNickname: null,
    });
  }
  return { ok: true, status };
}

export async function hostSetSimConfig(opts: {
  simEnabled: boolean;
  simPlayerCount?: number;
  simTapRate?: number;
  simSpeed?: number;
}) {
  const db = await requireDb();
  const round = await ensureCurrentRound();
  const simPlayerCount =
    opts.simPlayerCount !== undefined
      ? Math.max(0, Math.min(30, Math.round(opts.simPlayerCount)))
      : Math.max(0, Math.min(30, round.simPlayerCount));
  const speed =
    opts.simSpeed !== undefined
      ? parseSimSpeed(opts.simSpeed)
      : opts.simTapRate !== undefined
      ? parseSimSpeed(opts.simTapRate)
      : simSpeedFromTapRate(Number(round.simTapRate || HUMAN_BOT_TAP_RATE));
  const simTapRate = tapRateFromSpeed(speed);
  const simEnabled = simPlayerCount > 0 && opts.simEnabled;

  await db
    .update(strataRounds)
    .set({
      simEnabled,
      simPlayerCount,
      simTapRate,
      simLastTickAt: 0,
    })
    .where(eq(strataRounds.id, round.id));

  return { ok: true, simEnabled, simPlayerCount, simTapRate, simSpeed: speed };
}

export async function hostForceNextLayer() {
  const db = await requireDb();
  const current = await ensureCurrentRound();

  return db.transaction(async (tx) => {
    const [round] = await tx
      .select()
      .from(strataRounds)
      .where(eq(strataRounds.id, current.id))
      .for("update");

    if (round.status === "completed" || round.currentLayer >= 5) {
      return { ok: false, error: "Core already exposed." };
    }

    const layer = SHELL_LAYERS[round.currentLayer];
    const cellHp = base64ToUint8(round.cellHpB64);
    const graffiti = base64ToUint8(round.graffitiB64);
    const owners = parseJsonSafe<Record<string, string>>(round.graffitiOwnersJson, {});
    const hpChanges: [number, number][] = [];
    const paintChanges: [number, number][] = [];
    const brokenCells: number[] = [];

    for (let i = layer.startIndex; i < layer.startIndex + layer.cellCount; i++) {
      if (cellHp[i] > 0) {
        cellHp[i] = 0;
        hpChanges.push([i, 0]);
        brokenCells.push(i);
      }
      if (graffiti[i] > 0) {
        graffiti[i] = 0;
        delete owners[String(i)];
        paintChanges.push([i, 0]);
      }
    }

    const nextLayer = computeCurrentLayer(cellHp, round.coreHp);
    const nextVersion = round.version + 1;

    if (brokenCells.length > 0) {
      await tx
        .update(strataDrawStrokes)
        .set({ erased: true, version: nextVersion })
        .where(
          and(
            eq(strataDrawStrokes.roundId, round.id),
            eq(strataDrawStrokes.erased, false),
            inArray(strataDrawStrokes.cellIndex, brokenCells)
          )
        );
    }

    await tx
      .update(strataRounds)
      .set({
        currentLayer: nextLayer,
        version: nextVersion,
        cellHpB64: uint8ToBase64(cellHp),
        graffitiB64: uint8ToBase64(graffiti),
        graffitiOwnersJson: JSON.stringify(owners),
        layersBrokenCount: round.layersBrokenCount + 1,
      })
      .where(eq(strataRounds.id, round.id));

    await tx.insert(strataDeltas).values({
      roundId: round.id,
      version: nextVersion,
      hpChangesJson: JSON.stringify(hpChanges),
      paintChangesJson: JSON.stringify(paintChanges),
    });

    await tx.insert(strataEvents).values({
      roundId: round.id,
      kind: "layer_break",
      message: `Host cleared ${layer.name}`,
      actorNickname: "Host",
    });

    return { ok: true, currentLayer: nextLayer };
  });
}

export async function hostStartSurge() {
  const db = await requireDb();
  const round = await ensureCurrentRound();
  if (round.status === "completed") {
    return { ok: false, error: "Round already completed." };
  }
  const now = Date.now();
  const nextEnd = now + SURGE_DURATION_MS;
  await db
    .update(strataRounds)
    .set({
      surgeEndsAt: nextEnd,
      surgeByNickname: "Host",
      status: round.status === "waiting" ? "active" : round.status,
    })
    .where(eq(strataRounds.id, round.id));
  await db.insert(strataEvents).values({
    roundId: round.id,
    kind: "surge",
    message: "Host started Surge",
    actorNickname: "Host",
  });
  return { ok: true, surgeRemainingMs: SURGE_DURATION_MS };
}

async function applyHostLayerDamage(
  fraction: number,
  opts?: { allLayers?: boolean; revealCore?: boolean }
) {
  const db = await requireDb();
  const current = await ensureCurrentRound();

  return db.transaction(async (tx) => {
    const [round] = await tx
      .select()
      .from(strataRounds)
      .where(eq(strataRounds.id, current.id))
      .for("update");

    if (round.status === "completed") {
      return { ok: false as const, error: "Round already completed." };
    }

    const cellHp = base64ToUint8(round.cellHpB64);
    const graffiti = base64ToUint8(round.graffitiB64);
    const owners = parseJsonSafe<Record<string, string>>(round.graffitiOwnersJson, {});
    const hpChanges: [number, number][] = [];
    const paintChanges: [number, number][] = [];
    const brokenCells: number[] = [];

    const clearIndex = (i: number) => {
      if (cellHp[i] > 0) {
        cellHp[i] = 0;
        hpChanges.push([i, 0]);
        brokenCells.push(i);
      }
      if (graffiti[i] > 0) {
        graffiti[i] = 0;
        delete owners[String(i)];
        paintChanges.push([i, 0]);
      }
    };

    if (opts?.allLayers || opts?.revealCore) {
      for (let i = 0; i < TOTAL_SHELL_CELLS; i++) clearIndex(i);
    } else if (round.currentLayer < SHELL_LAYERS.length) {
      const layer = SHELL_LAYERS[round.currentLayer];
      const alive: number[] = [];
      for (let i = layer.startIndex; i < layer.startIndex + layer.cellCount; i++) {
        if (cellHp[i] > 0) alive.push(i);
      }
      const n = Math.max(1, Math.ceil(alive.length * Math.max(0, Math.min(1, fraction))));
      for (let i = 0; i < n && i < alive.length; i++) {
        const pick = alive[Math.floor(Math.random() * alive.length)];
        const at = alive.indexOf(pick);
        if (at >= 0) alive.splice(at, 1);
        clearIndex(pick);
      }
    }

    const nextLayer = computeCurrentLayer(cellHp, round.coreHp);
    const nextVersion = round.version + 1;
    const layersBroken =
      round.layersBrokenCount + (nextLayer > round.currentLayer ? nextLayer - round.currentLayer : 0);

    if (brokenCells.length > 0) {
      await tx
        .update(strataDrawStrokes)
        .set({ erased: true, version: nextVersion })
        .where(
          and(
            eq(strataDrawStrokes.roundId, round.id),
            eq(strataDrawStrokes.erased, false),
            inArray(strataDrawStrokes.cellIndex, brokenCells)
          )
        );
    }

    await tx
      .update(strataRounds)
      .set({
        currentLayer: nextLayer,
        version: nextVersion,
        cellHpB64: uint8ToBase64(cellHp),
        graffitiB64: uint8ToBase64(graffiti),
        graffitiOwnersJson: JSON.stringify(owners),
        layersBrokenCount: layersBroken,
        status: round.status === "waiting" ? "active" : round.status,
      })
      .where(eq(strataRounds.id, round.id));

    await tx.insert(strataDeltas).values({
      roundId: round.id,
      version: nextVersion,
      hpChangesJson: JSON.stringify(hpChanges),
      paintChangesJson: JSON.stringify(paintChanges),
    });

    return { ok: true as const, currentLayer: nextLayer, broken: brokenCells.length };
  });
}

export async function hostBreakLayerPercent(percent = 25) {
  const fraction = Math.max(1, Math.min(100, percent)) / 100;
  const out = await applyHostLayerDamage(fraction);
  if (!out.ok) return out;
  const db = await requireDb();
  const round = await ensureCurrentRound();
  await db.insert(strataEvents).values({
    roundId: round.id,
    kind: "layer_break",
    message: `Host broke ${Math.round(percent)}% of the layer`,
    actorNickname: "Host",
  });
  return out;
}

export async function hostRevealCore() {
  const out = await applyHostLayerDamage(1, { revealCore: true });
  if (!out.ok) return out;
  const db = await requireDb();
  const round = await ensureCurrentRound();
  await db.insert(strataEvents).values({
    roundId: round.id,
    kind: "layer_break",
    message: "Host revealed the core",
    actorNickname: "Host",
  });
  return out;
}

export async function hostStartPrizeDraw() {
  const db = await requireDb();
  const current = await ensureCurrentRound();
  let revealedCore = false;
  if (current.currentLayer < 5 && current.status !== "completed") {
    const revealed = await hostRevealCore();
    if (!revealed.ok) return revealed;
    revealedCore = true;
  }

  return db.transaction(async (tx) => {
    const [round] = await tx
      .select()
      .from(strataRounds)
      .where(eq(strataRounds.isCurrent, true))
      .for("update");
    if (!round) {
      return { ok: false as const, error: "No round." };
    }

    if (Number(round.prizeDrawStartedAt || 0) > 0 && round.winnerNickname) {
      return {
        ok: true as const,
        revealedCore,
        drawStarted: false,
        startedAt: Number(round.prizeDrawStartedAt),
        winnerNickname: round.winnerNickname,
        claimCode: round.claimCode,
      };
    }

    const ticketRows = await tx
      .select({
        deviceId: strataPlayers.deviceId,
        nickname: strataPlayers.nickname,
        gems: strataPlayers.gems,
        taps: strataPlayers.taps,
        isSim: strataPlayers.isSim,
      })
      .from(strataPlayers)
      .where(and(eq(strataPlayers.roundId, round.id), eq(strataPlayers.isRemoved, false)));
    const picked = selectPrizeWinnerFromRows(ticketRows);
    const now = Date.now();
    if (!picked) {
      await tx
        .update(strataRounds)
        .set({ prizeDrawStartedAt: now })
        .where(eq(strataRounds.id, round.id));
      await tx.insert(strataEvents).values({
        roundId: round.id,
        kind: "prize_draw",
        message: "Prize draw started",
        actorNickname: "Host",
      });
      return {
        ok: true as const,
        revealedCore,
        drawStarted: true,
        startedAt: now,
        winnerNickname: null,
        claimCode: null,
      };
    }

    const claimCode = generateClaimCode();
    await tx
      .update(strataRounds)
      .set({
        winnerDeviceId: picked.deviceId,
        winnerNickname: picked.nickname,
        claimCode,
        prizeDrawStartedAt: now,
        prizeDelivered: false,
        prizeChoice: null,
      })
      .where(eq(strataRounds.id, round.id));
    await tx.insert(strataEvents).values({
      roundId: round.id,
      kind: "prize_draw",
      message: "Prize draw started",
      actorNickname: "Host",
    });
    await tx.insert(strataEvents).values({
      roundId: round.id,
      kind: "prize_winner",
      message: `${picked.nickname} won the prize`,
      actorNickname: picked.nickname,
    });
    return {
      ok: true as const,
      revealedCore,
      drawStarted: true,
      startedAt: now,
      winnerNickname: picked.nickname,
      claimCode,
    };
  });
}

export async function hostUpdateCopy(opts: { prizeText?: string; charityName?: string }) {
  const db = await requireDb();
  const round = await ensureCurrentRound();
  const patch: Partial<typeof strataRounds.$inferInsert> = {};
  if (typeof opts.prizeText === "string" && opts.prizeText.trim()) {
    patch.prizeText = opts.prizeText.trim().slice(0, 240);
  }
  if (typeof opts.charityName === "string" && opts.charityName.trim()) {
    patch.charityName = opts.charityName.trim().slice(0, 160);
  }
  if (Object.keys(patch).length > 0) {
    await db.update(strataRounds).set(patch).where(eq(strataRounds.id, round.id));
  }
  return { ok: true };
}

export async function hostResetSphere() {
  const round = await ensureCurrentRound();
  return hostCreateNewRound({
    expectedPlayers: round.expectedPlayers,
    targetMinutes: round.targetMinutes,
    prizeText: round.prizeText,
    charityName: round.charityName,
    useDemoDefault1x: round.autoBalanceFactor === 1,
    demoSize: parseDemoSize(round.demoSize),
    simEnabled: round.simEnabled,
    simPlayerCount: round.simPlayerCount,
    simTapRate: round.simTapRate,
  });
}

export async function hostMarkPrizeDelivered() {
  const db = await requireDb();
  const round = await ensureCurrentRound();
  await db
    .update(strataRounds)
    .set({ prizeDelivered: true })
    .where(eq(strataRounds.id, round.id));
  return { ok: true };
}

export async function hostWipeGraffiti(targetDeviceId?: string) {
  const db = await requireDb();
  const current = await ensureCurrentRound();

  return db.transaction(async (tx) => {
    const [round] = await tx
      .select()
      .from(strataRounds)
      .where(eq(strataRounds.id, current.id))
      .for("update");

    const graffiti = base64ToUint8(round.graffitiB64);
    const owners = parseJsonSafe<Record<string, string>>(round.graffitiOwnersJson, {});
    const paintChanges: [number, number][] = [];

    for (let i = 0; i < TOTAL_SHELL_CELLS; i++) {
      if (graffiti[i] > 0) {
        if (!targetDeviceId || owners[String(i)] === targetDeviceId) {
          graffiti[i] = 0;
          delete owners[String(i)];
          paintChanges.push([i, 0]);
        }
      }
    }

    const nextVersion = round.version + 1;

    if (targetDeviceId) {
      await tx
        .update(strataDrawStrokes)
        .set({ erased: true, version: nextVersion })
        .where(
          and(
            eq(strataDrawStrokes.roundId, round.id),
            eq(strataDrawStrokes.deviceId, targetDeviceId),
            eq(strataDrawStrokes.erased, false)
          )
        );
    } else {
      await tx
        .update(strataDrawStrokes)
        .set({ erased: true, version: nextVersion })
        .where(
          and(eq(strataDrawStrokes.roundId, round.id), eq(strataDrawStrokes.erased, false))
        );
    }

    await tx
      .update(strataRounds)
      .set({
        version: nextVersion,
        graffitiB64: uint8ToBase64(graffiti),
        graffitiOwnersJson: JSON.stringify(owners),
        graffitiWipes: round.graffitiWipes + 1,
      })
      .where(eq(strataRounds.id, round.id));

    await tx.insert(strataDeltas).values({
      roundId: round.id,
      version: nextVersion,
      hpChangesJson: "[]",
      paintChangesJson: JSON.stringify(paintChanges),
    });

    if (targetDeviceId) {
      await tx
        .update(strataStamps)
        .set({ status: "rejected", previewDataUrl: null, resolvedAt: new Date() })
        .where(
          and(
            eq(strataStamps.roundId, round.id),
            eq(strataStamps.deviceId, targetDeviceId),
            eq(strataStamps.status, "approved")
          )
        );
    } else {
      await tx
        .update(strataStamps)
        .set({ status: "rejected", previewDataUrl: null, resolvedAt: new Date() })
        .where(and(eq(strataStamps.roundId, round.id), eq(strataStamps.status, "approved")));
    }

    return { ok: true, wipedCells: paintChanges.length };
  });
}

export async function hostModeratePlayer(opts: {
  deviceId: string;
  action: "rename" | "remove" | "dismiss";
  newNickname?: string;
  reportId?: number;
}) {
  const db = await requireDb();
  const round = await ensureCurrentRound();

  if (opts.action === "rename") {
    const safe = opts.newNickname
      ? sanitiseNickname(opts.newNickname)
      : { ok: true, value: generateFriendlyNickname() };
    const finalName = safe.ok ? safe.value : generateFriendlyNickname();
    await db
      .update(strataPlayers)
      .set({ nickname: finalName })
      .where(and(eq(strataPlayers.roundId, round.id), eq(strataPlayers.deviceId, opts.deviceId)));
  } else if (opts.action === "remove") {
    await db
      .update(strataPlayers)
      .set({ isRemoved: true, nickname: "Removed player" })
      .where(and(eq(strataPlayers.roundId, round.id), eq(strataPlayers.deviceId, opts.deviceId)));
    await hostWipeGraffiti(opts.deviceId);
  }

  if (opts.reportId) {
    await db
      .update(strataReports)
      .set({ status: "resolved" })
      .where(eq(strataReports.id, opts.reportId));
  } else {
    await db
      .update(strataReports)
      .set({ status: "resolved" })
      .where(
        and(
          eq(strataReports.roundId, round.id),
          eq(strataReports.reportedDeviceId, opts.deviceId)
        )
      );
  }

  return { ok: true };
}

export async function getHostDashboard() {
  const db = await requireDb();
  const round = await ensureCurrentRound();
  const now = Date.now();

  const players = await db
    .select({
      deviceId: strataPlayers.deviceId,
      nickname: strataPlayers.nickname,
      taps: strataPlayers.taps,
      coins: strataPlayers.coins,
      gems: strataPlayers.gems,
      isSim: strataPlayers.isSim,
      isRemoved: strataPlayers.isRemoved,
      lastSeenAt: strataPlayers.lastSeenAt,
    })
    .from(strataPlayers)
    .where(eq(strataPlayers.roundId, round.id))
    .orderBy(desc(strataPlayers.taps))
    .limit(80);

  const openReports = await db
    .select()
    .from(strataReports)
    .where(and(eq(strataReports.roundId, round.id), eq(strataReports.status, "open")))
    .orderBy(desc(strataReports.id));

  const charityTotalPence = await getCharityTotalPence();
  const roundCharityPence = await getCharityTotalPence(round.id);

  const tenSecAgo = now - 10_000;
  const playersSeen10s = players.filter(
    (p) => !p.isRemoved && Number(p.lastSeenAt || 0) >= tenSecAgo
  ).length;

  const recentMetrics = await db
    .select({ latencyMs: strataMetrics.latencyMs })
    .from(strataMetrics)
    .where(gte(strataMetrics.createdAt, tenSecAgo));

  const reqPerSec = Math.round((recentMetrics.length / 10) * 10) / 10;
  const sortedLat = recentMetrics.map((m) => m.latencyMs).sort((a, b) => a - b);
  const medianLatencyMs =
    sortedLat.length > 0 ? sortedLat[Math.floor(sortedLat.length / 2)] : 0;

  const tenSecAgoDate = new Date(tenSecAgo);
  const recentDeltas = await db
    .select({ hpChangesJson: strataDeltas.hpChangesJson })
    .from(strataDeltas)
    .where(and(eq(strataDeltas.roundId, round.id), gte(strataDeltas.createdAt, tenSecAgoDate)));
  let recentHits = 0;
  for (const d of recentDeltas) {
    recentHits += parseJsonSafe<[number, number][]>(d.hpChangesJson, []).length;
  }
  const tapsPerMin = Math.round(recentHits * 6);
  const cellHp = base64ToUint8(round.cellHpB64);
  const tilesLeft = countTilesLeft(cellHp, round.coreHp, round.currentLayer);

  return {
    round: {
      id: round.id,
      status: round.status,
      expectedPlayers: round.expectedPlayers,
      targetMinutes: round.targetMinutes,
      autoBalanceFactor: round.autoBalanceFactor,
      currentLayer: round.currentLayer,
      version: round.version,
      layerMaxHp: parseJsonSafe<number[]>(round.layerMaxHpJson, [1, 2, 3, 4, 5]),
      coreHp: round.coreHp,
      coreMaxHp: round.coreMaxHp,
      prizeText: round.prizeText || DEFAULT_PRIZE_TEXT,
      charityName: round.charityName,
      prizeDrawStartedAt: Number(round.prizeDrawStartedAt || 0),
      winnerNickname: round.winnerNickname,
      claimCode: round.claimCode,
      prizeChoice: round.prizeChoice,
      prizeDelivered: round.prizeDelivered,
      simEnabled: round.simEnabled,
      simPlayerCount: round.simPlayerCount,
      simTapRate: round.simTapRate,
      simSpeed: simSpeedFromTapRate(Number(round.simTapRate || HUMAN_BOT_TAP_RATE)),
      demoSize: parseDemoSize(round.demoSize),
      totalTaps: round.totalTaps,
      graffitiWipes: round.graffitiWipes,
      layersBrokenCount: round.layersBrokenCount,
    },
    charityTotalPence,
    roundCharityPence,
    players,
    reports: openReports,
    health: {
      playersSeen10s,
      reqPerSec,
      medianLatencyMs,
      tapsPerMin,
      tilesLeft,
    },
  };
}

export async function exportRoundSummaryCsv() {
  const db = await requireDb();
  const round = await ensureCurrentRound();

  const [playerStats] = await db
    .select({
      totalPlayers: sql<number>`COUNT(*)`,
      humanPlayers: sql<number>`SUM(CASE WHEN ${strataPlayers.isSim} = 0 THEN 1 ELSE 0 END)`,
      simPlayers: sql<number>`SUM(CASE WHEN ${strataPlayers.isSim} = 1 THEN 1 ELSE 0 END)`,
      coinsEarned: sql<number>`COALESCE(SUM(${strataPlayers.coinsEarnedTotal}), 0)`,
    })
    .from(strataPlayers)
    .where(eq(strataPlayers.roundId, round.id));

  const [purchaseStats] = await db
    .select({
      coinPurchases: sql<number>`SUM(CASE WHEN ${strataPurchases.paymentMethod} = 'coins' THEN 1 ELSE 0 END)`,
      paidPurchases: sql<number>`SUM(CASE WHEN ${strataPurchases.paymentMethod} = 'demo_paid' THEN 1 ELSE 0 END)`,
      charityPence: sql<number>`COALESCE(SUM(${strataPurchases.charityPence}), 0)`,
    })
    .from(strataPurchases)
    .where(eq(strataPurchases.roundId, round.id));

  const [reportStats] = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(strataReports)
    .where(eq(strataReports.roundId, round.id));

  const headers = [
    "round_id",
    "status",
    "total_taps",
    "total_players",
    "human_players",
    "sim_players",
    "layers_broken",
    "coins_earned",
    "coin_purchases",
    "paid_demo_purchases",
    "charity_total_gbp",
    "graffiti_wipes",
    "nickname_reports",
    "winner_nickname",
    "claim_code",
    "prize_choice",
    "prize_delivered",
  ];

  const row = [
    round.id,
    round.status,
    round.totalTaps,
    Number(playerStats?.totalPlayers ?? 0),
    Number(playerStats?.humanPlayers ?? 0),
    Number(playerStats?.simPlayers ?? 0),
    round.layersBrokenCount,
    Number(playerStats?.coinsEarned ?? 0),
    Number(purchaseStats?.coinPurchases ?? 0),
    Number(purchaseStats?.paidPurchases ?? 0),
    (Number(purchaseStats?.charityPence ?? 0) / 100).toFixed(2),
    round.graffitiWipes,
    Number(reportStats?.count ?? 0),
    `"${(round.winnerNickname || "").replace(/"/g, '""')}"`,
    round.claimCode || "",
    round.prizeChoice || "",
    round.prizeDelivered ? "yes" : "no",
  ];

  return `${headers.join(",")}\n${row.join(",")}\n`;
}

export async function getAboutLedger() {
  const db = await requireDb();
  const round = await ensureCurrentRound();
  const totalPence = await getCharityTotalPence();

  const recentPaid = await db
    .select({
      id: strataPurchases.id,
      nickname: strataPurchases.nickname,
      powerupId: strataPurchases.powerupId,
      paymentMethod: strataPurchases.paymentMethod,
      coinsSpent: strataPurchases.coinsSpent,
      paidPence: strataPurchases.paidPence,
      charityPence: strataPurchases.charityPence,
      charitySource: strataPurchases.charitySource,
      createdAt: strataPurchases.createdAt,
    })
    .from(strataPurchases)
    .where(gt(strataPurchases.charityPence, 0))
    .orderBy(desc(strataPurchases.id))
    .limit(30);

  return {
    prizeText: round.prizeText,
    charityName: round.charityName,
    charityTotalPence: totalPence,
    recentContributions: recentPaid,
  };
}

export async function listPublicPlayers() {
  const db = await requireDb();
  const round = await ensureCurrentRound();
  return db
    .select({
      deviceId: strataPlayers.deviceId,
      nickname: strataPlayers.nickname,
      taps: strataPlayers.taps,
      isSim: strataPlayers.isSim,
    })
    .from(strataPlayers)
    .where(and(eq(strataPlayers.roundId, round.id), eq(strataPlayers.isRemoved, false)))
    .orderBy(desc(strataPlayers.taps))
    .limit(20);
}

// ============================================================================
// MULTI-VARIANT SOUND SLOTS & PER-SLOT VOLUME MIXER
// ============================================================================

export interface SoundVariantRecord {
  id: number;
  slotKey: string;
  audioUrl: string;
  fileName: string;
  sizeBytes: number;
}

export interface BundledSoundFile {
  fileName: string;
  audioUrl: string;
}

export interface SoundSlotPayload {
  slotKey: string;
  volume: number;
  variants: SoundVariantRecord[];
  bundled: BundledSoundFile[];
}

export async function listSoundSlotsPayload(): Promise<Record<string, SoundSlotPayload>> {
  const db = await requireDb();
  const [variants, settings] = await Promise.all([
    db.select().from(strataSoundVariants).orderBy(asc(strataSoundVariants.id)),
    db.select().from(strataSoundSettings),
  ]);

  const volMap = new Map<string, number>();
  for (const s of settings) {
    volMap.set(normalizeSoundSlotKey(s.slotKey), Math.max(0, Math.min(1.5, Number(s.volume ?? 1))));
  }

  const slots: Record<string, SoundSlotPayload> = {};
  for (const def of SOUND_SLOT_DEFS) {
    const bundledFiles = BUNDLED_SOUND_FILES[def.key] ?? [];
    slots[def.key] = {
      slotKey: def.key,
      volume: volMap.get(def.key) ?? 1,
      variants: [],
      bundled: bundledFiles.map((fileName) => ({
        fileName,
        audioUrl: `${BUNDLED_SOUND_BASE}/${fileName}`,
      })),
    };
  }

  for (const v of variants) {
    const key = normalizeSoundSlotKey(v.slotKey);
    if (!slots[key]) {
      const bundledFiles = BUNDLED_SOUND_FILES[key] ?? [];
      slots[key] = {
        slotKey: key,
        volume: volMap.get(key) ?? 1,
        variants: [],
        bundled: bundledFiles.map((fileName) => ({
          fileName,
          audioUrl: `${BUNDLED_SOUND_BASE}/${fileName}`,
        })),
      };
    }
    slots[key].variants.push({
      id: v.id,
      slotKey: key,
      audioUrl: `/api/strata/sounds/variant/${v.id}/audio`,
      fileName: v.fileName,
      sizeBytes: v.sizeBytes,
    });
  }

  return slots;
}

export async function addSoundVariant(opts: {
  slotKey: string;
  storageKey: string;
  publicUrl: string;
  mimeType: string;
  fileName: string;
  sizeBytes: number;
}) {
  const db = await requireDb();
  const normKey = normalizeSoundSlotKey(opts.slotKey);
  const [ins] = await db
    .insert(strataSoundVariants)
    .values({
      slotKey: normKey,
      storageKey: opts.storageKey,
      publicUrl: opts.publicUrl,
      mimeType: opts.mimeType,
      fileName: opts.fileName.slice(0, 160),
      sizeBytes: opts.sizeBytes,
    })
    .$returningId();

  return {
    id: ins.id,
    slotKey: normKey,
    audioUrl: `/api/strata/sounds/variant/${ins.id}/audio`,
    fileName: opts.fileName.slice(0, 160),
    sizeBytes: opts.sizeBytes,
  };
}

export async function deleteSoundVariant(variantId: number) {
  const db = await requireDb();
  await db.delete(strataSoundVariants).where(eq(strataSoundVariants.id, variantId));
  return { ok: true, id: variantId };
}

export async function deleteSlotSoundVariants(slotKey: string) {
  const db = await requireDb();
  const normKey = normalizeSoundSlotKey(slotKey);
  await db.delete(strataSoundVariants).where(eq(strataSoundVariants.slotKey, normKey));
  return { ok: true, slotKey: normKey };
}

export async function getSoundVariantById(variantId: number) {
  const db = await requireDb();
  const rows = await db
    .select()
    .from(strataSoundVariants)
    .where(eq(strataSoundVariants.id, variantId))
    .limit(1);
  return rows[0] ?? null;
}

export async function setSoundSlotVolume(slotKey: string, volume: number) {
  const normKey = normalizeSoundSlotKey(slotKey);
  if (!SOUND_SLOT_MAP[normKey]) {
    return { ok: false, error: "Unknown sound slot." };
  }
  const clamped = Math.max(0, Math.min(1.5, Math.round(volume * 100) / 100));
  const db = await requireDb();
  await db
    .insert(strataSoundSettings)
    .values({ slotKey: normKey, volume: clamped })
    .onDuplicateKeyUpdate({ set: { volume: clamped } });
  return { ok: true, slotKey: normKey, volume: clamped };
}

export async function listHostMemes() {
  const db = await requireDb();
  let uploaded: {
    id: number;
    publicUrl: string;
    fileName: string;
    sizeBytes: number;
  }[] = [];
  try {
    uploaded = await db
      .select({
        id: strataMemes.id,
        publicUrl: strataMemes.publicUrl,
        fileName: strataMemes.fileName,
        sizeBytes: strataMemes.sizeBytes,
      })
      .from(strataMemes)
      .orderBy(asc(strataMemes.id));
  } catch {
    uploaded = [];
  }
  return {
    ok: true,
    placeholders: PLACEHOLDER_MEME_URLS.map((url, i) => ({
      id: -(i + 1),
      publicUrl: url,
      fileName: url.split("/").pop() || `placeholder-${i + 1}.svg`,
      placeholder: true,
    })),
    uploaded: uploaded.map((m) => ({ ...m, placeholder: false })),
  };
}

export async function addHostMeme(opts: {
  dataUrl: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}) {
  const db = await requireDb();
  const [ins] = await db
    .insert(strataMemes)
    .values({
      publicUrl: opts.dataUrl,
      mimeType: opts.mimeType.slice(0, 64),
      fileName: opts.fileName.slice(0, 160),
      sizeBytes: opts.sizeBytes,
    })
    .$returningId();
  return { ok: true, id: ins.id };
}

export async function deleteHostMeme(id: number) {
  const db = await requireDb();
  if (id <= 0) return { ok: false, error: "Cannot remove placeholders." };
  await db.delete(strataMemes).where(eq(strataMemes.id, id));
  return { ok: true };
}
