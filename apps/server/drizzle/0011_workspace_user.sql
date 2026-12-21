ALTER TABLE `workspaces` ADD `userId` text DEFAULT 'user_local' NOT NULL;
--> statement-breakpoint
CREATE INDEX `workspaces_user_idx` ON `workspaces` (`userId`);
