import crypto from "crypto";
import { and, desc, eq, gt, gte, lt, lte, sql } from "drizzle-orm";
import {
  strataBatches,
  strataDeltas,
  strataEvents,
  strataKindClaims,
  strataKindHonours,
  strataKindLinks,
  strataMetrics,
  strataOddAttempts,
  strataPlayers,
  strataPurchases,
  strataReports,
  strataRounds,
  strataSounds,
  strataStamps,
  type StrataPlayer,
  type StrataRound,
} from "../drizzle/schema";
import {
  CHISEL_CHARGES_PER_BUY,
  CHISEL_DAMAGE,
  COIN_SPONSOR_MATCH_PENCE,
  COMBO_MILESTONES,
  COMBO_WINDOW_MS,
  CORE_CELL_INDEX,
  GRAFFITI_PLAYER_SHARE_CAP,
  KIND_HONOUR_MAX_PER_HOUR,
  KIND_LINK_MAX_PER_HOUR,
  KIND_PROMPTS,
  MAX_TAPS_PER_SECOND,
  ODD_COOLDOWN_MS,
  PAINT_REFILL_COIN_COST,
  PAINT_TANK_MAX,
  POWERUP_MAP,
  SHELL_LAYERS,
  SHOCKWAVE_RING_COUNT,
  SPONSOR_MATCH_LABEL,
  STAMP_COIN_COST,
  SURGE_DURATION_MS,
  TAPS_PER_COIN,
  TOTAL_SHELL_CELLS,
  base64ToUint8,
  computeAutoBalance,
  computeCurrentLayer,
  computeDemoDefaultBalance,
  computeRefilledPaintTank,
  createEmptyGraffiti,
  createInitialCellHp,
  generateClaimCode,
  generateFriendlyNickname,
  getNearestCellsInLayer,
  sanitiseNickname,
  uint8ToBase64,
  type PowerUpDef,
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

export async function recordMetricLatency(latencyMs: number): Promise<void> {
  try {
    // Sample ~20% of requests (plus all slow >500ms requests) to avoid saturating the DB pool
    if (latencyMs < 500 && Math.random() > 0.2) return;
    const db = await getDb();
    if (!db) return;
    const now = Date.now();
    await db.insert(strataMetrics).values({
      latencyMs: Math.max(0, Math.min(60000, Math.round(latencyMs))),
      createdAt: now,
    });
    // Opportunistic cleanup (~2% of writes)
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

  // Seed initial demo round cleanly (1x base HP so first tap breaks Glass immediately)
  const bal = computeDemoDefaultBalance();
  const cellHp = createInitialCellHp(bal.layerMaxHp);
  const graffiti = createEmptyGraffiti();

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
      prizeText: "A mystery prize from the host",
      charityName: "A charity chosen by the crowd",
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
    message: "New sphere ready. Break it together.",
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
      paintTank: PAINT_TANK_MAX,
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

async function queuePlayerToastTx(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tx: any,
  roundId: number,
  deviceId: string,
  message: string
) {
  const rows = await tx
    .select()
    .from(strataPlayers)
    .where(and(eq(strataPlayers.roundId, roundId), eq(strataPlayers.deviceId, deviceId)))
    .limit(1);
  if (rows.length === 0) return;
  const list = parseJsonSafe<string[]>(rows[0].pendingToastsJson, []);
  list.push(message);
  const trimmed = list.slice(-8);
  await tx
    .update(strataPlayers)
    .set({ pendingToastsJson: JSON.stringify(trimmed) })
    .where(eq(strataPlayers.id, rows[0].id));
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

/**
 * Autoscale-safe simulated crowd tick. Guarded by row lock & DB timestamp so
 * multiple instances never double-tick the simulated crowd.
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
    const elapsedMs = now - Number(round.simLastTickAt || 0);
    if (elapsedMs < 850) return;

    const simCount = Math.max(1, Math.min(60, round.simPlayerCount));
    const tapRate = Math.max(0.2, Math.min(8, Number(round.simTapRate || 2)));
    const elapsedSec = Math.min(2.0, elapsedMs / 1000);
    const totalSimTaps = Math.max(1, Math.min(180, Math.round(simCount * tapRate * elapsedSec)));

    const cellHp = base64ToUint8(round.cellHpB64);
    const graffiti = base64ToUint8(round.graffitiB64);
    const graffitiOwners = parseJsonSafe<Record<string, string>>(round.graffitiOwnersJson, {});
    const surgeMult = Number(round.surgeEndsAt) > now ? 2 : 1;

    const hpChangesMap = new Map<number, number>();
    const paintChangesMap = new Map<number, number>();
    let currentLayer = round.currentLayer;
    let coreHp = round.coreHp;
    let status: StrataRound["status"] = round.status;
    let layersBrokenCount = round.layersBrokenCount;
    let winnerDeviceId = round.winnerDeviceId;
    let winnerNickname = round.winnerNickname;
    let claimCode = round.claimCode;
    let completedAt = round.completedAt;

    // Ensure a subset of sim players exist for attribution
    const activeSimIdx = Math.floor(Math.random() * simCount) + 1;
    const simDeviceId = `sim_bot_${activeSimIdx}`;
    const simName = `Sim ${["Otter", "Finch", "Badger", "Heron", "Fox", "Wren", "Seal", "Owl", "Hare", "Lynx"][(activeSimIdx - 1) % 10]} ${activeSimIdx}`.slice(0, 16);

    const existingSim = await tx
      .select()
      .from(strataPlayers)
      .where(and(eq(strataPlayers.roundId, round.id), eq(strataPlayers.deviceId, simDeviceId)))
      .limit(1);

    let simPlayerId: number;
    if (existingSim.length === 0) {
      const [ins] = await tx
        .insert(strataPlayers)
        .values({
          roundId: round.id,
          deviceId: simDeviceId,
          nickname: simName,
          pendingToastsJson: "[]",
          isSim: true,
          lastSeenAt: now,
        })
        .$returningId();
      simPlayerId = ins.id;
    } else {
      simPlayerId = existingSim[0].id;
    }

    let appliedTaps = 0;

    for (let t = 0; t < totalSimTaps; t++) {
      if (status !== "active") break;
      appliedTaps++;

      if (currentLayer < SHELL_LAYERS.length) {
        const layer = SHELL_LAYERS[currentLayer];
        // Find alive cells in current layer
        const alive: number[] = [];
        for (let i = layer.startIndex; i < layer.startIndex + layer.cellCount; i++) {
          if (cellHp[i] > 0) alive.push(i);
        }
        if (alive.length === 0) {
          currentLayer = computeCurrentLayer(cellHp, coreHp);
          continue;
        }
        const target = alive[Math.floor(Math.random() * alive.length)];
        const nextHp = Math.max(0, cellHp[target] - surgeMult);
        cellHp[target] = nextHp;
        hpChangesMap.set(target, nextHp);

        if (nextHp === 0) {
          if (graffiti[target] !== 0) {
            graffiti[target] = 0;
            delete graffitiOwners[String(target)];
            paintChangesMap.set(target, 0);
          }
          if (alive.length === 1) {
            layersBrokenCount++;
            currentLayer = computeCurrentLayer(cellHp, coreHp);
            await tx.insert(strataEvents).values({
              roundId: round.id,
              kind: "layer_break",
              message: `${simName} broke the ${layer.name} layer`,
              actorNickname: simName,
            });
          }
        }
      } else if (currentLayer === 5 && coreHp > 0) {
        coreHp = Math.max(0, coreHp - surgeMult);
        if (coreHp === 0) {
          status = "completed";
          currentLayer = 6;
          winnerDeviceId = simDeviceId;
          winnerNickname = simName;
          claimCode = generateClaimCode();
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

    const nextVersion = round.version + 1;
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
      })
      .where(eq(strataRounds.id, round.id));

    await tx.insert(strataDeltas).values({
      roundId: round.id,
      version: nextVersion,
      hpChangesJson: JSON.stringify(Array.from(hpChangesMap.entries())),
      paintChangesJson: JSON.stringify(Array.from(paintChangesMap.entries())),
    });

    await tx
      .update(strataPlayers)
      .set({
        taps: sql`${strataPlayers.taps} + ${appliedTaps}`,
        lastSeenAt: now,
      })
      .where(eq(strataPlayers.id, simPlayerId));

    // Also touch a few other sim bots' lastSeenAt so player counts reflect sim crowd
    if (nextVersion % 4 === 0) {
      for (let s = 1; s <= Math.min(simCount, 25); s++) {
        const sid = `sim_bot_${s}`;
        const sname = `Sim ${["Otter", "Finch", "Badger", "Heron", "Fox", "Wren", "Seal", "Owl", "Hare", "Lynx"][(s - 1) % 10]} ${s}`.slice(0, 16);
        await tx
          .insert(strataPlayers)
          .values({
            roundId: round.id,
            deviceId: sid,
            nickname: sname,
            pendingToastsJson: "[]",
            isSim: true,
            lastSeenAt: now,
          })
          .onDuplicateKeyUpdate({ set: { lastSeenAt: now } });
      }
    }
  });
}

export interface CompactDeltaOrSnapshot {
  mode: "delta" | "snapshot";
  hpChanges?: [number, number][];
  paintChanges?: [number, number][];
  cellHpB64?: string;
  graffitiB64?: string;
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
      return { mode: "delta", hpChanges: [], paintChanges: [] };
    }
    const deltas = await db
      .select()
      .from(strataDeltas)
      .where(and(eq(strataDeltas.roundId, round.id), gt(strataDeltas.version, sinceVersion)))
      .orderBy(strataDeltas.version);

    // Ensure contiguous coverage from sinceVersion + 1
    if (deltas.length > 0 && deltas[0].version <= sinceVersion + 1) {
      const hpMap = new Map<number, number>();
      const paintMap = new Map<number, number>();
      for (const d of deltas) {
        const hpPairs = parseJsonSafe<[number, number][]>(d.hpChangesJson, []);
        for (const [idx, val] of hpPairs) hpMap.set(idx, val);
        const pPairs = parseJsonSafe<[number, number][]>(d.paintChangesJson, []);
        for (const [idx, val] of pPairs) paintMap.set(idx, val);
      }
      // If delta grew too big (> 220 entries), snapshot is more compact
      if (hpMap.size + paintMap.size <= 220) {
        return {
          mode: "delta",
          hpChanges: Array.from(hpMap.entries()),
          paintChanges: Array.from(paintMap.entries()),
        };
      }
    }
  }

  return {
    mode: "snapshot",
    cellHpB64: round.cellHpB64,
    graffitiB64: round.graffitiB64,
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

  // If client was on a different round, force full snapshot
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
    paintTank: number;
    paintTankMax: number;
    paintNextRefillInMs: number;
    oddOneOutStreak: number;
    oddCooldownRemainingMs: number;
    isRemoved: boolean;
    pendingStampStatus: "none" | "pending";
    toasts: string[];
  } | null = null;

  if (opts.deviceId) {
    const player = await ensurePlayer(round.id, opts.deviceId, opts.nickname, false);
    const toasts = parseJsonSafe<string[]>(player.pendingToastsJson, []);

    // Update lastSeenAt and clear delivered toasts
    await db
      .update(strataPlayers)
      .set({
        lastSeenAt: now,
        ...(toasts.length > 0 ? { pendingToastsJson: "[]" } : {}),
      })
      .where(eq(strataPlayers.id, player.id));

    const pendingStamps = await db
      .select({ id: strataStamps.id })
      .from(strataStamps)
      .where(
        and(
          eq(strataStamps.roundId, round.id),
          eq(strataStamps.deviceId, opts.deviceId),
          eq(strataStamps.status, "pending")
        )
      )
      .limit(1);

    const oddElapsed = now - Number(player.lastOddOneOutAt || 0);
    const oddCooldownRemainingMs =
      player.lastOddOneOutAt && oddElapsed < ODD_COOLDOWN_MS
        ? ODD_COOLDOWN_MS - oddElapsed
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
      paintTank: tankState.tank,
      paintTankMax: PAINT_TANK_MAX,
      paintNextRefillInMs: tankState.nextRefillInMs,
      oddOneOutStreak: player.oddOneOutStreak,
      oddCooldownRemainingMs,
      isRemoved: player.isRemoved,
      pendingStampStatus: pendingStamps.length > 0 ? "pending" : "none",
      toasts,
    };
  }

  const [charityTotalPence, activeStamps] = await Promise.all([
    getCharityTotalPence(),
    getActiveStampsForRound(round.id, round.cellHpB64),
  ]);
  const surgeRemainingMs = Math.max(0, Number(round.surgeEndsAt || 0) - now);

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
      prizeText: round.prizeText,
      charityName: round.charityName,
      surgeRemainingMs,
      surgeByNickname: surgeRemainingMs > 0 ? round.surgeByNickname : null,
      simEnabled: round.simEnabled,
      totalTaps: round.totalTaps,
      winner:
        round.status === "completed"
          ? {
              nickname: round.winnerNickname,
              isMe: Boolean(opts.deviceId && round.winnerDeviceId === opts.deviceId),
              claimCode:
                opts.deviceId && round.winnerDeviceId === opts.deviceId ? round.claimCode : null,
              prizeChoice: round.prizeChoice,
              prizeDelivered: round.prizeDelivered,
            }
          : null,
    },
    sync,
    activeStamps,
    charityTotalPence,
    player: playerData,
  };

  if (!opts.isScreen) {
    return base;
  }

  // Extra spectator metrics for /screen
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

  // Estimate live taps/sec from recent delta history (last 5 seconds)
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

export interface BatchPaintInput {
  cellIndex: number;
  paletteIndex: number;
}

export interface ProcessBatchInput {
  roundId?: number;
  deviceId: string;
  nickname?: string;
  batchId: string;
  sinceVersion?: number;
  taps?: BatchTapInput[];
  paintStrokes?: BatchPaintInput[];
}

/**
 * Process a client's batched taps and brush strokes inside ONE database transaction.
 * Idempotent via (roundId, deviceId, batchId). Enforces 8 taps/s rate limit,
 * combo streaks, coins, Chisel/Shockwave/Surge, graffiti cooldown/cap, and single-fire Core break.
 */
export async function processBatch(input: ProcessBatchInput) {
  const db = await requireDb();
  const currentRound = await ensureCurrentRound();
  const now = Date.now();
  // Ensure player row exists BEFORE acquiring the shared round lock
  await ensurePlayer(currentRound.id, input.deviceId, input.nickname);

  const result = await db.transaction(async (tx) => {
    // Lock per-player row and record idempotency key BEFORE acquiring the shared round row lock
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
        toasts: ["Your session was removed by the host."],
        shockwaveCells: [] as number[],
        brokenLayers: [] as string[],
      };
    }

    // Idempotency check (runs before acquiring shared round lock)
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

    // Now acquire the shared round lock for the shortest possible critical section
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
    const shockwaveCells: number[] = [];
    const brokenLayers: string[] = [];

    const surgeMult = Number(round.surgeEndsAt || 0) > now ? 2 : 1;
    let stateMutated = false;

    const taps = Array.isArray(input.taps) ? input.taps.slice(0, 24) : [];

    for (let i = 0; i < taps.length; i++) {
      if (status !== "active") break;
      const tap = taps[i];
      // Clamp client tap timestamp within a safe window around server time
      const tapTs =
        typeof tap.ts === "number" && Number.isFinite(tap.ts)
          ? Math.max(now - 30_000, Math.min(now, tap.ts))
          : now;

      // Authoritative 8 taps/sec rate limit (drop extras silently)
      if (pRateStart === 0 || tapTs - pRateStart >= 1000) {
        pRateStart = tapTs;
        pRateCount = 0;
      }
      if (pRateCount >= MAX_TAPS_PER_SECOND) {
        continue;
      }
      pRateCount++;

      // Combo & Coins calculation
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
        immediateToasts.push(`x${pCombo} streak! +${milestoneBonus} coins`);
      }

      // Apply damage to current outermost surviving layer only
      if (currentLayer < SHELL_LAYERS.length) {
        const layer = SHELL_LAYERS[currentLayer];
        const idx = tap.cellIndex;
        const inLayer = idx >= layer.startIndex && idx < layer.startIndex + layer.cellCount;

        if (inLayer && cellHp[idx] > 0) {
          let baseDmg = 1;
          let targetCells = [idx];

          if (pShockwave > 0 && tap.useShockwave !== false) {
            pShockwave -= 1;
            const ring = getNearestCellsInLayer(idx, SHOCKWAVE_RING_COUNT + 1);
            targetCells = ring.filter((c) => cellHp[c] > 0);
            shockwaveCells.push(...targetCells);
            baseDmg = 2; // Shockwave deals solid ring damage
          } else if (pChisel > 0 && tap.useChisel !== false) {
            pChisel -= 1;
            baseDmg = CHISEL_DAMAGE;
          }

          const dmg = baseDmg * surgeMult;
          for (const cIdx of targetCells) {
            if (cellHp[cIdx] <= 0) continue;
            const nextHp = Math.max(0, cellHp[cIdx] - dmg);
            cellHp[cIdx] = nextHp;
            hpChangesMap.set(cIdx, nextHp);
            stateMutated = true;

            if (nextHp === 0 && graffiti[cIdx] !== 0) {
              graffiti[cIdx] = 0;
              delete graffitiOwners[String(cIdx)];
              paintChangesMap.set(cIdx, 0);
            }
          }

          // Check if layer just collapsed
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
            immediateToasts.push(`You broke the ${layer.name} layer`);
            await tx.insert(strataEvents).values({
              roundId: round.id,
              kind: "layer_break",
              message: `${player.nickname} broke the ${layer.name} layer`,
              actorNickname: player.nickname,
            });
          }
        }
      } else if (currentLayer === 5 && coreHp > 0) {
        let baseDmg = 1;
        if (pShockwave > 0 && tap.useShockwave !== false) {
          pShockwave -= 1;
          baseDmg = 6;
        } else if (pChisel > 0 && tap.useChisel !== false) {
          pChisel -= 1;
          baseDmg = CHISEL_DAMAGE;
        }
        const dmg = baseDmg * surgeMult;
        coreHp = Math.max(0, coreHp - dmg);
        stateMutated = true;

        if (coreHp === 0 && status === "active") {
          status = "completed";
          currentLayer = 6;
          winnerDeviceId = player.deviceId;
          winnerNickname = player.nickname;
          claimCode = generateClaimCode();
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

    // Process graffiti brush strokes
    // Process single-tile paint dabs (one tile per dab, free 20-tile refilling tank; painting never breaks tiles)
    const paintStrokes = Array.isArray(input.paintStrokes) ? input.paintStrokes.slice(0, 24) : [];
    let paintedInBatch = 0;
    let sentEmptyTankToast = false;
    let sentShareCapToast = false;
    for (const stroke of paintStrokes) {
      if (status !== "active" || currentLayer >= SHELL_LAYERS.length) break;
      const paletteIndex = Math.max(0, Math.min(16, Math.round(stroke.paletteIndex)));
      const c = stroke.cellIndex;
      const layer = SHELL_LAYERS[currentLayer];
      if (
        !Number.isInteger(c) ||
        c < layer.startIndex ||
        c >= layer.startIndex + layer.cellCount ||
        cellHp[c] <= 0
      ) {
        continue;
      }

      if (graffiti[c] === paletteIndex) continue;

      if (paletteIndex > 0) {
        if (pPaintTank <= 0) {
          if (!sentEmptyTankToast) {
            immediateToasts.push("Paint tank empty. Wait 3s or refill for 15 coins.");
            sentEmptyTankToast = true;
          }
          continue;
        }
        let ownedInLayer = 0;
        for (let k = layer.startIndex; k < layer.startIndex + layer.cellCount; k++) {
          if (graffiti[k] > 0 && graffitiOwners[String(k)] === player.deviceId) {
            ownedInLayer++;
          }
        }
        const maxAllowed = Math.floor(layer.cellCount * GRAFFITI_PLAYER_SHARE_CAP);
        if (graffitiOwners[String(c)] !== player.deviceId && ownedInLayer + 1 > maxAllowed) {
          if (!sentShareCapToast) {
            immediateToasts.push("Give someone else a turn");
            sentShareCapToast = true;
          }
          continue;
        }
        if (pPaintTank === PAINT_TANK_MAX) {
          pPaintTankUpdatedAt = now;
        }
        pPaintTank = Math.max(0, pPaintTank - 1);
        graffiti[c] = paletteIndex;
        graffitiOwners[String(c)] = player.deviceId;
        paintedInBatch++;
      } else {
        // Eraser is always free and does not consume paint tank
        graffiti[c] = 0;
        delete graffitiOwners[String(c)];
      }
      paintChangesMap.set(c, paletteIndex);
      stateMutated = true;
    }

    if (paintedInBatch >= 3 && currentLayer < SHELL_LAYERS.length) {
      const layer = SHELL_LAYERS[currentLayer];
      await tx.insert(strataEvents).values({
        roundId: round.id,
        kind: "paint",
        message: `${player.nickname} painted the ${layer.name}`,
        actorNickname: player.nickname,
      });
    }

    let nextVersion = round.version;
    if (stateMutated) {
      nextVersion = round.version + 1;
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
        })
        .where(eq(strataRounds.id, round.id));

      await tx.insert(strataDeltas).values({
        roundId: round.id,
        version: nextVersion,
        hpChangesJson: JSON.stringify(Array.from(hpChangesMap.entries())),
        paintChangesJson: JSON.stringify(Array.from(paintChangesMap.entries())),
      });

      // Prune old deltas periodically to keep table lean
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
      prizeText: result.round.prizeText,
      charityName: result.round.charityName,
      surgeRemainingMs,
      surgeByNickname: surgeRemainingMs > 0 ? result.round.surgeByNickname : null,
      simEnabled: result.round.simEnabled,
      totalTaps: result.round.totalTaps,
      winner:
        result.round.status === "completed"
          ? {
              nickname: result.round.winnerNickname,
              isMe: result.round.winnerDeviceId === input.deviceId,
              claimCode:
                result.round.winnerDeviceId === input.deviceId ? result.round.claimCode : null,
              prizeChoice: result.round.prizeChoice,
              prizeDelivered: result.round.prizeDelivered,
            }
          : null,
    },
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
      paintTank: tankAfter.tank,
      paintTankMax: PAINT_TANK_MAX,
      paintNextRefillInMs: tankAfter.nextRefillInMs,
      oddOneOutStreak: result.player.oddOneOutStreak,
      isRemoved: result.player.isRemoved,
      toasts: result.toasts,
    },
    shockwaveCells: result.shockwaveCells,
    brokenLayers: result.brokenLayers,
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
    return { ok: false, error: "Player not found in this round." };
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
    return { ok: false, error: "Only the round winner can record a prize choice." };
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
  if (!def) return { ok: false, error: "Unknown power-up." };
  const currentRound = await ensureCurrentRound();
  const now = Date.now();

  let paymentRes = null as Awaited<ReturnType<typeof paymentAdapter.charge>> | null;
  if (method === "demo_paid") {
    paymentRes = await paymentAdapter.charge({
      roundId: currentRound.id,
      deviceId,
      powerupId,
    });
    if (!paymentRes.ok) return { ok: false, error: "Demo payment failed." };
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
        return { ok: false, error: "Not enough coins yet." };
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
        message: `Crowd Surge by ${player.nickname}`,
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
// WORKSHOP: ODD ONE OUT (3 rounds of 8s, rising difficulty, 45s cooldown)
// ============================================================================

export interface OddPuzzleRound {
  roundNum: number;
  baseHue: number;
  baseSat: number;
  baseLight: number;
  oddIndex: number;
  oddHueShift: number;
  oddLightShift: number;
  shape: "circle" | "squircle" | "diamond" | "hex";
  oddShapeScale: number;
  oddRotationDeg: number;
}

export async function startOddOneOut(deviceId: string) {
  const db = await requireDb();
  const round = await ensureCurrentRound();
  const player = await ensurePlayer(round.id, deviceId);
  const now = Date.now();

  const elapsed = now - Number(player.lastOddOneOutAt || 0);
  if (player.lastOddOneOutAt && elapsed < ODD_COOLDOWN_MS) {
    return {
      ok: false,
      cooldownRemainingMs: ODD_COOLDOWN_MS - elapsed,
      error: "Take a short breather before the next Odd One Out.",
    };
  }

  const shapes: OddPuzzleRound["shape"][] = ["circle", "squircle", "diamond", "hex"];
  const puzzles: OddPuzzleRound[] = [];
  const answers: number[] = [];

  for (let r = 1; r <= 3; r++) {
    const oddIndex = Math.floor(Math.random() * 9);
    answers.push(oddIndex);
    const baseHue = Math.floor(Math.random() * 360);
    const baseSat = 58 + Math.floor(Math.random() * 20);
    const baseLight = 48 + Math.floor(Math.random() * 12);
    // Subtlety increases each round
    const hueDelta = r === 1 ? 26 : r === 2 ? 15 : 9;
    const lightDelta = r === 1 ? 11 : r === 2 ? 7 : 5;
    const sign = Math.random() < 0.5 ? 1 : -1;
    puzzles.push({
      roundNum: r,
      baseHue,
      baseSat,
      baseLight,
      oddIndex, // Note: stripped before returning to client!
      oddHueShift: sign * hueDelta,
      oddLightShift: sign * lightDelta,
      shape: shapes[Math.floor(Math.random() * shapes.length)],
      oddShapeScale: r === 1 ? 0.88 : r === 2 ? 0.92 : 0.95,
      oddRotationDeg: r === 1 ? 22 : r === 2 ? 14 : 9,
    });
  }

  const token = crypto.randomBytes(16).toString("hex");
  await db.insert(strataOddAttempts).values({
    token,
    roundId: round.id,
    deviceId,
    answersJson: JSON.stringify(answers),
    completed: false,
    createdAt: now,
  });

  // Send render descriptors for the 9 tiles per round without revealing which index is odd explicitly as a label
  const clientRounds = puzzles.map((p) => ({
    roundNum: p.roundNum,
    shape: p.shape,
    tiles: Array.from({ length: 9 }, (_, i) => {
      const isOdd = i === p.oddIndex;
      const hue = (p.baseHue + (isOdd ? p.oddHueShift : 0) + 360) % 360;
      const light = Math.max(25, Math.min(78, p.baseLight + (isOdd ? p.oddLightShift : 0)));
      return {
        color: `hsl(${hue}, ${p.baseSat}%, ${light}%)`,
        scale: isOdd ? p.oddShapeScale : 1,
        rotationDeg: isOdd ? p.oddRotationDeg : 0,
      };
    }),
  }));

  return {
    ok: true,
    attemptToken: token,
    rounds: clientRounds,
    currentStreak: player.oddOneOutStreak,
  };
}

export async function submitOddOneOut(
  deviceId: string,
  attemptToken: string,
  picks: (number | null)[]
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
      return { ok: false, error: "Attempt not found." };
    }
    if (attempt.completed) {
      return { ok: false, error: "This attempt was already scored." };
    }

    const answers = parseJsonSafe<number[]>(attempt.answersJson, []);
    let correctCount = 0;
    for (let i = 0; i < 3; i++) {
      if (picks[i] === answers[i]) correctCount++;
    }

    const [player] = await tx
      .select()
      .from(strataPlayers)
      .where(and(eq(strataPlayers.roundId, attempt.roundId), eq(strataPlayers.deviceId, deviceId)))
      .for("update");

    if (!player) return { ok: false, error: "Player missing." };

    let coinsAwarded = 0;
    let chiselAwarded = 0;
    let streakBonus = 0;
    let nextStreak = 0;

    if (correctCount === 3) {
      nextStreak = player.oddOneOutStreak + 1;
      streakBonus = nextStreak > 1 ? Math.min(30, (nextStreak - 1) * 10) : 0;
      coinsAwarded = 50 + streakBonus;
      chiselAwarded = CHISEL_CHARGES_PER_BUY;
    } else if (correctCount === 2) {
      nextStreak = 0;
      coinsAwarded = 30;
    } else {
      nextStreak = 0;
    }

    await tx
      .update(strataOddAttempts)
      .set({ completed: true })
      .where(eq(strataOddAttempts.id, attempt.id));

    await tx
      .update(strataPlayers)
      .set({
        coins: player.coins + coinsAwarded,
        coinsEarnedTotal: player.coinsEarnedTotal + coinsAwarded,
        chiselCharges: player.chiselCharges + chiselAwarded,
        oddOneOutStreak: nextStreak,
        lastOddOneOutAt: now,
      })
      .where(eq(strataPlayers.id, player.id));

    return {
      ok: true,
      correctCount,
      coinsAwarded,
      streakBonus,
      freeChisel: chiselAwarded > 0,
      newCoins: player.coins + coinsAwarded,
      newChiselCharges: player.chiselCharges + chiselAwarded,
      nextStreak,
      cooldownMs: ODD_COOLDOWN_MS,
    };
  });
}

// ============================================================================
// WORKSHOP: KIND PROMPT, KIND LINKS & HONOUR SYSTEM
// ============================================================================

export async function createKindLink(deviceId: string, promptIndex?: number) {
  const db = await requireDb();
  const round = await ensureCurrentRound();
  const player = await ensurePlayer(round.id, deviceId);
  const promptText =
    typeof promptIndex === "number" && KIND_PROMPTS[promptIndex]
      ? KIND_PROMPTS[promptIndex]
      : KIND_PROMPTS[Math.floor(Math.random() * KIND_PROMPTS.length)];

  const token = crypto.randomBytes(6).toString("base64url");
  await db.insert(strataKindLinks).values({
    token,
    roundId: round.id,
    senderDeviceId: player.deviceId,
    senderNickname: player.nickname,
    promptText,
  });

  return {
    ok: true,
    token,
    promptText,
    shareMessage:
      "I am playing Shar at a game jam and thought of you. Open this, it takes 5 seconds:",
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
    promptText: link.promptText,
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
      return { ok: false, error: "This Kind Link could not be found." };
    }
    const link = linkRows[0];

    if (link.senderDeviceId === claimerDeviceId) {
      return {
        ok: false,
        selfOpen: true,
        error: "Opening your own link does not count. Send it to someone else.",
      };
    }

    // Check duplicate device claim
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
        message: "You already tapped this link. Welcome back to Shar.",
      };
    }

    // Check sender hourly cap (5 verified links/hr)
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

    // Credit friend +25 starter coins in current active round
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
        coins: 25,
        coinsEarnedTotal: 25,
        pendingToastsJson: JSON.stringify([`Welcome from ${link.senderNickname}! +25 starter coins`]),
        lastSeenAt: now,
      });
    } else {
      await tx
        .update(strataPlayers)
        .set({
          coins: friendRows[0].coins + 25,
          coinsEarnedTotal: friendRows[0].coinsEarnedTotal + 25,
        })
        .where(eq(strataPlayers.id, friendRows[0].id));
    }

    let senderCredited = false;
    if (senderClaimsLastHour < KIND_LINK_MAX_PER_HOUR) {
      // Credit sender +50 coins in active round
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
        toasts.push("Someone opened your link. +50 coins");
        await tx
          .update(strataPlayers)
          .set({
            coins: senderRows[0].coins + 50,
            coinsEarnedTotal: senderRows[0].coinsEarnedTotal + 50,
            pendingToastsJson: JSON.stringify(toasts.slice(-8)),
          })
          .where(eq(strataPlayers.id, senderRows[0].id));
        senderCredited = true;
      }
    }

    return {
      ok: true,
      alreadyClaimed: false,
      friendCoins: 25,
      senderCredited,
      message: "Thank you. You received 25 starter coins.",
    };
  });
}

