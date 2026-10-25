CREATE TABLE `world_settings` (
	`id` text PRIMARY KEY NOT NULL,
	`workspaceId` text NOT NULL,
	`name` text NOT NULL,
	`content` text NOT NULL,
	`sortOrder` integer NOT NULL,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `world_settings_ws_order_idx` ON `world_settings` (`workspaceId`,`sortOrder`,`createdAt`);