CREATE TABLE `scene3d_blob_refs` (
	`workspaceId` text NOT NULL,
	`userId` text DEFAULT 'user_local' NOT NULL,
	`ownerType` text NOT NULL,
	`ownerId` text NOT NULL,
	`blobId` text NOT NULL,
	`role` text NOT NULL,
	`createdAt` integer NOT NULL,
	PRIMARY KEY(`ownerType`, `ownerId`, `blobId`, `role`)
);
--> statement-breakpoint
CREATE INDEX `scene3d_blob_refs_owner_idx` ON `scene3d_blob_refs` (`ownerType`,`ownerId`);--> statement-breakpoint
CREATE INDEX `scene3d_blob_refs_blob_idx` ON `scene3d_blob_refs` (`blobId`);--> statement-breakpoint
CREATE TABLE `scene3d_blobs` (
	`id` text PRIMARY KEY NOT NULL,
	`workspaceId` text NOT NULL,
	`userId` text DEFAULT 'user_local' NOT NULL,
	`sha256` text NOT NULL,
	`mimeType` text NOT NULL,
	`sizeBytes` integer NOT NULL,
	`storageKey` text NOT NULL,
	`createdAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `scene3d_library_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`workspaceId` text NOT NULL,
	`userId` text DEFAULT 'user_local' NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`scope` text NOT NULL,
	`sourceEntryId` text,
	`entryJson` text NOT NULL,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `scene3d_library_entries_ws_scope_idx` ON `scene3d_library_entries` (`workspaceId`,`scope`);--> statement-breakpoint
CREATE TABLE `scene3d_scenes` (
	`id` text PRIMARY KEY NOT NULL,
	`workspaceId` text NOT NULL,
	`userId` text DEFAULT 'user_local' NOT NULL,
	`name` text NOT NULL,
	`scope` text NOT NULL,
	`sourceSceneId` text,
	`stateJson` text,
	`stateVersion` integer DEFAULT 1 NOT NULL,
	`libraryEntryIdsJson` text NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `scene3d_scenes_ws_scope_idx` ON `scene3d_scenes` (`workspaceId`,`scope`);