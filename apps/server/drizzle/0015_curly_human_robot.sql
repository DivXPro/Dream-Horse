PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_scene3d_scene_library_entries` (
	`workspaceId` text NOT NULL,
	`userId` text DEFAULT 'user_local' NOT NULL,
	`sceneId` text NOT NULL,
	`entryId` text NOT NULL,
	`operationId` text NOT NULL,
	`createdAt` integer NOT NULL,
	PRIMARY KEY(`sceneId`, `entryId`, `operationId`),
	FOREIGN KEY (`sceneId`) REFERENCES `scene3d_scenes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`entryId`) REFERENCES `scene3d_library_entries`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
INSERT INTO `__new_scene3d_scene_library_entries`("workspaceId", "userId", "sceneId", "entryId", "operationId", "createdAt") SELECT "workspaceId", "userId", "sceneId", "entryId", "operationId", "createdAt" FROM `scene3d_scene_library_entries`;--> statement-breakpoint
DROP TABLE `scene3d_scene_library_entries`;--> statement-breakpoint
ALTER TABLE `__new_scene3d_scene_library_entries` RENAME TO `scene3d_scene_library_entries`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `scene3d_scene_library_entries_scene_idx` ON `scene3d_scene_library_entries` (`sceneId`);--> statement-breakpoint
CREATE INDEX `scene3d_scene_library_entries_entry_idx` ON `scene3d_scene_library_entries` (`entryId`);--> statement-breakpoint
ALTER TABLE `scene3d_library_entries` ADD `blobRefsJson` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
UPDATE `scene3d_library_entries` SET `blobRefsJson` = COALESCE((SELECT `json_group_array`(`json_object`('blobId', `scene3d_blob_refs`.`blobId`, 'role', `scene3d_blob_refs`.`role`)) FROM `scene3d_blob_refs` WHERE `scene3d_blob_refs`.`ownerType` = 'library_entry' AND `scene3d_blob_refs`.`ownerId` = `scene3d_library_entries`.`id` AND (`scene3d_blob_refs`.`operationId` = '' OR `scene3d_blob_refs`.`operationId` = `scene3d_library_entries`.`referenceOperationId`)), '[]');