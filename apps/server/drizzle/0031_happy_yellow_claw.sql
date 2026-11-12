CREATE TABLE `script_edit_batch` (
	`id` text PRIMARY KEY NOT NULL,
	`dramaId` text NOT NULL,
	`userId` text DEFAULT 'user_local' NOT NULL,
	`episodeId` text NOT NULL,
	`source` text NOT NULL,
	`instruction` text,
	`agentMessageId` text,
	`toolName` text,
	`revertOf` text,
	`baseVersion` text NOT NULL,
	`version` text NOT NULL,
	`complete` integer DEFAULT true NOT NULL,
	`startedAt` integer NOT NULL,
	`finishedAt` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `script_edit_batch_drama_idx` ON `script_edit_batch` (`dramaId`,`episodeId`,`startedAt`);--> statement-breakpoint
CREATE TABLE `script_edit_event` (
	`id` text PRIMARY KEY NOT NULL,
	`dramaId` text NOT NULL,
	`userId` text DEFAULT 'user_local' NOT NULL,
	`batchId` text NOT NULL,
	`episodeId` text NOT NULL,
	`sceneId` text,
	`blockId` text NOT NULL,
	`kind` text NOT NULL,
	`beforeJson` text,
	`afterJson` text,
	FOREIGN KEY (`batchId`) REFERENCES `script_edit_batch`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `script_edit_event_batch_idx` ON `script_edit_event` (`batchId`);--> statement-breakpoint
CREATE INDEX `script_edit_event_drama_idx` ON `script_edit_event` (`dramaId`,`episodeId`);