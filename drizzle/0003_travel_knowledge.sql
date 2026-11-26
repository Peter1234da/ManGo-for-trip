CREATE TABLE `knowledge_places` (
 `id` text PRIMARY KEY NOT NULL, `city` text NOT NULL, `name` text NOT NULL, `aliases` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `knowledge_sources` (
 `id` text PRIMARY KEY NOT NULL, `canonical_url` text NOT NULL, `content_hash` text NOT NULL,
 `version` integer NOT NULL, `is_current` integer NOT NULL DEFAULT 1,
 `title` text NOT NULL, `content` text NOT NULL, `document_type` text NOT NULL,
 `source_type` text NOT NULL, `author` text, `published_at` text, `collected_at` text NOT NULL,
 `queried_at` text NOT NULL, `valid_from` text, `valid_until` text, `provenance` text NOT NULL,
 `created_at` text NOT NULL, `cloud_index_id` text, `cloud_file_id` text,
 `directory_file_id` text, `parsed_file_id` text, `cloud_filename` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `knowledge_source_url_hash` ON `knowledge_sources` (`canonical_url`, `content_hash`);
--> statement-breakpoint
CREATE INDEX `knowledge_source_current` ON `knowledge_sources` (`canonical_url`, `is_current`);
--> statement-breakpoint
CREATE TABLE `knowledge_source_places` (
 `source_id` text NOT NULL REFERENCES `knowledge_sources` (`id`),
 `place_id` text NOT NULL REFERENCES `knowledge_places` (`id`),
 PRIMARY KEY (`source_id`, `place_id`)
);
--> statement-breakpoint
CREATE TABLE `knowledge_facts` (
 `id` text PRIMARY KEY NOT NULL, `source_id` text NOT NULL REFERENCES `knowledge_sources` (`id`),
 `place_id` text NOT NULL REFERENCES `knowledge_places` (`id`), `kind` text NOT NULL,
 `text` text NOT NULL, `quote` text NOT NULL, `valid_from` text, `valid_until` text,
 `verification` text NOT NULL DEFAULT 'unverified'
);
--> statement-breakpoint
CREATE INDEX `knowledge_fact_place_kind` ON `knowledge_facts` (`place_id`, `kind`);
--> statement-breakpoint
CREATE TABLE `knowledge_import_tasks` (
 `id` text PRIMARY KEY NOT NULL, `source_id` text NOT NULL REFERENCES `knowledge_sources` (`id`),
 `status` text NOT NULL DEFAULT 'pending_upload', `stage` text NOT NULL DEFAULT 'queued',
 `attempts` integer NOT NULL DEFAULT 0, `error` text, `owner` text NOT NULL,
 `created_at` text NOT NULL, `updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `knowledge_task_source` ON `knowledge_import_tasks` (`source_id`);
--> statement-breakpoint
CREATE TABLE `knowledge_file_parts` (
 `source_id` text NOT NULL REFERENCES `knowledge_sources` (`id`), `part` integer NOT NULL,
 `data` text NOT NULL, PRIMARY KEY (`source_id`, `part`)
);
--> statement-breakpoint
CREATE TABLE `knowledge_settings` (
 `key` text PRIMARY KEY NOT NULL, `value` text NOT NULL, `updated_at` text NOT NULL
);
--> statement-breakpoint
INSERT INTO `knowledge_places` (`id`, `city`, `name`, `aliases`) VALUES
 ('cn-yn-kunming-cuihu','昆明','翠湖公园','["翠湖"]'),
 ('cn-yn-kunming-oldstreet','昆明','昆明老街','[]'),
 ('cn-yn-kunming-haigeng-dam','昆明','海埂大坝','[]'),
 ('cn-yn-kunming-ethnic-village','昆明','云南民族村','["民族村"]'),
 ('cn-yn-dali-oldtown','大理','大理古城','[]'),
 ('cn-yn-dali-longkan','大理','龙龛码头','["龙龛"]'),
 ('cn-yn-dali-caicun','大理','才村码头','["才村"]'),
 ('cn-yn-dali-xizhou','大理','喜洲古镇','["喜洲"]'),
 ('cn-yn-dali-zhoucheng','大理','周城','["周城村"]'),
 ('cn-yn-lijiang-heilongtan','丽江','黑龙潭','["黑龙潭公园"]'),
 ('cn-yn-lijiang-oldtown','丽江','丽江古城','["大研古城"]'),
 ('cn-yn-lijiang-baisha','丽江','白沙古镇','["白沙"]'),
 ('cn-yn-lijiang-shuhe','丽江','束河古镇','["束河"]'),
 ('cn-yn-lijiang-zhongyi-market','丽江','丽江古城-古城忠义市场','["忠义市场","古城忠义市场"]');
