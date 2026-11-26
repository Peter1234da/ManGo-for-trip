CREATE TABLE IF NOT EXISTS scenic_profiles (
  place_id TEXT PRIMARY KEY NOT NULL REFERENCES knowledge_places(id),
  schema_version INTEGER NOT NULL,
  province TEXT NOT NULL,
  name TEXT NOT NULL,
  static_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  merged_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS scenic_dynamic_references (
  place_id TEXT NOT NULL REFERENCES scenic_profiles(place_id),
  reference_index INTEGER NOT NULL,
  topic TEXT NOT NULL,
  official_url TEXT,
  last_checked_at TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY(place_id, reference_index)
);
CREATE INDEX IF NOT EXISTS scenic_dynamic_topic ON scenic_dynamic_references(place_id, topic);