export async function claimKindHonour(deviceId: string) {
  const db = await requireDb();
  const round = await ensureCurrentRound();
  const now = Date.now();
  const oneHourAgo = now - 60 * 60 * 1000;

  return db.transaction(async (tx) => {
    const recent = await tx
      .select({ cnt: sql<number>`COUNT(*)` })
      .from(strataKindHonours)
      .where(
        and(
          eq(strataKindHonours.deviceId, deviceId),
          gte(strataKindHonours.claimedAt, oneHourAgo)
        )
      );

    if (Number(recent[0]?.cnt ?? 0) >= KIND_HONOUR_MAX_PER_HOUR) {
      return {
        ok: false,
        error: "You have already claimed 2 honour prompts this hour. Send a Kind Link or try again later.",
      };
    }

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
        pendingToastsJson: "[]",
        lastSeenAt: now,
      });
      pRows = await tx
        .select()
        .from(strataPlayers)
        .where(and(eq(strataPlayers.roundId, round.id), eq(strataPlayers.deviceId, deviceId)))
        .for("update");
    }

    await tx.insert(strataKindHonours).values({
      roundId: round.id,
      deviceId,
      claimedAt: now,
    });

    const newCoins = pRows[0].coins + 20;
    await tx
      .update(strataPlayers)
      .set({
        coins: newCoins,
        coinsEarnedTotal: pRows[0].coinsEarnedTotal + 20,
      })
      .where(eq(strataPlayers.id, pRows[0].id));

    return { ok: true, coinsAwarded: 20, newCoins };
  });
}

