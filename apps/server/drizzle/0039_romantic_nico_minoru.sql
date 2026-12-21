ALTER TABLE `location_relations` RENAME TO `set_relations`;--> statement-breakpoint
ALTER TABLE `locations` RENAME TO `sets`;--> statement-breakpoint
ALTER TABLE `set_relations` RENAME COLUMN "fromLocationId" TO "fromSetId";--> statement-breakpoint
ALTER TABLE `set_relations` RENAME COLUMN "toLocationId" TO "toSetId";