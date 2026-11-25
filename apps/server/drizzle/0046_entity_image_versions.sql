CREATE TABLE `entity_image_versions` (
	`dramaId` text NOT NULL,
	`userId` text NOT NULL,
	`entityId` text NOT NULL,
	`slot` text NOT NULL,
	`assetId` text NOT NULL,
	PRIMARY KEY(`dramaId`, `slot`, `entityId`, `assetId`),
	FOREIGN KEY (`assetId`) REFERENCES `assets`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `entity_image_versions_asset_idx` ON `entity_image_versions` (`assetId`);
--> statement-breakpoint
WITH default_look_images AS (
  SELECT l.dramaId, l.characterId, a.role, a.assetId,
    row_number() OVER (PARTITION BY l.dramaId, l.characterId, a.role ORDER BY a.sortOrder, a.createdAt, a.id) AS position
  FROM character_looks l
  JOIN characters c ON c.dramaId = l.dramaId AND c.id = l.characterId
  JOIN character_look_assets a ON a.dramaId = l.dramaId AND a.lookId = l.id
  WHERE l.isDefault AND a.role IN ('reference', 'three_view')
), occupied_slots(dramaId, entityId, slot, assetId) AS (
  SELECT dramaId, id, 'character_avatar', avatarAssetId FROM characters
  UNION ALL
  SELECT dramaId, characterId, CASE role WHEN 'reference' THEN 'character_styling' ELSE 'character_three_view' END, assetId
  FROM default_look_images WHERE position = 1
  UNION ALL
  SELECT dramaId, id, 'set_scout', imageAssetId FROM sets
  UNION ALL
  SELECT dramaId, id, 'set_top_view', topViewAssetId FROM sets
  UNION ALL
  SELECT dramaId, id, 'set_multi_view', multiViewAssetId FROM sets
  UNION ALL
  SELECT dramaId, id, 'prop', imageAssetId FROM props
)
INSERT INTO entity_image_versions (dramaId, userId, entityId, slot, assetId)
SELECT s.dramaId, d.userId, s.entityId, s.slot, s.assetId
FROM occupied_slots s
JOIN dramas d ON d.id = s.dramaId
JOIN assets a ON a.id = s.assetId AND a.dramaId = s.dramaId AND a.mimeType LIKE 'image/%';
