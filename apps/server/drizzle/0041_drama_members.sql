CREATE TABLE `drama_members` (
	`dramaId` text NOT NULL,
	`userId` text NOT NULL,
	`role` text NOT NULL,
	`createdAt` integer NOT NULL,
	PRIMARY KEY(`dramaId`, `userId`)
);
--> statement-breakpoint
CREATE INDEX `drama_members_user_idx` ON `drama_members` (`userId`,`dramaId`);
--> statement-breakpoint
INSERT INTO `drama_members` (`dramaId`, `userId`, `role`, `createdAt`)
SELECT `id`, `userId`, 'owner', `createdAt` FROM `dramas`;
