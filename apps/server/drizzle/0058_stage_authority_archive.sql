CREATE TABLE `scene3d_authority_archives` (
	`referenceOperationId` text PRIMARY KEY NOT NULL,
	`sceneId` text NOT NULL,
	`dramaId` text NOT NULL,
	`userId` text NOT NULL,
	`revision` integer NOT NULL,
	`recordJson` text NOT NULL,
	`blobRefsJson` text NOT NULL,
	`libraryEntryIdsJson` text NOT NULL,
	`createdAt` integer NOT NULL,
	FOREIGN KEY (`sceneId`) REFERENCES `scene3d_scenes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `scene3d_authority_archives_scene_idx` ON `scene3d_authority_archives` (`sceneId`);