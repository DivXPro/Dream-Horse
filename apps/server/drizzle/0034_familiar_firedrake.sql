CREATE TABLE `film_beats` (
	`id` text PRIMARY KEY NOT NULL,
	`dramaId` text NOT NULL,
	`actLabel` text DEFAULT '第一幕' NOT NULL,
	`sortOrder` integer NOT NULL,
	`title` text NOT NULL,
	`summary` text DEFAULT '' NOT NULL,
	`beatType` text,
	`approxMinute` integer,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `film_beats_drama_order_idx` ON `film_beats` (`dramaId`,`sortOrder`);--> statement-breakpoint
CREATE TABLE `film_blueprints` (
	`dramaId` text PRIMARY KEY NOT NULL,
	`logline` text DEFAULT '' NOT NULL,
	`synopsis` text DEFAULT '' NOT NULL,
	`runtimeMinutes` integer,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `series_episode_outlines` (
	`dramaId` text NOT NULL,
	`episodeId` text NOT NULL,
	`synopsis` text DEFAULT '' NOT NULL,
	`durationMinutes` integer,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL,
	PRIMARY KEY(`dramaId`, `episodeId`)
);
--> statement-breakpoint
CREATE INDEX `series_episode_outlines_drama_updated_idx` ON `series_episode_outlines` (`dramaId`,`updatedAt`);--> statement-breakpoint
ALTER TABLE `dramas` ADD `medium` text DEFAULT 'series' NOT NULL;