CREATE TABLE `knowledge_chunks` (
 `id` text PRIMARY KEY NOT NULL,
 `source_id` text NOT NULL REFERENCES `knowledge_sources` (`id`),
 `offset` integer NOT NULL, `end_offset` integer NOT NULL,
 `content` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `knowledge_chunks_source` ON `knowledge_chunks` (`source_id`);
