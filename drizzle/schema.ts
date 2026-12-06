import {
  bigint,
  boolean,
  double,
  index,
  int,
  mediumtext,
  mysqlEnum,
  mysqlTable,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";

/**
 * Core user table backing starter auth flow (preserved intact).
 */
export const users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: mysqlEnum("role", ["user", "admin"]).default("user").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
});

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;

/**
 * Authoritative shared sphere round state (Autoscale-safe, zero server memory).
 */
export const strataRounds = mysqlTable("strata_rounds", {
  id: int("id").autoincrement().primaryKey(),
  isCurrent: boolean("isCurrent").default(true).notNull(),
  status: mysqlEnum("status", ["waiting", "active", "paused", "completed"])
    .default("active")
    .notNull(),
  expectedPlayers: int("expectedPlayers").default(30).notNull(),
  targetMinutes: double("targetMinutes").default(4).notNull(),
  autoBalanceFactor: double("autoBalanceFactor").default(1).notNull(),
  currentLayer: int("currentLayer").default(0).notNull(),
  version: int("version").default(1).notNull(),
  /** Packed 1,200-byte Uint8Array base64 of current cell HP (0..255) */
  cellHpB64: text("cellHpB64").notNull(),
  /** JSON array of 5 layer max HPs */
  layerMaxHpJson: varchar("layerMaxHpJson", { length: 128 }).notNull(),
  coreHp: int("coreHp").default(60).notNull(),
  coreMaxHp: int("coreMaxHp").default(60).notNull(),
  /** Packed 1,200-byte Uint8Array base64 of palette indices (0 = clear, 1..16 = colour) */
  graffitiB64: text("graffitiB64").notNull(),
  /** JSON map of cellIndex -> owner deviceId for 20% cap & wipe-by-player */
  graffitiOwnersJson: mediumtext("graffitiOwnersJson").notNull(),
  prizeText: varchar("prizeText", { length: 240 })
    .default("a beer or anything from the Corgi Café menu")
    .notNull(),
  secretsJson: mediumtext("secretsJson"),
  prizeDrawStartedAt: bigint("prizeDrawStartedAt", { mode: "number" }).default(0).notNull(),
  lastSecretRevealJson: text("lastSecretRevealJson"),
  charityName: varchar("charityName", { length: 160 })
    .default("A charity chosen by the crowd")
    .notNull(),
  winnerDeviceId: varchar("winnerDeviceId", { length: 64 }),
  winnerNickname: varchar("winnerNickname", { length: 32 }),
  claimCode: varchar("claimCode", { length: 12 }),
  prizeChoice: mysqlEnum("prizeChoice", ["keep", "charity", "split"]),
  prizeDelivered: boolean("prizeDelivered").default(false).notNull(),
  surgeEndsAt: bigint("surgeEndsAt", { mode: "number" }).default(0).notNull(),
  surgeByNickname: varchar("surgeByNickname", { length: 32 }),
  simEnabled: boolean("simEnabled").default(false).notNull(),
  simPlayerCount: int("simPlayerCount").default(20).notNull(),
  simTapRate: double("simTapRate").default(2.0).notNull(),
  simLastTickAt: bigint("simLastTickAt", { mode: "number" }).default(0).notNull(),
  /** small | medium | full. Additive demo preset for host console. */
  demoSize: varchar("demoSize", { length: 16 }).default("full").notNull(),
  recentTapsJson: text("recentTapsJson"),
  totalTaps: int("totalTaps").default(0).notNull(),
  graffitiWipes: int("graffitiWipes").default(0).notNull(),
  layersBrokenCount: int("layersBrokenCount").default(0).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  completedAt: timestamp("completedAt"),
});

export type StrataRound = typeof strataRounds.$inferSelect;

/**
 * Per-round player state keyed by anonymous deviceId.
 */
