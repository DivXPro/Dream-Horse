CREATE TABLE `scene3d_authorities` (
	`sceneId` text PRIMARY KEY NOT NULL,
	`dramaId` text NOT NULL,
	`userId` text NOT NULL,
	`backupJson` text NOT NULL,
	`createdAt` integer NOT NULL,
	FOREIGN KEY (`sceneId`) REFERENCES `scene3d_scenes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `scene3d_authority_versions` (
	`sceneId` text NOT NULL,
	`dramaId` text NOT NULL,
	`userId` text NOT NULL,
	`revision` integer NOT NULL,
	`incarnation` text NOT NULL,
	`authorityRevision` integer NOT NULL,
	`reservedFence` integer NOT NULL,
	`recordJson` text NOT NULL,
	`createdAt` integer NOT NULL,
	PRIMARY KEY(`sceneId`, `revision`),
	FOREIGN KEY (`sceneId`) REFERENCES `scene3d_authorities`(`sceneId`) ON UPDATE no action ON DELETE cascade
);
