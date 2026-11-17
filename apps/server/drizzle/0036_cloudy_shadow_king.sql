CREATE TABLE `character_look_assets` (
	`id` text PRIMARY KEY NOT NULL,
	`dramaId` text NOT NULL,
	`lookId` text NOT NULL,
	`assetId` text NOT NULL,
	`role` text NOT NULL,
	`sortOrder` integer NOT NULL,
	`createdAt` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `character_look_assets_ws_look_idx` ON `character_look_assets` (`dramaId`,`lookId`,`sortOrder`);--> statement-breakpoint
CREATE INDEX `character_look_assets_asset_idx` ON `character_look_assets` (`assetId`);--> statement-breakpoint
CREATE TABLE `character_looks` (
	`id` text PRIMARY KEY NOT NULL,
	`dramaId` text NOT NULL,
	`characterId` text NOT NULL,
	`name` text NOT NULL,
	`stylingNote` text,
	`isDefault` integer DEFAULT false NOT NULL,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `character_looks_ws_character_idx` ON `character_looks` (`dramaId`,`characterId`);--> statement-breakpoint
CREATE UNIQUE INDEX `character_looks_character_default_uidx` ON `character_looks` (`characterId`) WHERE "character_looks"."isDefault";--> statement-breakpoint
ALTER TABLE `video_gen_jobs` ADD `prompt` text;--> statement-breakpoint
ALTER TABLE `video_gen_jobs` ADD `composedPrompt` text;--> statement-breakpoint
ALTER TABLE `video_gen_jobs` ADD `providerPrompt` text;--> statement-breakpoint
ALTER TABLE `video_gen_jobs` ADD `promptEngine` text;--> statement-breakpoint
ALTER TABLE `video_gen_jobs` ADD `subjectBindingsJson` text;--> statement-breakpoint
ALTER TABLE `video_gen_jobs` ADD `subjectDegradedJson` text;--> statement-breakpoint
ALTER TABLE `video_provider_resources` ADD `lookId` text;--> statement-breakpoint
ALTER TABLE `video_provider_resources` ADD `sourceRevision` text;--> statement-breakpoint
ALTER TABLE `video_provider_resources` ADD `providerConfigHash` text;--> statement-breakpoint
ALTER TABLE `video_provider_resources` ADD `attemptCount` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `video_provider_resources` ADD `nextAttemptAt` integer;--> statement-breakpoint
ALTER TABLE `video_provider_resources` ADD `supersededById` text;--> statement-breakpoint
CREATE UNIQUE INDEX `video_provider_resources_subject_version_uidx` ON `video_provider_resources` (`dramaId`,`provider`,`providerConfigHash`,`characterId`,`lookId`,`sourceRevision`);--> statement-breakpoint
CREATE INDEX `video_provider_resources_due_idx` ON `video_provider_resources` (`status`,`nextAttemptAt`);--> statement-breakpoint
-- 存量数据:每个已有人物补一套默认造型,并把旧定妆字段迁移过去。
-- 旧人物字段保留只读兼容,新写入路径只修改默认造型。
INSERT INTO `character_looks` (`id`, `dramaId`, `characterId`, `name`, `stylingNote`, `isDefault`, `createdAt`, `updatedAt`)
SELECT 'look_default_' || `id`, `dramaId`, `id`, '默认造型', `stylingNote`, 1, `createdAt`, `updatedAt`
FROM `characters`;--> statement-breakpoint
INSERT INTO `character_look_assets` (`id`, `dramaId`, `lookId`, `assetId`, `role`, `sortOrder`, `createdAt`)
SELECT 'lookasset_ref_' || `id`, `dramaId`, 'look_default_' || `id`, `stylingAssetId`, 'reference', 0, `createdAt`
FROM `characters`
WHERE `stylingAssetId` IS NOT NULL;--> statement-breakpoint
INSERT INTO `character_look_assets` (`id`, `dramaId`, `lookId`, `assetId`, `role`, `sortOrder`, `createdAt`)
SELECT 'lookasset_3v_' || `id`, `dramaId`, 'look_default_' || `id`, `stylingThreeViewAssetId`, 'three_view', 1, `createdAt`
FROM `characters`
WHERE `stylingThreeViewAssetId` IS NOT NULL;
