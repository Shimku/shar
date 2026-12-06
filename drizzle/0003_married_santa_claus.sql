CREATE TABLE `strata_draw_strokes` (
	`id` int AUTO_INCREMENT NOT NULL,
	`roundId` int NOT NULL,
	`version` int NOT NULL,
	`cellIndex` int NOT NULL,
	`deviceId` varchar(64) NOT NULL,
	`colorIndex` int NOT NULL,
	`brushSize` int NOT NULL DEFAULT 1,
	`pointsJson` text NOT NULL,
	`erased` boolean NOT NULL DEFAULT false,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `strata_draw_strokes_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `strata_sound_settings` (
	`slotKey` varchar(64) NOT NULL,
	`volume` double NOT NULL DEFAULT 1,
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `strata_sound_settings_slotKey` PRIMARY KEY(`slotKey`)
);
--> statement-breakpoint
CREATE TABLE `strata_sound_variants` (
	`id` int AUTO_INCREMENT NOT NULL,
	`slotKey` varchar(64) NOT NULL,
	`storageKey` varchar(255) NOT NULL,
	`publicUrl` varchar(512) NOT NULL,
	`mimeType` varchar(64) NOT NULL,
	`fileName` varchar(160) NOT NULL,
	`sizeBytes` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `strata_sound_variants_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `strata_odd_attempts` MODIFY COLUMN `answersJson` text NOT NULL;--> statement-breakpoint
ALTER TABLE `strata_players` MODIFY COLUMN `paintTank` int NOT NULL DEFAULT 100;--> statement-breakpoint
ALTER TABLE `strata_odd_attempts` ADD `gameType` varchar(32) DEFAULT 'colour_clash' NOT NULL;--> statement-breakpoint
ALTER TABLE `strata_players` ADD `lastGameType` varchar(32);--> statement-breakpoint
CREATE INDEX `strata_draw_strokes_round_ver_idx` ON `strata_draw_strokes` (`roundId`,`version`);--> statement-breakpoint
CREATE INDEX `strata_draw_strokes_round_cell_idx` ON `strata_draw_strokes` (`roundId`,`cellIndex`);--> statement-breakpoint
CREATE INDEX `strata_draw_strokes_round_dev_idx` ON `strata_draw_strokes` (`roundId`,`deviceId`);--> statement-breakpoint
CREATE INDEX `strata_sound_variants_slot_idx` ON `strata_sound_variants` (`slotKey`);