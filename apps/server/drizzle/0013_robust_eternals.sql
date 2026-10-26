CREATE TABLE `scene3d_blob_grants` (
	`workspaceId` text NOT NULL,
	`userId` text DEFAULT 'user_local' NOT NULL,
	`blobId` text NOT NULL,
	`createdAt` integer NOT NULL,
	PRIMARY KEY(`workspaceId`, `blobId`),
	FOREIGN KEY (`blobId`) REFERENCES `scene3d_blobs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `scene3d_blob_grants_blob_idx` ON `scene3d_blob_grants` (`blobId`);--> statement-breakpoint
INSERT INTO `scene3d_blob_grants` (`workspaceId`, `userId`, `blobId`, `createdAt`) SELECT `workspaceId`, `userId`, `id`, `createdAt` FROM `scene3d_blobs`;--> statement-breakpoint
CREATE TABLE `scene3d_scene_library_entries` (
	`workspaceId` text NOT NULL,
	`userId` text DEFAULT 'user_local' NOT NULL,
	`sceneId` text NOT NULL,
	`entryId` text NOT NULL,
	`operationId` text NOT NULL,
	`createdAt` integer NOT NULL,
	PRIMARY KEY(`sceneId`, `entryId`, `operationId`),
	FOREIGN KEY (`sceneId`) REFERENCES `scene3d_scenes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`entryId`) REFERENCES `scene3d_library_entries`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `scene3d_scene_library_entries_scene_idx` ON `scene3d_scene_library_entries` (`sceneId`);--> statement-breakpoint
CREATE INDEX `scene3d_scene_library_entries_entry_idx` ON `scene3d_scene_library_entries` (`entryId`);--> statement-breakpoint
INSERT INTO `scene3d_scene_library_entries` (`workspaceId`, `userId`, `sceneId`, `entryId`, `operationId`, `createdAt`) SELECT `scene3d_scenes`.`workspaceId`, `scene3d_scenes`.`userId`, `scene3d_scenes`.`id`, `json_each`.`value`, '', `scene3d_scenes`.`createdAt` FROM `scene3d_scenes`, `json_each`(`scene3d_scenes`.`libraryEntryIdsJson`) JOIN `scene3d_library_entries` ON `scene3d_library_entries`.`id` = `json_each`.`value`;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_scene3d_blob_refs` (
	`workspaceId` text NOT NULL,
	`userId` text DEFAULT 'user_local' NOT NULL,
	`ownerType` text NOT NULL,
	`ownerId` text NOT NULL,
	`blobId` text NOT NULL,
	`role` text NOT NULL,
	`operationId` text DEFAULT '' NOT NULL,
	`createdAt` integer NOT NULL,
	PRIMARY KEY(`ownerType`, `ownerId`, `blobId`, `role`, `operationId`),
	FOREIGN KEY (`blobId`) REFERENCES `scene3d_blobs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_scene3d_blob_refs`("workspaceId", "userId", "ownerType", "ownerId", "blobId", "role", "createdAt") SELECT "workspaceId", "userId", "ownerType", "ownerId", "blobId", "role", "createdAt" FROM `scene3d_blob_refs`;--> statement-breakpoint
DROP TABLE `scene3d_blob_refs`;--> statement-breakpoint
ALTER TABLE `__new_scene3d_blob_refs` RENAME TO `scene3d_blob_refs`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `scene3d_blob_refs_owner_idx` ON `scene3d_blob_refs` (`ownerType`,`ownerId`);--> statement-breakpoint
CREATE INDEX `scene3d_blob_refs_blob_idx` ON `scene3d_blob_refs` (`blobId`);