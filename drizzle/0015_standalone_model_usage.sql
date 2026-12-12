-- Hotel and web requests outside a chat job. No queries, messages or hotel names.
CREATE TABLE standalone_model_usage (
  user_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  day_start INTEGER NOT NULL,
  stage TEXT NOT NULL,
  model TEXT NOT NULL,
  calls INTEGER NOT NULL DEFAULT 0,
  unknown_calls INTEGER NOT NULL DEFAULT 0,
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  cache_hit_tokens INTEGER NOT NULL DEFAULT 0,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, day_start, stage, model)
);