// ============================================================================
// PAINT TANK REFILL (15 COINS + 1P SPONSOR MATCH)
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
        paintTank: PAINT_TANK_MAX,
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
      return { ok: false, error: `You need ${PAINT_REFILL_COIN_COST} coins to refill paint.` };
    }

    const nextCoins = player.coins - PAINT_REFILL_COIN_COST;
    await tx
      .update(strataPlayers)
      .set({
        coins: nextCoins,
        paintTank: PAINT_TANK_MAX,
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
      paintTank: PAINT_TANK_MAX,
      paintTankMax: PAINT_TANK_MAX,
      paintNextRefillInMs: 0,
      charityTotalPence: Number(totalCharityRows[0]?.total ?? 0),
    };
  });
}

// ============================================================================
// SINGLE-TILE IMAGE STAMPS (20 COINS OR 0.49 GBP DEMO, PENDING HOST APPROVAL)
// ============================================================================

export async function submitStamp(opts: {
  deviceId: string;
  centerCellIndex: number;
  quantisedCells?: [number, number][];
  previewDataUrl: string;
  method?: "coins" | "demo_paid";
}) {
  const db = await requireDb();
  const round = await ensureCurrentRound();
  if (round.status !== "active" || round.currentLayer >= SHELL_LAYERS.length) {
    return { ok: false, error: "Stamps can only be placed on active outer layers." };
  }

  // Validate data URL format & size (~200 KB binary => ~280 KB base64)
  if (!/^data:image\/(png|jpeg|jpg);base64,/i.test(opts.previewDataUrl)) {
    return { ok: false, error: "Please upload a PNG or JPEG image." };
  }
  const b64Part = opts.previewDataUrl.split(",")[1] || "";
  const imgBuf = Buffer.from(b64Part, "base64");
  if (imgBuf.length === 0 || imgBuf.length > 200 * 1024) {
    return { ok: false, error: "Image must be 200 KB or smaller." };
  }
  // Verify image dimensions <= 512x512 from PNG IHDR or JPEG SOF header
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
    return { ok: false, error: "Image dimensions must be 512 px or smaller." };
  }

  const player = await ensurePlayer(round.id, opts.deviceId);
  if (player.isRemoved) {
    return { ok: false, error: "Your session is not active." };
  }

  const layer = SHELL_LAYERS[round.currentLayer];
  const cellHp = base64ToUint8(round.cellHpB64);
  const targetCell = opts.centerCellIndex;
  if (
    !Number.isInteger(targetCell) ||
    targetCell < layer.startIndex ||
    targetCell >= layer.startIndex + layer.cellCount ||
    cellHp[targetCell] <= 0
  ) {
    return { ok: false, error: "Tap an intact tile on the current layer to place your stamp." };
  }

  const method: "coins" | "demo_paid" = opts.method === "demo_paid" ? "demo_paid" : "coins";
  const now = Date.now();
  return db.transaction(async (tx) => {
    const [pRow] = await tx
      .select()
      .from(strataPlayers)
      .where(and(eq(strataPlayers.roundId, round.id), eq(strataPlayers.deviceId, player.deviceId)))
      .for("update");

    if (!pRow) return { ok: false, error: "Player missing." };

    const existingPending = await tx
      .select({ id: strataStamps.id })
      .from(strataStamps)
      .where(
        and(
          eq(strataStamps.roundId, round.id),
          eq(strataStamps.deviceId, player.deviceId),
          eq(strataStamps.status, "pending")
        )
      )
      .limit(1);

    if (existingPending.length > 0) {
      return { ok: false, error: "You already have a stamp waiting for host approval." };
    }

    let paymentRes = null as Awaited<ReturnType<typeof paymentAdapter.charge>> | null;
    if (method === "demo_paid") {
      paymentRes = await paymentAdapter.charge({
        roundId: round.id,
        deviceId: player.deviceId,
        powerupId: "stamp",
      });
      if (!paymentRes.ok) {
        return { ok: false, error: "Demo payment failed." };
      }
    }

    let coins = pRow.coins;
    if (method === "coins") {
      if (coins < STAMP_COIN_COST) {
        return { ok: false, error: `You need ${STAMP_COIN_COST} coins to place a stamp.` };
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
        layerIndex: round.currentLayer,
        quantisedCellsJson: "[]",
        previewDataUrl: opts.previewDataUrl,
        paymentMethod: method,
        coinsSpent: method === "coins" ? STAMP_COIN_COST : 0,
        paidPence: paymentRes ? paymentRes.paidPence : 0,
        status: "pending",
      })
      .$returningId();

    const totalCharityRows = await tx
      .select({ total: sql<number>`COALESCE(SUM(${strataPurchases.charityPence}), 0)` })
      .from(strataPurchases);

    return {
      ok: true,
      stampId: ins.id,
      status: "pending" as const,
      coins,
      charityTotalPence: Number(totalCharityRows[0]?.total ?? 0),
    };
  });
}

