ALTER TABLE `characters` ADD `appearance` text;--> statement-breakpoint
ALTER TABLE `characters` ADD `age` integer;--> statement-breakpoint
ALTER TABLE `characters` ADD `gender` text;--> statement-breakpoint
ALTER TABLE `characters` ADD `occupation` text;--> statement-breakpoint
ALTER TABLE `characters` DROP COLUMN `attributesJson`;
