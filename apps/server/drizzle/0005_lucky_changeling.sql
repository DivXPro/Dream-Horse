CREATE TABLE `video_gen_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`workspaceId` text NOT NULL,
	`provider` text NOT NULL,
	`model` text,
	`status` text NOT NULL,
	`requestJson` text NOT NULL,
	`assetIdsJson` text,
	`providerTaskId` text,
	`errorCode` text,
	`errorMessage` text,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `video_gen_jobs_ws_created_idx` ON `video_gen_jobs` (`workspaceId`,`createdAt`);