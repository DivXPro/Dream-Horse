CREATE TABLE `assets` (
	`id` text PRIMARY KEY NOT NULL,
	`workspaceId` text NOT NULL,
	`type` text NOT NULL,
	`storagePath` text NOT NULL,
	`mimeType` text NOT NULL,
	`width` integer,
	`height` integer,
	`createdAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `character_relations` (
	`id` text PRIMARY KEY NOT NULL,
	`workspaceId` text NOT NULL,
	`fromCharacterId` text NOT NULL,
	`toCharacterId` text NOT NULL,
	`label` text NOT NULL,
	`createdAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `characters` (
	`id` text PRIMARY KEY NOT NULL,
	`workspaceId` text NOT NULL,
	`name` text NOT NULL,
	`bio` text,
	`attributesJson` text,
	`color` text NOT NULL,
	`avatarAssetId` text,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `local_preferences` (
	`workspaceId` text NOT NULL,
	`key` text NOT NULL,
	`value` text NOT NULL,
	PRIMARY KEY(`workspaceId`, `key`)
);
--> statement-breakpoint
CREATE TABLE `location_relations` (
	`id` text PRIMARY KEY NOT NULL,
	`workspaceId` text NOT NULL,
	`fromLocationId` text NOT NULL,
	`toLocationId` text NOT NULL,
	`label` text NOT NULL,
	`createdAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `locations` (
	`id` text PRIMARY KEY NOT NULL,
	`workspaceId` text NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`groupName` text,
	`imageAssetId` text,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `workspace_snapshot` (
	`workspaceId` text PRIMARY KEY NOT NULL,
	`snapshotBytes` text NOT NULL,
	`frontier` text NOT NULL,
	`version` text NOT NULL,
	`createdAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `workspace_updates` (
	`workspaceId` text NOT NULL,
	`sequence` integer NOT NULL,
	`bytes` text NOT NULL,
	`createdAt` integer NOT NULL,
	PRIMARY KEY(`workspaceId`, `sequence`)
);
