CREATE TABLE `agent_attachment_quota_reservations` (
	`sessionId` text PRIMARY KEY NOT NULL,
	`workspaceId` text NOT NULL,
	`userId` text DEFAULT 'user_local' NOT NULL,
	`reservedBytes` integer NOT NULL,
	FOREIGN KEY (`sessionId`) REFERENCES `agent_sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `agent_attachment_quota_reservations` (`sessionId`, `workspaceId`, `userId`, `reservedBytes`)
SELECT `sessionId`, `workspaceId`, `userId`, SUM(`sizeBytes`)
FROM `agent_attachments`
GROUP BY `sessionId`, `workspaceId`, `userId`;
