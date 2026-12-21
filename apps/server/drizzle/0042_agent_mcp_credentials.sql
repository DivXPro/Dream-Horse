CREATE TABLE `agent_mcp_credentials` (
	`refreshTokenHash` text PRIMARY KEY NOT NULL,
	`dramaId` text NOT NULL,
	`userId` text NOT NULL,
	`sessionId` text NOT NULL,
	`scopes` text NOT NULL,
	`expiresAt` integer NOT NULL,
	FOREIGN KEY (`sessionId`) REFERENCES `agent_sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `agent_mcp_credentials_session_idx` ON `agent_mcp_credentials` (`sessionId`);--> statement-breakpoint
CREATE INDEX `agent_mcp_credentials_expiry_idx` ON `agent_mcp_credentials` (`expiresAt`);