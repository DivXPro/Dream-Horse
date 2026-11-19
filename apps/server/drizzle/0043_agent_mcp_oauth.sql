CREATE TABLE `agent_mcp_oauth_requests` (
	`requestHash` text PRIMARY KEY NOT NULL,
	`dramaId` text NOT NULL,
	`userId` text NOT NULL,
	`sessionId` text NOT NULL,
	`scopes` text NOT NULL,
	`binding` text NOT NULL,
	`redirectUri` text NOT NULL,
	`challenge` text NOT NULL,
	`state` text,
	`approved` integer NOT NULL,
	`expiresAt` integer NOT NULL,
	FOREIGN KEY (`sessionId`) REFERENCES `agent_sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `agent_mcp_oauth_requests_session_idx` ON `agent_mcp_oauth_requests` (`sessionId`);--> statement-breakpoint
CREATE INDEX `agent_mcp_oauth_requests_expiry_idx` ON `agent_mcp_oauth_requests` (`expiresAt`);--> statement-breakpoint
ALTER TABLE `agent_mcp_credentials` ADD `oauthBinding` text;--> statement-breakpoint
ALTER TABLE `agent_mcp_credentials` ADD `oauthFamilyId` text;--> statement-breakpoint
ALTER TABLE `agent_mcp_credentials` ADD `rotatedAt` integer;--> statement-breakpoint
CREATE INDEX `agent_mcp_credentials_oauth_family_idx` ON `agent_mcp_credentials` (`oauthFamilyId`);