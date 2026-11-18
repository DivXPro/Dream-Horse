-- 0038 前仍有少量角色在 characters.styling* 里保有唯一一份造型数据,
-- 而对应默认造型缺图或缺失。先补齐默认造型,再删除旧列。
UPDATE `character_looks`
SET `isDefault` = 1,
    `updatedAt` = (
      SELECT `characters`.`updatedAt`
      FROM `characters`
      WHERE `characters`.`id` = `character_looks`.`characterId`
    )
WHERE `id` = 'look_default_' || `characterId`
  AND NOT EXISTS (
    SELECT 1
    FROM `character_looks` AS `current_default`
    WHERE `current_default`.`characterId` = `character_looks`.`characterId`
      AND `current_default`.`isDefault` = 1
  );--> statement-breakpoint
INSERT INTO `character_looks` (`id`, `dramaId`, `characterId`, `name`, `stylingNote`, `isDefault`, `createdAt`, `updatedAt`)
SELECT 'look_default_' || `characters`.`id`, `characters`.`dramaId`, `characters`.`id`, '默认造型', NULL, 1, `characters`.`createdAt`, `characters`.`updatedAt`
FROM `characters`
WHERE NOT EXISTS (
    SELECT 1
    FROM `character_looks`
    WHERE `character_looks`.`characterId` = `characters`.`id`
      AND `character_looks`.`isDefault` = 1
  )
  AND NOT EXISTS (
    SELECT 1
    FROM `character_looks`
    WHERE `character_looks`.`id` = 'look_default_' || `characters`.`id`
  );--> statement-breakpoint
UPDATE `character_looks`
SET `stylingNote` = (
  SELECT `characters`.`stylingNote`
  FROM `characters`
  WHERE `characters`.`id` = `character_looks`.`characterId`
)
WHERE `isDefault` = 1
  AND (`stylingNote` IS NULL OR trim(`stylingNote`) = '')
  AND EXISTS (
    SELECT 1
    FROM `characters`
    WHERE `characters`.`id` = `character_looks`.`characterId`
      AND `characters`.`stylingNote` IS NOT NULL
      AND trim(`characters`.`stylingNote`) <> ''
  );--> statement-breakpoint
INSERT INTO `character_look_assets` (`id`, `dramaId`, `lookId`, `assetId`, `role`, `sortOrder`, `createdAt`)
SELECT 'lookasset_ref_' || `characters`.`id`, `characters`.`dramaId`, `character_looks`.`id`, `characters`.`stylingAssetId`, 'reference', 0, `characters`.`createdAt`
FROM `characters`
JOIN `character_looks`
  ON `character_looks`.`characterId` = `characters`.`id`
 AND `character_looks`.`isDefault` = 1
WHERE `characters`.`stylingAssetId` IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM `character_look_assets`
    WHERE `character_look_assets`.`lookId` = `character_looks`.`id`
      AND `character_look_assets`.`role` = 'reference'
  )
  AND NOT EXISTS (
    SELECT 1
    FROM `character_look_assets`
    WHERE `character_look_assets`.`id` = 'lookasset_ref_' || `characters`.`id`
  );--> statement-breakpoint
INSERT INTO `character_look_assets` (`id`, `dramaId`, `lookId`, `assetId`, `role`, `sortOrder`, `createdAt`)
SELECT 'lookasset_3v_' || `characters`.`id`, `characters`.`dramaId`, `character_looks`.`id`, `characters`.`stylingThreeViewAssetId`, 'three_view', 1, `characters`.`createdAt`
FROM `characters`
JOIN `character_looks`
  ON `character_looks`.`characterId` = `characters`.`id`
 AND `character_looks`.`isDefault` = 1
WHERE `characters`.`stylingThreeViewAssetId` IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM `character_look_assets`
    WHERE `character_look_assets`.`lookId` = `character_looks`.`id`
      AND `character_look_assets`.`role` = 'three_view'
  )
  AND NOT EXISTS (
    SELECT 1
    FROM `character_look_assets`
    WHERE `character_look_assets`.`id` = 'lookasset_3v_' || `characters`.`id`
  );--> statement-breakpoint
ALTER TABLE `characters` DROP COLUMN `stylingNote`;--> statement-breakpoint
ALTER TABLE `characters` DROP COLUMN `stylingAssetId`;--> statement-breakpoint
ALTER TABLE `characters` DROP COLUMN `stylingThreeViewAssetId`;--> statement-breakpoint
ALTER TABLE `video_provider_resources` DROP COLUMN `supersededById`;