export const strataPlayers = mysqlTable(
  "strata_players",
  {
    id: int("id").autoincrement().primaryKey(),
    roundId: int("roundId").notNull(),
    deviceId: varchar("deviceId", { length: 64 }).notNull(),
    nickname: varchar("nickname", { length: 32 }).notNull(),
    taps: int("taps").default(0).notNull(),
    tapCoinRemainder: int("tapCoinRemainder").default(0).notNull(),
    coins: int("coins").default(0).notNull(),
    gems: int("gems").default(0).notNull(),
    coinsEarnedTotal: int("coinsEarnedTotal").default(0).notNull(),
    combo: int("combo").default(0).notNull(),
    bestCombo: int("bestCombo").default(0).notNull(),
    lastTapAt: bigint("lastTapAt", { mode: "number" }).default(0).notNull(),
    rateWindowStart: bigint("rateWindowStart", { mode: "number" }).default(0).notNull(),
    rateWindowTaps: int("rateWindowTaps").default(0).notNull(),
    chiselCharges: int("chiselCharges").default(0).notNull(),
    shockwaveCharges: int("shockwaveCharges").default(0).notNull(),
    paintTank: int("paintTank").default(100).notNull(),
    paintTankUpdatedAt: bigint("paintTankUpdatedAt", { mode: "number" }).default(0).notNull(),
    oddOneOutStreak: int("oddOneOutStreak").default(0).notNull(),
    lastOddOneOutAt: bigint("lastOddOneOutAt", { mode: "number" }).default(0).notNull(),
    lastGameType: varchar("lastGameType", { length: 32 }),
    lastBrushAt: bigint("lastBrushAt", { mode: "number" }).default(0).notNull(),
    brushTimestampsJson: varchar("brushTimestampsJson", { length: 256 }).default("[]").notNull(),
    pendingToastsJson: text("pendingToastsJson").notNull(),
    isSim: boolean("isSim").default(false).notNull(),
    isRemoved: boolean("isRemoved").default(false).notNull(),
    lastSeenAt: bigint("lastSeenAt", { mode: "number" }).default(0).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => ({
    roundDeviceIdx: uniqueIndex("strata_players_round_device_idx").on(
      table.roundId,
      table.deviceId
    ),
    roundLastSeenIdx: index("strata_players_round_seen_idx").on(table.roundId, table.lastSeenAt),
  })
);

export type StrataPlayer = typeof strataPlayers.$inferSelect;

/**
 * Idempotent batch log preventing double-counting on Wi-Fi retries.
 */
export const strataBatches = mysqlTable(
  "strata_batches",
  {
    id: int("id").autoincrement().primaryKey(),
    roundId: int("roundId").notNull(),
    deviceId: varchar("deviceId", { length: 64 }).notNull(),
    batchId: varchar("batchId", { length: 80 }).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => ({
    uniqueBatchIdx: uniqueIndex("strata_batches_unique_idx").on(
      table.roundId,
      table.deviceId,
      table.batchId
    ),
  })
);

/**
 * Compact per-version delta log so clients only fetch changed cells (< 3 KB).
 */
export const strataDeltas = mysqlTable(
  "strata_deltas",
  {
    id: int("id").autoincrement().primaryKey(),
    roundId: int("roundId").notNull(),
    version: int("version").notNull(),
    /** JSON array of [cellIndex, newHp] pairs */
    hpChangesJson: text("hpChangesJson").notNull(),
    /** JSON array of [cellIndex, newPaletteIndex] pairs */
    paintChangesJson: text("paintChangesJson").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => ({
    roundVersionIdx: uniqueIndex("strata_deltas_round_ver_idx").on(table.roundId, table.version),
  })
);

/**
 * Live event ticker for /screen and notifications.
 */
export const strataEvents = mysqlTable(
  "strata_events",
  {
    id: int("id").autoincrement().primaryKey(),
    roundId: int("roundId").notNull(),
    kind: varchar("kind", { length: 32 }).notNull(),
    message: varchar("message", { length: 240 }).notNull(),
    actorNickname: varchar("actorNickname", { length: 32 }),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => ({
    roundEventIdx: index("strata_events_round_idx").on(table.roundId, table.id),
  })
);

/**
 * Power-up purchases (coin or demo paid) and charity ledger.
 */
export const strataPurchases = mysqlTable(
  "strata_purchases",
  {
    id: int("id").autoincrement().primaryKey(),
    roundId: int("roundId").notNull(),
    deviceId: varchar("deviceId", { length: 64 }).notNull(),
    nickname: varchar("nickname", { length: 32 }).notNull(),
    powerupId: varchar("powerupId", { length: 32 }).notNull(),
    paymentMethod: mysqlEnum("paymentMethod", ["coins", "demo_paid"]).notNull(),
    coinsSpent: int("coinsSpent").default(0).notNull(),
    paidPence: int("paidPence").default(0).notNull(),
    charityPence: int("charityPence").default(0).notNull(),
    charitySource: varchar("charitySource", { length: 64 }).default("Demo payment").notNull(),
    providerRef: varchar("providerRef", { length: 80 }),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => ({
    roundPurchaseIdx: index("strata_purchases_round_idx").on(table.roundId),
  })
);

/**
 * Kind Links created by players.
 */
export const strataKindLinks = mysqlTable(
  "strata_kind_links",
  {
    id: int("id").autoincrement().primaryKey(),
    token: varchar("token", { length: 32 }).notNull().unique(),
    roundId: int("roundId").notNull(),
    senderDeviceId: varchar("senderDeviceId", { length: 64 }).notNull(),
    senderNickname: varchar("senderNickname", { length: 32 }).notNull(),
    promptText: varchar("promptText", { length: 200 }).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => ({
    senderIdx: index("strata_kind_links_sender_idx").on(table.senderDeviceId),
  })
);

/**
 * Verified claims on Kind Links (one per device, never self).
 */
export const strataKindClaims = mysqlTable(
  "strata_kind_claims",
  {
    id: int("id").autoincrement().primaryKey(),
    token: varchar("token", { length: 32 }).notNull(),
    senderDeviceId: varchar("senderDeviceId", { length: 64 }).notNull(),
    claimerDeviceId: varchar("claimerDeviceId", { length: 64 }).notNull(),
    claimedAt: bigint("claimedAt", { mode: "number" }).notNull(),
  },
  (table) => ({
    tokenClaimerIdx: uniqueIndex("strata_kind_claims_token_claimer_idx").on(
      table.token,
      table.claimerDeviceId
    ),
    senderTimeIdx: index("strata_kind_claims_sender_time_idx").on(
      table.senderDeviceId,
      table.claimedAt
    ),
  })
);

/**
 * Honour-system Kind Prompt completions (max 2 per hour).
 */
export const strataKindHonours = mysqlTable(
  "strata_kind_honours",
  {
    id: int("id").autoincrement().primaryKey(),
    roundId: int("roundId").notNull(),
    deviceId: varchar("deviceId", { length: 64 }).notNull(),
    claimedAt: bigint("claimedAt", { mode: "number" }).notNull(),
  },
  (table) => ({
    deviceTimeIdx: index("strata_kind_honours_device_time_idx").on(
      table.deviceId,
      table.claimedAt
    ),
  })
);

/**
 * Server-issued Odd One Out attempts (45s cooldown, server-verified answers).
 */
export const strataOddAttempts = mysqlTable("strata_odd_attempts", {
  id: int("id").autoincrement().primaryKey(),
  token: varchar("token", { length: 48 }).notNull().unique(),
  roundId: int("roundId").notNull(),
  deviceId: varchar("deviceId", { length: 64 }).notNull(),
  gameType: varchar("gameType", { length: 32 }).default("colour_clash").notNull(),
  answersJson: text("answersJson").notNull(),
  completed: boolean("completed").default(false).notNull(),
  createdAt: bigint("createdAt", { mode: "number" }).notNull(),
});

/**
 * Pending image stamps waiting for Host approval. Raw image is deleted after approve/reject.
 */
export const strataStamps = mysqlTable(
  "strata_stamps",
  {
    id: int("id").autoincrement().primaryKey(),
    roundId: int("roundId").notNull(),
    deviceId: varchar("deviceId", { length: 64 }).notNull(),
    nickname: varchar("nickname", { length: 32 }).notNull(),
    centerCellIndex: int("centerCellIndex").notNull(),
    layerIndex: int("layerIndex").notNull(),
    /** Legacy field retained for compatibility; single-tile stamps use centerCellIndex + image */
    quantisedCellsJson: text("quantisedCellsJson").notNull(),
    /** Uploaded PNG/JPEG data URL shown on the single hexagon tile when approved; cleared if rejected */
    previewDataUrl: mediumtext("previewDataUrl"),
    paymentMethod: mysqlEnum("paymentMethod", ["coins", "demo_paid"]).default("coins").notNull(),
    coinsSpent: int("coinsSpent").default(0).notNull(),
    paidPence: int("paidPence").default(0).notNull(),
    status: mysqlEnum("status", ["pending", "approved", "rejected"])
      .default("pending")
      .notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    resolvedAt: timestamp("resolvedAt"),
  },
  (table) => ({
    roundStatusIdx: index("strata_stamps_round_status_idx").on(table.roundId, table.status),
    playerStatusIdx: index("strata_stamps_player_status_idx").on(
      table.roundId,
      table.deviceId,
      table.status
    ),
  })
);

/**
 * Nickname moderation reports shown on /host.
 */
export const strataReports = mysqlTable(
  "strata_reports",
  {
    id: int("id").autoincrement().primaryKey(),
    roundId: int("roundId").notNull(),
    reportedDeviceId: varchar("reportedDeviceId", { length: 64 }).notNull(),
    reportedNickname: varchar("reportedNickname", { length: 32 }).notNull(),
    reporterDeviceId: varchar("reporterDeviceId", { length: 64 }).notNull(),
    reason: varchar("reason", { length: 160 }).default("").notNull(),
    status: mysqlEnum("status", ["open", "resolved"]).default("open").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => ({
    roundReportIdx: index("strata_reports_round_idx").on(table.roundId, table.status),
  })
);

/**
 * Persistent Sound Slots uploaded via /host/sounds (stored in object storage).
 */
export const strataSounds = mysqlTable("strata_sounds", {
  slotKey: varchar("slotKey", { length: 64 }).primaryKey(),
  storageKey: varchar("storageKey", { length: 255 }).notNull(),
  publicUrl: varchar("publicUrl", { length: 512 }).notNull(),
  mimeType: varchar("mimeType", { length: 64 }).notNull(),
  fileName: varchar("fileName", { length: 160 }).notNull(),
  sizeBytes: int("sizeBytes").notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

/**
 * Lightweight request telemetry for /host health panel (DB-backed for Autoscale).
 */
export const strataMetrics = mysqlTable(
  "strata_metrics",
  {
    id: int("id").autoincrement().primaryKey(),
    latencyMs: int("latencyMs").notNull(),
    createdAt: bigint("createdAt", { mode: "number" }).notNull(),
  },
  (table) => ({
    createdIdx: index("strata_metrics_created_idx").on(table.createdAt),
  })
);

/**
 * Freehand brush strokes per tile (128x128 UV space, synced via versioned polling).
 */
export const strataDrawStrokes = mysqlTable(
  "strata_draw_strokes",
  {
    id: int("id").autoincrement().primaryKey(),
    roundId: int("roundId").notNull(),
    version: int("version").notNull(),
    cellIndex: int("cellIndex").notNull(),
    deviceId: varchar("deviceId", { length: 64 }).notNull(),
    colorIndex: int("colorIndex").notNull(),
    brushSize: int("brushSize").default(1).notNull(),
    pointsJson: text("pointsJson").notNull(),
    erased: boolean("erased").default(false).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => ({
    roundVersionIdx: index("strata_draw_strokes_round_ver_idx").on(table.roundId, table.version),
    roundCellIdx: index("strata_draw_strokes_round_cell_idx").on(table.roundId, table.cellIndex),
    roundDeviceIdx: index("strata_draw_strokes_round_dev_idx").on(table.roundId, table.deviceId),
  })
);

/**
 * Multi-variant uploaded audio clips per logical sound slot.
 */
export const strataSoundVariants = mysqlTable(
  "strata_sound_variants",
  {
    id: int("id").autoincrement().primaryKey(),
    slotKey: varchar("slotKey", { length: 64 }).notNull(),
    storageKey: varchar("storageKey", { length: 255 }).notNull(),
    publicUrl: varchar("publicUrl", { length: 512 }).notNull(),
    mimeType: varchar("mimeType", { length: 64 }).notNull(),
    fileName: varchar("fileName", { length: 160 }).notNull(),
    sizeBytes: int("sizeBytes").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => ({
    slotIdx: index("strata_sound_variants_slot_idx").on(table.slotKey),
  })
);

/**
 * Per-slot mixer volume levels persisted for /host/sounds and live clients.
 */
export const strataSoundSettings = mysqlTable("strata_sound_settings", {
  slotKey: varchar("slotKey", { length: 64 }).primaryKey(),
  volume: double("volume").default(1).notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

/**
 * Host-uploaded meme pool for secret tiles (placeholders live in /memes).
 */
export const strataMemes = mysqlTable("strata_memes", {
  id: int("id").autoincrement().primaryKey(),
  publicUrl: mediumtext("publicUrl").notNull(),
  mimeType: varchar("mimeType", { length: 64 }).notNull(),
  fileName: varchar("fileName", { length: 160 }).notNull(),
  sizeBytes: int("sizeBytes").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type StrataMeme = typeof strataMemes.$inferSelect;
