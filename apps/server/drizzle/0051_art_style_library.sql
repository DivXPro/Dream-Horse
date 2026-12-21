CREATE TABLE `art_styles` (
	`id` text NOT NULL,
	`dramaId` text NOT NULL,
	`userId` text NOT NULL,
	`name` text NOT NULL,
	`description` text NOT NULL,
	`film` text NOT NULL,
	`imagePrompt` text NOT NULL,
	`videoPrompt` text NOT NULL,
	`referenceImage` text,
	`archived` integer NOT NULL,
	`createdAt` integer NOT NULL,
	PRIMARY KEY(`dramaId`, `userId`, `id`)
);
