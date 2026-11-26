CREATE TABLE account_credentials (
 user_id TEXT PRIMARY KEY NOT NULL REFERENCES accounts(id),
 username TEXT NOT NULL UNIQUE,
 password_hash TEXT NOT NULL,
 recovery_hash TEXT NOT NULL,
 updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE api_limits (
 key TEXT PRIMARY KEY NOT NULL,
 count INTEGER NOT NULL,
 expires_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE agent_jobs (
 id TEXT PRIMARY KEY NOT NULL,
 user_id TEXT NOT NULL REFERENCES accounts(id),
 request_key TEXT NOT NULL,
 input_hash TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'queued',
 stage TEXT NOT NULL DEFAULT 'queued',
 lease_token TEXT,
 lease_until INTEGER,
 cancel_requested INTEGER NOT NULL DEFAULT 0,
 created_at INTEGER NOT NULL,
 started_at INTEGER,
 finished_at INTEGER,
 updated_at INTEGER NOT NULL,
 error_code TEXT,
 error_message TEXT,
 metrics_json TEXT,
 profile_memory_json TEXT,
 total_tokens INTEGER NOT NULL DEFAULT 0,
 UNIQUE(user_id, request_key)
);
--> statement-breakpoint
CREATE INDEX agent_jobs_owner_created ON agent_jobs(user_id, created_at);
--> statement-breakpoint
CREATE INDEX agent_jobs_queue ON agent_jobs(status, created_at);
--> statement-breakpoint
CREATE TABLE agent_job_parts (
 job_id TEXT NOT NULL REFERENCES agent_jobs(id),
 kind TEXT NOT NULL,
 part INTEGER NOT NULL,
 content TEXT NOT NULL,
 PRIMARY KEY(job_id, kind, part)
);
--> statement-breakpoint
CREATE TABLE agent_job_events (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 job_id TEXT NOT NULL REFERENCES agent_jobs(id),
 event_json TEXT NOT NULL,
 created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX agent_job_events_job ON agent_job_events(job_id, id);
