CREATE TABLE `media_directories` (
	`dramaId` text NOT NULL,
	`userId` text NOT NULL,
	`id` text NOT NULL,
	`name` text NOT NULL,
	`archived` integer DEFAULT false NOT NULL,
	`createdAt` integer NOT NULL,
	PRIMARY KEY(`dramaId`, `userId`, `id`)
);
--> statement-breakpoint
CREATE TABLE `media_directory_entries` (
	`dramaId` text NOT NULL,
	`userId` text NOT NULL,
	`directoryId` text NOT NULL,
	`entryId` text NOT NULL,
	PRIMARY KEY(`entryId`, `directoryId`),
	FOREIGN KEY (`entryId`) REFERENCES `media_entries`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `media_directory_entries_user_idx` ON `media_directory_entries` (`userId`,`directoryId`);--> statement-breakpoint
CREATE TABLE `media_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`dramaId` text NOT NULL,
	`userId` text NOT NULL,
	`title` text NOT NULL,
	`createdAt` integer NOT NULL,
	FOREIGN KEY (`dramaId`) REFERENCES `dramas`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `media_entries_user_idx` ON `media_entries` (`userId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `media_entries_drama_idx` ON `media_entries` (`dramaId`);--> statement-breakpoint
CREATE TABLE `media_entry_assets` (
	`dramaId` text NOT NULL,
	`userId` text NOT NULL,
	`entryId` text NOT NULL,
	`assetId` text NOT NULL,
	`role` text,
	`position` integer NOT NULL,
	PRIMARY KEY(`entryId`, `assetId`),
	FOREIGN KEY (`entryId`) REFERENCES `media_entries`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`assetId`) REFERENCES `assets`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `media_entry_assets_asset_idx` ON `media_entry_assets` (`assetId`);