export async function reviewStamp(stampId: number, approve: boolean) {
  const db = await requireDb();

  return db.transaction(async (tx) => {
    const [stamp] = await tx
      .select()
      .from(strataStamps)
      .where(eq(strataStamps.id, stampId))
      .for("update");

    if (!stamp || stamp.status !== "pending") {
      return { ok: false, error: "Stamp is no longer pending." };
    }

    const [round] = await tx
      .select()
      .from(strataRounds)
      .where(eq(strataRounds.id, stamp.roundId))
      .for("update");

    if (!approve) {
      // Reject, delete original image, and refund coins if paid with coins
      await tx
        .update(strataStamps)
        .set({
          status: "rejected",
          previewDataUrl: null,
          resolvedAt: new Date(),
        })
        .where(eq(strataStamps.id, stamp.id));

      if (stamp.paymentMethod === "coins" && stamp.coinsSpent > 0) {
        const pRows = await tx
          .select()
          .from(strataPlayers)
          .where(
            and(
              eq(strataPlayers.roundId, stamp.roundId),
              eq(strataPlayers.deviceId, stamp.deviceId)
            )
          )
          .for("update");
        if (pRows.length > 0) {
          await tx
            .update(strataPlayers)
            .set({ coins: pRows[0].coins + stamp.coinsSpent })
            .where(eq(strataPlayers.id, pRows[0].id));
        }
        await queuePlayerToastTx(
          tx,
          stamp.roundId,
          stamp.deviceId,
          `Not approved. ${stamp.coinsSpent} coins refunded.`
        );
        return { ok: true, status: "rejected" as const, refundedCoins: stamp.coinsSpent };
      }

      await queuePlayerToastTx(tx, stamp.roundId, stamp.deviceId, "Not approved");
      return { ok: true, status: "rejected" as const, refundedCoins: 0 };
    }

    // Approve: keep crisp single-tile image on centerCellIndex until that tile breaks
    const cellHp = base64ToUint8(round.cellHpB64);
    const tileAlive =
      stamp.centerCellIndex >= 0 &&
      stamp.centerCellIndex < TOTAL_SHELL_CELLS &&
      cellHp[stamp.centerCellIndex] > 0;

    const nextVersion = round.version + 1;
    await tx
      .update(strataRounds)
      .set({
        version: nextVersion,
      })
      .where(eq(strataRounds.id, round.id));

    await tx.insert(strataDeltas).values({
      roundId: round.id,
      version: nextVersion,
      hpChangesJson: "[]",
      paintChangesJson: "[]",
    });

    const layerName = SHELL_LAYERS[stamp.layerIndex]?.name ?? "sphere";
    await tx.insert(strataEvents).values({
      roundId: round.id,
      kind: "paint",
      message: `${stamp.nickname} stamped a tile on ${layerName}`,
      actorNickname: stamp.nickname,
    });

    await tx
      .update(strataStamps)
      .set({
        status: "approved",
        resolvedAt: new Date(),
      })
      .where(eq(strataStamps.id, stamp.id));

    await queuePlayerToastTx(
      tx,
      stamp.roundId,
      stamp.deviceId,
      tileAlive
        ? "Your stamp is now live on the sphere!"
        : "Approved, though that tile has already broken."
    );

    return { ok: true, status: "approved" as const, appliedCells: tileAlive ? 1 : 0 };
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
}) {
  const db = await requireDb();
  const prev = await ensureCurrentRound();

  const bal = opts.useDemoDefault1x
    ? computeDemoDefaultBalance()
    : computeAutoBalance(opts.expectedPlayers, opts.targetMinutes);

  const cellHp = createInitialCellHp(bal.layerMaxHp);
  const graffiti = createEmptyGraffiti();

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
      coreHp: bal.coreMaxHp,
      coreMaxHp: bal.coreMaxHp,
      graffitiB64: uint8ToBase64(graffiti),
      graffitiOwnersJson: "{}",
      prizeText: (opts.prizeText ?? prev.prizeText).slice(0, 240),
      charityName: (opts.charityName ?? prev.charityName).slice(0, 160),
    })
    .$returningId();

  await db.insert(strataEvents).values({
    roundId: inserted.id,
    kind: "round_start",
    message: opts.startInWaiting
      ? "Sphere prepared. Waiting for host to start."
      : "New round started. Break it together.",
    actorNickname: null,
  });

  return { ok: true, roundId: inserted.id, balance: bal };
}

