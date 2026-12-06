CREATE TABLE `strata_batches` (
	`id` int AUTO_INCREMENT NOT NULL,
	`roundId` int NOT NULL,
	`deviceId` varchar(64) NOT NULL,
	`batchId` varchar(80) NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `strata_batches_id` PRIMARY KEY(`id`),
	CONSTRAINT `strata_batches_unique_idx` UNIQUE(`roundId`,`deviceId`,`batchId`)
);
--> statement-breakpoint
CREATE TABLE `strata_deltas` (
	`id` int AUTO_INCREMENT NOT NULL,
	`roundId` int NOT NULL,
	`version` int NOT NULL,
	`hpChangesJson` text NOT NULL,
	`paintChangesJson` text NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `strata_deltas_id` PRIMARY KEY(`id`),
	CONSTRAINT `strata_deltas_round_ver_idx` UNIQUE(`roundId`,`version`)
);
--> statement-breakpoint
CREATE TABLE `strata_events` (
	`id` int AUTO_INCREMENT NOT NULL,
	`roundId` int NOT NULL,
	`kind` varchar(32) NOT NULL,
	`message` varchar(240) NOT NULL,
	`actorNickname` varchar(32),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `strata_events_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `strata_kind_claims` (
	`id` int AUTO_INCREMENT NOT NULL,
	`token` varchar(32) NOT NULL,
	`senderDeviceId` varchar(64) NOT NULL,
	`claimerDeviceId` varchar(64) NOT NULL,
	`claimedAt` bigint NOT NULL,
	CONSTRAINT `strata_kind_claims_id` PRIMARY KEY(`id`),
	CONSTRAINT `strata_kind_claims_token_claimer_idx` UNIQUE(`token`,`claimerDeviceId`)
);
--> statement-breakpoint
CREATE TABLE `strata_kind_honours` (
	`id` int AUTO_INCREMENT NOT NULL,
	`roundId` int NOT NULL,
	`deviceId` varchar(64) NOT NULL,
	`claimedAt` bigint NOT NULL,
	CONSTRAINT `strata_kind_honours_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `strata_kind_links` (
	`id` int AUTO_INCREMENT NOT NULL,
	`token` varchar(32) NOT NULL,
	`roundId` int NOT NULL,
	`senderDeviceId` varchar(64) NOT NULL,
	`senderNickname` varchar(32) NOT NULL,
	`promptText` varchar(200) NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `strata_kind_links_id` PRIMARY KEY(`id`),
	CONSTRAINT `strata_kind_links_token_unique` UNIQUE(`token`)
);
--> statement-breakpoint
CREATE TABLE `strata_metrics` (
	`id` int AUTO_INCREMENT NOT NULL,
	`latencyMs` int NOT NULL,
	`createdAt` bigint NOT NULL,
	CONSTRAINT `strata_metrics_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `strata_odd_attempts` (
	`id` int AUTO_INCREMENT NOT NULL,
	`token` varchar(48) NOT NULL,
	`roundId` int NOT NULL,
	`deviceId` varchar(64) NOT NULL,
	`answersJson` varchar(64) NOT NULL,
	`completed` boolean NOT NULL DEFAULT false,
	`createdAt` bigint NOT NULL,
	CONSTRAINT `strata_odd_attempts_id` PRIMARY KEY(`id`),
	CONSTRAINT `strata_odd_attempts_token_unique` UNIQUE(`token`)
);
--> statement-breakpoint
CREATE TABLE `strata_players` (
	`id` int AUTO_INCREMENT NOT NULL,
	`roundId` int NOT NULL,
	`deviceId` varchar(64) NOT NULL,
	`nickname` varchar(32) NOT NULL,
	`taps` int NOT NULL DEFAULT 0,
	`tapCoinRemainder` int NOT NULL DEFAULT 0,
	`coins` int NOT NULL DEFAULT 0,
	`coinsEarnedTotal` int NOT NULL DEFAULT 0,
	`combo` int NOT NULL DEFAULT 0,
	`bestCombo` int NOT NULL DEFAULT 0,
	`lastTapAt` bigint NOT NULL DEFAULT 0,
	`rateWindowStart` bigint NOT NULL DEFAULT 0,
	`rateWindowTaps` int NOT NULL DEFAULT 0,
	`chiselCharges` int NOT NULL DEFAULT 0,
	`shockwaveCharges` int NOT NULL DEFAULT 0,
	`oddOneOutStreak` int NOT NULL DEFAULT 0,
	`lastOddOneOutAt` bigint NOT NULL DEFAULT 0,
	`lastBrushAt` bigint NOT NULL DEFAULT 0,
	`brushTimestampsJson` varchar(256) NOT NULL DEFAULT '[]',
	`pendingToastsJson` text NOT NULL,
	`isSim` boolean NOT NULL DEFAULT false,
	`isRemoved` boolean NOT NULL DEFAULT false,
	`lastSeenAt` bigint NOT NULL DEFAULT 0,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `strata_players_id` PRIMARY KEY(`id`),
	CONSTRAINT `strata_players_round_device_idx` UNIQUE(`roundId`,`deviceId`)
);
--> statement-breakpoint
CREATE TABLE `strata_purchases` (
	`id` int AUTO_INCREMENT NOT NULL,
	`roundId` int NOT NULL,
	`deviceId` varchar(64) NOT NULL,
	`nickname` varchar(32) NOT NULL,
	`powerupId` enum('chisel','shockwave','surge') NOT NULL,
	`paymentMethod` enum('coins','demo_paid') NOT NULL,
	`coinsSpent` int NOT NULL DEFAULT 0,
	`paidPence` int NOT NULL DEFAULT 0,
	`charityPence` int NOT NULL DEFAULT 0,
	`providerRef` varchar(80),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `strata_purchases_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `strata_reports` (
	`id` int AUTO_INCREMENT NOT NULL,
	`roundId` int NOT NULL,
	`reportedDeviceId` varchar(64) NOT NULL,
	`reportedNickname` varchar(32) NOT NULL,
	`reporterDeviceId` varchar(64) NOT NULL,
	`reason` varchar(160) NOT NULL DEFAULT '',
	`status` enum('open','resolved') NOT NULL DEFAULT 'open',
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `strata_reports_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `strata_rounds` (
	`id` int AUTO_INCREMENT NOT NULL,
	`isCurrent` boolean NOT NULL DEFAULT true,
	`status` enum('waiting','active','paused','completed') NOT NULL DEFAULT 'active',
	`expectedPlayers` int NOT NULL DEFAULT 30,
	`targetMinutes` double NOT NULL DEFAULT 4,
	`autoBalanceFactor` double NOT NULL DEFAULT 1,
	`currentLayer` int NOT NULL DEFAULT 0,
	`version` int NOT NULL DEFAULT 1,
	`cellHpB64` text NOT NULL,
	`layerMaxHpJson` varchar(128) NOT NULL,
	`coreHp` int NOT NULL DEFAULT 60,
	`coreMaxHp` int NOT NULL DEFAULT 60,
	`graffitiB64` text NOT NULL,
	`graffitiOwnersJson` mediumtext NOT NULL,
	`prizeText` varchar(240) NOT NULL DEFAULT 'A mystery prize from the host',
	`charityName` varchar(160) NOT NULL DEFAULT 'A charity chosen by the crowd',
	`winnerDeviceId` varchar(64),
	`winnerNickname` varchar(32),
	`claimCode` varchar(12),
	`prizeChoice` enum('keep','charity','split'),
	`prizeDelivered` boolean NOT NULL DEFAULT false,
	`surgeEndsAt` bigint NOT NULL DEFAULT 0,
	`surgeByNickname` varchar(32),
	`simEnabled` boolean NOT NULL DEFAULT false,
	`simPlayerCount` int NOT NULL DEFAULT 20,
	`simTapRate` double NOT NULL DEFAULT 2,
	`simLastTickAt` bigint NOT NULL DEFAULT 0,
	`totalTaps` int NOT NULL DEFAULT 0,
	`graffitiWipes` int NOT NULL DEFAULT 0,
	`layersBrokenCount` int NOT NULL DEFAULT 0,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`completedAt` timestamp,
	CONSTRAINT `strata_rounds_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `strata_sounds` (
	`slotKey` varchar(64) NOT NULL,
	`storageKey` varchar(255) NOT NULL,
	`publicUrl` varchar(512) NOT NULL,
	`mimeType` varchar(64) NOT NULL,
	`fileName` varchar(160) NOT NULL,
	`sizeBytes` int NOT NULL,
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `strata_sounds_slotKey` PRIMARY KEY(`slotKey`)
);
--> statement-breakpoint
CREATE TABLE `strata_stamps` (
	`id` int AUTO_INCREMENT NOT NULL,
	`roundId` int NOT NULL,
	`deviceId` varchar(64) NOT NULL,
	`nickname` varchar(32) NOT NULL,
	`centerCellIndex` int NOT NULL,
	`layerIndex` int NOT NULL,
	`quantisedCellsJson` text NOT NULL,
	`previewDataUrl` mediumtext,
	`status` enum('pending','approved','rejected') NOT NULL DEFAULT 'pending',
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`resolvedAt` timestamp,
	CONSTRAINT `strata_stamps_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `strata_events_round_idx` ON `strata_events` (`roundId`,`id`);--> statement-breakpoint
CREATE INDEX `strata_kind_claims_sender_time_idx` ON `strata_kind_claims` (`senderDeviceId`,`claimedAt`);--> statement-breakpoint
CREATE INDEX `strata_kind_honours_device_time_idx` ON `strata_kind_honours` (`deviceId`,`claimedAt`);--> statement-breakpoint
CREATE INDEX `strata_kind_links_sender_idx` ON `strata_kind_links` (`senderDeviceId`);--> statement-breakpoint
CREATE INDEX `strata_metrics_created_idx` ON `strata_metrics` (`createdAt`);--> statement-breakpoint
CREATE INDEX `strata_players_round_seen_idx` ON `strata_players` (`roundId`,`lastSeenAt`);--> statement-breakpoint
CREATE INDEX `strata_purchases_round_idx` ON `strata_purchases` (`roundId`);--> statement-breakpoint
CREATE INDEX `strata_reports_round_idx` ON `strata_reports` (`roundId`,`status`);--> statement-breakpoint
CREATE INDEX `strata_stamps_round_status_idx` ON `strata_stamps` (`roundId`,`status`);--> statement-breakpoint
CREATE INDEX `strata_stamps_player_status_idx` ON `strata_stamps` (`roundId`,`deviceId`,`status`);