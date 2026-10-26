ALTER TABLE `scene3d_blob_refs` ADD `cacheState` text DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE `scene3d_scene_library_entries` ADD `cacheState` text DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE `scene3d_scenes` ADD `referenceOperationId` text DEFAULT '' NOT NULL;