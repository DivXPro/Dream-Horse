ALTER TABLE `scene3d_scenes` ADD `coverVersion` text;--> statement-breakpoint
ALTER TABLE `scene3d_scenes` ADD `coverLocked` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `scene3d_scenes` ADD `coverJpeg` text;