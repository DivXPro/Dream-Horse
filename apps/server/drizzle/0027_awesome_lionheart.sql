CREATE TABLE `provider_settings` (
	`id` text PRIMARY KEY NOT NULL,
	`workspaceId` text NOT NULL,
	`userId` text NOT NULL,
	`payload` text NOT NULL,
	`updatedAt` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `provider_settings_workspace_idx` ON `provider_settings` (`workspaceId`);