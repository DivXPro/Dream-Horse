ALTER TABLE `workspaces` RENAME TO `dramas`;
--> statement-breakpoint
ALTER TABLE `workspace_snapshot` RENAME TO `drama_snapshot`;
--> statement-breakpoint
ALTER TABLE `workspace_updates` RENAME TO `drama_updates`;
--> statement-breakpoint
ALTER TABLE `drama_snapshot` RENAME COLUMN `workspaceId` TO `dramaId`;
--> statement-breakpoint
ALTER TABLE `drama_updates` RENAME COLUMN `workspaceId` TO `dramaId`;
--> statement-breakpoint
ALTER TABLE `local_preferences` RENAME COLUMN `workspaceId` TO `dramaId`;
--> statement-breakpoint
ALTER TABLE `characters` RENAME COLUMN `workspaceId` TO `dramaId`;
--> statement-breakpoint
ALTER TABLE `locations` RENAME COLUMN `workspaceId` TO `dramaId`;
--> statement-breakpoint
ALTER TABLE `props` RENAME COLUMN `workspaceId` TO `dramaId`;
--> statement-breakpoint
ALTER TABLE `world_settings` RENAME COLUMN `workspaceId` TO `dramaId`;
--> statement-breakpoint
ALTER TABLE `character_relations` RENAME COLUMN `workspaceId` TO `dramaId`;
--> statement-breakpoint
ALTER TABLE `location_relations` RENAME COLUMN `workspaceId` TO `dramaId`;
--> statement-breakpoint
ALTER TABLE `assets` RENAME COLUMN `workspaceId` TO `dramaId`;
--> statement-breakpoint
ALTER TABLE `video_gen_jobs` RENAME COLUMN `workspaceId` TO `dramaId`;
--> statement-breakpoint
ALTER TABLE `video_provider_resources` RENAME COLUMN `workspaceId` TO `dramaId`;
--> statement-breakpoint
ALTER TABLE `provider_settings` RENAME COLUMN `workspaceId` TO `dramaId`;
--> statement-breakpoint
ALTER TABLE `image_gen_jobs` RENAME COLUMN `workspaceId` TO `dramaId`;
--> statement-breakpoint
ALTER TABLE `agent_sessions` RENAME COLUMN `workspaceId` TO `dramaId`;
--> statement-breakpoint
ALTER TABLE `agent_attachments` RENAME COLUMN `workspaceId` TO `dramaId`;
--> statement-breakpoint
ALTER TABLE `agent_attachment_quota_reservations` RENAME COLUMN `workspaceId` TO `dramaId`;
--> statement-breakpoint
ALTER TABLE `scene3d_clone_groups` RENAME COLUMN `workspaceId` TO `dramaId`;
--> statement-breakpoint
ALTER TABLE `scene3d_scenes` RENAME COLUMN `workspaceId` TO `dramaId`;
--> statement-breakpoint
ALTER TABLE `scene3d_library_entries` RENAME COLUMN `workspaceId` TO `dramaId`;
--> statement-breakpoint
ALTER TABLE `scene3d_blobs` RENAME COLUMN `workspaceId` TO `dramaId`;
--> statement-breakpoint
ALTER TABLE `scene3d_blob_grants` RENAME COLUMN `workspaceId` TO `dramaId`;
--> statement-breakpoint
ALTER TABLE `scene3d_write_operations` RENAME COLUMN `workspaceId` TO `dramaId`;
--> statement-breakpoint
ALTER TABLE `scene3d_blob_refs` RENAME COLUMN `workspaceId` TO `dramaId`;
--> statement-breakpoint
ALTER TABLE `scene3d_scene_library_entries` RENAME COLUMN `workspaceId` TO `dramaId`;
--> statement-breakpoint
DROP INDEX `workspaces_user_idx`;
--> statement-breakpoint
CREATE INDEX `dramas_user_idx` ON `dramas` (`userId`);
--> statement-breakpoint
DROP INDEX `provider_settings_workspace_idx`;
--> statement-breakpoint
CREATE INDEX `provider_settings_drama_idx` ON `provider_settings` (`dramaId`);
