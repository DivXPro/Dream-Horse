CREATE TABLE `agent_attachments` (
	`id` text PRIMARY KEY NOT NULL,
	`workspaceId` text NOT NULL,
	`userId` text DEFAULT 'user_local' NOT NULL,
	`sessionId` text NOT NULL,
	`storageKey` text NOT NULL,
	`originalName` text NOT NULL,
	`mimeType` text NOT NULL,
	`sizeBytes` integer NOT NULL,
	`createdAt` integer NOT NULL,
	FOREIGN KEY (`sessionId`) REFERENCES `agent_sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `agent_attachments_storageKey_unique` ON `agent_attachments` (`storageKey`);--> statement-breakpoint
CREATE INDEX `agent_attachments_ws_session_idx` ON `agent_attachments` (`workspaceId`,`sessionId`);--> statement-breakpoint
CREATE INDEX `agent_attachments_session_created_idx` ON `agent_attachments` (`sessionId`,`createdAt`);