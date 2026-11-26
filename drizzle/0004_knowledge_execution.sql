ALTER TABLE `knowledge_facts` ADD COLUMN `execution` text;
--> statement-breakpoint
INSERT OR IGNORE INTO `knowledge_places` (`id`, `city`, `name`, `aliases`) VALUES
 ('cn-yn-kunming-yunnan-museum', '昆明', '云南省博物馆', '["云博"]');
