CREATE TABLE `production_positions` (
	`dramaId` text NOT NULL,
	`userId` text NOT NULL,
	`episodeId` text NOT NULL,
	`sceneId` text NOT NULL,
	`rollId` text,
	PRIMARY KEY(`dramaId`, `userId`),
	FOREIGN KEY (`dramaId`) REFERENCES `dramas`(`id`) ON UPDATE no action ON DELETE cascade
);
