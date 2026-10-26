CREATE TABLE `props` (
	`id` text PRIMARY KEY NOT NULL,
	`workspaceId` text NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`category` text,
	`imageAssetId` text,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL
);
