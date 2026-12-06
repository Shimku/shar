ALTER TABLE `strata_rounds` ADD `demoSize` varchar(16) NOT NULL DEFAULT 'full';--> statement-breakpoint
ALTER TABLE `strata_rounds` ADD `prizeDrawStartedAt` bigint NOT NULL DEFAULT 0;--> statement-breakpoint
ALTER TABLE `strata_rounds` ADD `recentTapsJson` text;
