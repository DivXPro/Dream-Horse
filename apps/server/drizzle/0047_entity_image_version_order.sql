CREATE TABLE `__new_entity_image_versions` (
	`sequence` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`dramaId` text NOT NULL,
	`userId` text NOT NULL,
	`entityId` text NOT NULL,
	`slot` text NOT NULL,
	`assetId` text NOT NULL,
	FOREIGN KEY (`assetId`) REFERENCES `assets`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_entity_image_versions`("sequence", "dramaId", "userId", "entityId", "slot", "assetId") SELECT rowid, "dramaId", "userId", "entityId", "slot", "assetId" FROM `entity_image_versions`;--> statement-breakpoint
DROP TABLE `entity_image_versions`;--> statement-breakpoint
ALTER TABLE `__new_entity_image_versions` RENAME TO `entity_image_versions`;--> statement-breakpoint
CREATE UNIQUE INDEX `entity_image_versions_slot_asset_uidx` ON `entity_image_versions` (`dramaId`,`slot`,`entityId`,`assetId`);--> statement-breakpoint
CREATE INDEX `entity_image_versions_asset_idx` ON `entity_image_versions` (`assetId`);
