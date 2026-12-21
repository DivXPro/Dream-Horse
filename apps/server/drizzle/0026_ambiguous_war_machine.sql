CREATE TABLE `video_provider_resources` (
	`id` text PRIMARY KEY NOT NULL,
	`workspaceId` text NOT NULL,
	`provider` text NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`status` text NOT NULL,
	`providerTaskId` text,
	`externalId` text,
	`characterId` text,
	`sourceAssetIdsJson` text,
	`errorCode` text,
	`errorMessage` text,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `video_provider_resources_ws_kind_idx` ON `video_provider_resources` (`workspaceId`,`kind`,`createdAt`);--> statement-breakpoint
CREATE INDEX `video_provider_resources_ws_character_idx` ON `video_provider_resources` (`workspaceId`,`characterId`);