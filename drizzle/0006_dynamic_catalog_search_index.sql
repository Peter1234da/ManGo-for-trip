-- Additive catalog metadata; preserve stable IDs and all source associations.
ALTER TABLE knowledge_places ADD COLUMN province TEXT;
--> statement-breakpoint
ALTER TABLE knowledge_places ADD COLUMN district TEXT;
--> statement-breakpoint
ALTER TABLE knowledge_places ADD COLUMN adcode TEXT;
--> statement-breakpoint
ALTER TABLE knowledge_places ADD COLUMN updated_at TEXT;
--> statement-breakpoint
CREATE INDEX knowledge_places_city_name ON knowledge_places(city,name);
--> statement-breakpoint
CREATE INDEX knowledge_places_name ON knowledge_places(name);
--> statement-breakpoint
CREATE INDEX knowledge_source_scope ON knowledge_sources(is_current,source_type,id);
--> statement-breakpoint
CREATE INDEX knowledge_source_places_place ON knowledge_source_places(place_id,source_id);
--> statement-breakpoint
CREATE TABLE knowledge_search_documents (
 chunk_id TEXT PRIMARY KEY REFERENCES knowledge_chunks(id) ON DELETE CASCADE,
 source_id TEXT NOT NULL REFERENCES knowledge_sources(id),
 token_count INTEGER NOT NULL,
 index_version TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX knowledge_search_documents_source ON knowledge_search_documents(source_id);
--> statement-breakpoint
CREATE INDEX knowledge_search_documents_version ON knowledge_search_documents(index_version,source_id,token_count);
--> statement-breakpoint
CREATE TABLE knowledge_search_terms (
 term TEXT NOT NULL,
 chunk_id TEXT NOT NULL REFERENCES knowledge_search_documents(chunk_id) ON DELETE CASCADE,
 tf INTEGER NOT NULL,
 title_tf INTEGER NOT NULL,
 PRIMARY KEY(term,chunk_id)
);
--> statement-breakpoint
CREATE INDEX knowledge_search_terms_chunk ON knowledge_search_terms(chunk_id);
--> statement-breakpoint
-- Complete the original starter catalog on clean installs. Existing rows stay.
INSERT OR IGNORE INTO knowledge_places(id,city,name,aliases)
VALUES ('cn-yn-kunming-yunnan-museum','昆明','云南省博物馆','["云博"]');
