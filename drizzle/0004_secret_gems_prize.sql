ALTER TABLE `strata_players` ADD `gems` int NOT NULL DEFAULT 0;--> statement-breakpoint
ALTER TABLE `strata_rounds` ADD `secretsJson` mediumtext;--> statement-breakpoint
ALTER TABLE `strata_rounds` ADD `prizeDrawStartedAt` bigint NOT NULL DEFAULT 0;--> statement-breakpoint
ALTER TABLE `strata_rounds` ADD `lastSecretRevealJson` text;--> statement-breakpoint
CREATE TABLE `strata_memes` (
	`id` int AUTO_INCREMENT NOT NULL,
	`publicUrl` mediumtext NOT NULL,
	`mimeType` varchar(64) NOT NULL,
	`fileName` varchar(160) NOT NULL,
	`sizeBytes` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `strata_memes_id` PRIMARY KEY(`id`)
);
