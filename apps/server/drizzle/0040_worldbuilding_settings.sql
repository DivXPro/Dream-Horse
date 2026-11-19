ALTER TABLE `world_settings` RENAME TO `worldbuilding_settings`;--> statement-breakpoint
DROP INDEX `world_settings_ws_order_idx`;--> statement-breakpoint
CREATE INDEX `worldbuilding_settings_ws_order_idx` ON `worldbuilding_settings` (`dramaId`,`sortOrder`,`createdAt`);