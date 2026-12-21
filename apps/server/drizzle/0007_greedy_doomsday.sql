CREATE TABLE `agent_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`sessionId` text NOT NULL,
	`role` text NOT NULL,
	`partsJson` text NOT NULL,
	`createdAt` integer NOT NULL,
	FOREIGN KEY (`sessionId`) REFERENCES `agent_sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `agent_messages_session_idx` ON `agent_messages` (`sessionId`,`createdAt`);--> statement-breakpoint
CREATE TABLE `agent_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`workspaceId` text NOT NULL,
	`title` text NOT NULL,
	`provider` text,
	`model` text,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `agent_sessions_ws_updated_idx` ON `agent_sessions` (`workspaceId`,`updatedAt`);