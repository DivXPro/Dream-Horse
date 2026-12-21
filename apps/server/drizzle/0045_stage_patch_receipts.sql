CREATE TABLE `scene3d_patch_receipts` (
	`dramaId` text NOT NULL,
	`userId` text NOT NULL,
	`sceneId` text NOT NULL,
	`commitId` text NOT NULL,
	`requestHash` text NOT NULL,
	`revision` integer NOT NULL,
	PRIMARY KEY(`dramaId`, `sceneId`, `userId`, `commitId`),
	FOREIGN KEY (`sceneId`) REFERENCES `scene3d_scenes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `scene3d_patch_receipts_scene_idx` ON `scene3d_patch_receipts` (`sceneId`);