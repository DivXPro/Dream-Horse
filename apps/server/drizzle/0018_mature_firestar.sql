CREATE TABLE `scene3d_write_operations` (
	`id` text PRIMARY KEY NOT NULL,
	`workspaceId` text NOT NULL,
	`userId` text DEFAULT 'user_local' NOT NULL,
	`ownerType` text NOT NULL,
	`ownerId` text NOT NULL,
	`state` text DEFAULT 'pending' NOT NULL,
	`createdAt` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `scene3d_write_operations_owner_idx` ON `scene3d_write_operations` (`ownerType`,`ownerId`);--> statement-breakpoint
INSERT INTO `scene3d_write_operations` ("id", "workspaceId", "userId", "ownerType", "ownerId", "state", "createdAt") SELECT `operationId`, MIN(`workspaceId`), MIN(`userId`), MIN(`ownerType`), MIN(`ownerId`), 'committed', MIN(`createdAt`) FROM `scene3d_blob_refs` GROUP BY `operationId`;--> statement-breakpoint
INSERT INTO `scene3d_write_operations` ("id", "workspaceId", "userId", "ownerType", "ownerId", "state", "createdAt") SELECT `operationId`, MIN(`workspaceId`), MIN(`userId`), 'scene', MIN(`sceneId`), 'committed', MIN(`createdAt`) FROM `scene3d_scene_library_entries` GROUP BY `operationId` ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO `scene3d_write_operations` ("id", "workspaceId", "userId", "ownerType", "ownerId", "state", "createdAt") SELECT `referenceOperationId`, `workspaceId`, `userId`, 'library_entry', `id`, 'committed', `updatedAt` FROM `scene3d_library_entries` WHERE `referenceOperationId` <> '' ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO `scene3d_write_operations` ("id", "workspaceId", "userId", "ownerType", "ownerId", "state", "createdAt") SELECT `referenceOperationId`, `workspaceId`, `userId`, 'scene', `id`, 'committed', `updatedAt` FROM `scene3d_scenes` WHERE `referenceOperationId` <> '' ON CONFLICT DO NOTHING;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_scene3d_blob_refs` (
	`workspaceId` text NOT NULL,
	`userId` text DEFAULT 'user_local' NOT NULL,
	`ownerType` text NOT NULL,
	`ownerId` text NOT NULL,
	`blobId` text NOT NULL,
	`role` text NOT NULL,
	`operationId` text DEFAULT '' NOT NULL,
	`cacheState` text DEFAULT 'pending' NOT NULL,
	`createdAt` integer NOT NULL,
	PRIMARY KEY(`ownerType`, `ownerId`, `blobId`, `role`, `operationId`),
	FOREIGN KEY (`blobId`) REFERENCES `scene3d_blobs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`operationId`) REFERENCES `scene3d_write_operations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_scene3d_blob_refs`("workspaceId", "userId", "ownerType", "ownerId", "blobId", "role", "operationId", "cacheState", "createdAt") SELECT "workspaceId", "userId", "ownerType", "ownerId", "blobId", "role", "operationId", "cacheState", "createdAt" FROM `scene3d_blob_refs`;--> statement-breakpoint
DROP TABLE `scene3d_blob_refs`;--> statement-breakpoint
ALTER TABLE `__new_scene3d_blob_refs` RENAME TO `scene3d_blob_refs`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `scene3d_blob_refs_owner_idx` ON `scene3d_blob_refs` (`ownerType`,`ownerId`);--> statement-breakpoint
CREATE INDEX `scene3d_blob_refs_blob_idx` ON `scene3d_blob_refs` (`blobId`);--> statement-breakpoint
CREATE TABLE `__new_scene3d_scene_library_entries` (
	`workspaceId` text NOT NULL,
	`userId` text DEFAULT 'user_local' NOT NULL,
	`sceneId` text NOT NULL,
	`entryId` text NOT NULL,
	`operationId` text NOT NULL,
	`cacheState` text DEFAULT 'pending' NOT NULL,
	`createdAt` integer NOT NULL,
	PRIMARY KEY(`sceneId`, `entryId`, `operationId`),
	FOREIGN KEY (`sceneId`) REFERENCES `scene3d_scenes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`entryId`) REFERENCES `scene3d_library_entries`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`operationId`) REFERENCES `scene3d_write_operations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_scene3d_scene_library_entries`("workspaceId", "userId", "sceneId", "entryId", "operationId", "cacheState", "createdAt") SELECT "workspaceId", "userId", "sceneId", "entryId", "operationId", "cacheState", "createdAt" FROM `scene3d_scene_library_entries`;--> statement-breakpoint
DROP TABLE `scene3d_scene_library_entries`;--> statement-breakpoint
ALTER TABLE `__new_scene3d_scene_library_entries` RENAME TO `scene3d_scene_library_entries`;--> statement-breakpoint
CREATE INDEX `scene3d_scene_library_entries_scene_idx` ON `scene3d_scene_library_entries` (`sceneId`);--> statement-breakpoint
CREATE INDEX `scene3d_scene_library_entries_entry_idx` ON `scene3d_scene_library_entries` (`entryId`);