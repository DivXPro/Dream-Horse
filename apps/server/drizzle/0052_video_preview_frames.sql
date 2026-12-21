ALTER TABLE `assets` ADD `sourceVideoAssetId` text REFERENCES assets(id) ON DELETE SET NULL;--> statement-breakpoint
CREATE INDEX `assets_source_video_idx` ON `assets` (`sourceVideoAssetId`);
