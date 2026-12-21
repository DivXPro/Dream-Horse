ALTER TABLE `characters` ADD `voiceResourceId` text;--> statement-breakpoint
ALTER TABLE `video_provider_resources` ADD `origin` text DEFAULT 'custom' NOT NULL;--> statement-breakpoint
ALTER TABLE `video_provider_resources` ADD `sampleAssetId` text;--> statement-breakpoint
CREATE UNIQUE INDEX `video_provider_resources_preset_idx` ON `video_provider_resources` (`dramaId`,`provider`,`kind`,`origin`,`externalId`);
