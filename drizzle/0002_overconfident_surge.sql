ALTER TABLE `strata_purchases` MODIFY COLUMN `powerupId` varchar(32) NOT NULL;--> statement-breakpoint
ALTER TABLE `strata_players` ADD `paintTank` int DEFAULT 20 NOT NULL;--> statement-breakpoint
ALTER TABLE `strata_players` ADD `paintTankUpdatedAt` bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `strata_purchases` ADD `charitySource` varchar(64) DEFAULT 'Demo payment' NOT NULL;--> statement-breakpoint
ALTER TABLE `strata_stamps` ADD `paymentMethod` enum('coins','demo_paid') DEFAULT 'coins' NOT NULL;--> statement-breakpoint
ALTER TABLE `strata_stamps` ADD `coinsSpent` int DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `strata_stamps` ADD `paidPence` int DEFAULT 0 NOT NULL;