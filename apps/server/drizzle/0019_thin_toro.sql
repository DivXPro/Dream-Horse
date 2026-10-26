CREATE TABLE `scene3d_clone_groups` (
	`id` text PRIMARY KEY NOT NULL,
	`workspaceId` text NOT NULL,
	`userId` text DEFAULT 'user_local' NOT NULL,
	`state` text DEFAULT 'pending' NOT NULL,
	`createdAt` integer NOT NULL,
	`committedAt` integer
);
--> statement-breakpoint
ALTER TABLE `scene3d_library_entries` ADD `cloneGroupId` text REFERENCES scene3d_clone_groups(id) ON DELETE CASCADE;--> statement-breakpoint
CREATE INDEX `scene3d_library_entries_clone_group_idx` ON `scene3d_library_entries` (`cloneGroupId`);--> statement-breakpoint
ALTER TABLE `scene3d_scenes` ADD `cloneGroupId` text REFERENCES scene3d_clone_groups(id) ON DELETE CASCADE;--> statement-breakpoint
CREATE INDEX `scene3d_scenes_clone_group_idx` ON `scene3d_scenes` (`cloneGroupId`);