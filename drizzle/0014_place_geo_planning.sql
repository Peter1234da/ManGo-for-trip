ALTER TABLE knowledge_places ADD COLUMN lng REAL;
--> statement-breakpoint
ALTER TABLE knowledge_places ADD COLUMN lat REAL;
--> statement-breakpoint
ALTER TABLE knowledge_places ADD COLUMN crs TEXT;
--> statement-breakpoint
ALTER TABLE knowledge_places ADD COLUMN amap_poi_id TEXT;
--> statement-breakpoint
ALTER TABLE knowledge_places ADD COLUMN geo_status TEXT;
--> statement-breakpoint
ALTER TABLE knowledge_places ADD COLUMN geo_checked_at TEXT;
--> statement-breakpoint
ALTER TABLE knowledge_places ADD COLUMN area_poi INTEGER DEFAULT 0;
--> statement-breakpoint
ALTER TABLE scenic_profiles ADD COLUMN planning_json TEXT;
