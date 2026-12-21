ALTER TABLE `sets` ADD `stageSceneId` text REFERENCES `scene3d_scenes`(`id`) ON DELETE SET NULL;
