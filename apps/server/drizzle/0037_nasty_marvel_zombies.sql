ALTER TABLE `image_gen_jobs` ADD `attempt` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `image_gen_jobs` ADD `leaseUntil` integer;--> statement-breakpoint
ALTER TABLE `video_gen_jobs` ADD `attempt` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `video_gen_jobs` ADD `leaseUntil` integer;