export async function hostSetRoundStatus(status: "active" | "paused" | "waiting") {
  const db = await requireDb();
  const round = await ensureCurrentRound();
  if (round.status === "completed") {
    return { ok: false, error: "Round is already completed. Start a new round or reset." };
  }
  await db.update(strataRounds).set({ status }).where(eq(strataRounds.id, round.id));
  if (status === "active" && round.status === "waiting") {
    await db.insert(strataEvents).values({
      roundId: round.id,
      kind: "round_start",
      message: "Round live. Break it together.",
      actorNickname: null,
    });
  }
  return { ok: true, status };
}

export async function hostSetSimConfig(opts: {
  simEnabled: boolean;
  simPlayerCount?: number;
  simTapRate?: number;
}) {
  const db = await requireDb();
  const round = await ensureCurrentRound();
  const simPlayerCount =
    opts.simPlayerCount !== undefined
      ? Math.max(1, Math.min(60, Math.round(opts.simPlayerCount)))
      : round.simPlayerCount;
  const simTapRate =
    opts.simTapRate !== undefined
      ? Math.max(0.2, Math.min(8, Number(opts.simTapRate)))
      : round.simTapRate;

  await db
    .update(strataRounds)
    .set({
      simEnabled: opts.simEnabled,
      simPlayerCount,
      simTapRate,
      simLastTickAt: 0,
    })
    .where(eq(strataRounds.id, round.id));

  return { ok: true, simEnabled: opts.simEnabled, simPlayerCount, simTapRate };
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
      return { ok: false, error: "Core is already exposed or broken." };
    }

    const layer = SHELL_LAYERS[round.currentLayer];
    const cellHp = base64ToUint8(round.cellHpB64);
    const graffiti = base64ToUint8(round.graffitiB64);
    const owners = parseJsonSafe<Record<string, string>>(round.graffitiOwnersJson, {});
    const hpChanges: [number, number][] = [];
    const paintChanges: [number, number][] = [];

    for (let i = layer.startIndex; i < layer.startIndex + layer.cellCount; i++) {
      if (cellHp[i] > 0) {
        cellHp[i] = 0;
        hpChanges.push([i, 0]);
      }
      if (graffiti[i] > 0) {
        graffiti[i] = 0;
        delete owners[String(i)];
        paintChanges.push([i, 0]);
      }
    }

    const nextLayer = computeCurrentLayer(cellHp, round.coreHp);
    const nextVersion = round.version + 1;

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
      message: `Host cleared the ${layer.name} layer`,
      actorNickname: "Host",
    });

    return { ok: true, currentLayer: nextLayer };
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
      isSim: strataPlayers.isSim,
      isRemoved: strataPlayers.isRemoved,
      lastSeenAt: strataPlayers.lastSeenAt,
    })
    .from(strataPlayers)
    .where(eq(strataPlayers.roundId, round.id))
    .orderBy(desc(strataPlayers.taps))
    .limit(80);

  const pendingStamps = await db
    .select()
    .from(strataStamps)
    .where(and(eq(strataStamps.roundId, round.id), eq(strataStamps.status, "pending")))
    .orderBy(strataStamps.id);

  const openReports = await db
    .select()
    .from(strataReports)
    .where(and(eq(strataReports.roundId, round.id), eq(strataReports.status, "open")))
    .orderBy(desc(strataReports.id));

  const charityTotalPence = await getCharityTotalPence();
  const roundCharityPence = await getCharityTotalPence(round.id);

  // Health panel metrics (last 10 seconds)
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
      prizeText: round.prizeText,
      charityName: round.charityName,
      winnerNickname: round.winnerNickname,
      claimCode: round.claimCode,
      prizeChoice: round.prizeChoice,
      prizeDelivered: round.prizeDelivered,
      simEnabled: round.simEnabled,
      simPlayerCount: round.simPlayerCount,
      simTapRate: round.simTapRate,
      totalTaps: round.totalTaps,
      graffitiWipes: round.graffitiWipes,
      layersBrokenCount: round.layersBrokenCount,
    },
    charityTotalPence,
    roundCharityPence,
    players,
    pendingStamps: pendingStamps.map((s) => ({
      id: s.id,
      deviceId: s.deviceId,
      nickname: s.nickname,
      centerCellIndex: s.centerCellIndex,
      layerIndex: s.layerIndex,
      previewDataUrl: s.previewDataUrl,
      paymentMethod: s.paymentMethod,
      coinsSpent: s.coinsSpent,
      paidPence: s.paidPence,
      cellCount: 1,
      createdAt: s.createdAt,
    })),
    reports: openReports,
    health: {
      playersSeen10s,
      reqPerSec,
      medianLatencyMs,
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

export async function listSoundSlots() {
  const db = await requireDb();
  return db.select().from(strataSounds);
}
