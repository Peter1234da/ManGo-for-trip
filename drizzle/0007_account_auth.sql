CREATE TABLE accounts (
 id TEXT PRIMARY KEY NOT NULL,
 kind TEXT NOT NULL DEFAULT 'member',
 display_name TEXT NOT NULL DEFAULT '旅行者',
 phone_identity TEXT UNIQUE,
 wechat_subject TEXT UNIQUE,
 avatar_preset TEXT DEFAULT 'mango',
 avatar_data TEXT,
 avatar_revision INTEGER NOT NULL DEFAULT 0,
 guest_turns INTEGER NOT NULL DEFAULT 0,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE auth_sessions (
 token_hash TEXT PRIMARY KEY NOT NULL,
 user_id TEXT NOT NULL REFERENCES accounts(id),
 expires_at INTEGER NOT NULL,
 created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX auth_sessions_expiry ON auth_sessions(expires_at);
--> statement-breakpoint
CREATE TABLE auth_challenges (
 id TEXT PRIMARY KEY NOT NULL,
 phone_identity TEXT NOT NULL,
 code_hash TEXT NOT NULL,
 attempts INTEGER NOT NULL DEFAULT 0,
 ready INTEGER NOT NULL DEFAULT 0,
 consumed_at INTEGER,
 expires_at INTEGER NOT NULL,
 created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX auth_challenges_expiry ON auth_challenges(expires_at);
--> statement-breakpoint
CREATE TABLE auth_limits (
 key TEXT PRIMARY KEY NOT NULL,
 count INTEGER NOT NULL,
 expires_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE auth_oauth_states (
 state_hash TEXT PRIMARY KEY NOT NULL,
 return_to TEXT NOT NULL,
 guest_id TEXT,
 expires_at INTEGER NOT NULL
);
