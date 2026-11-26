ALTER TABLE auth_challenges ADD COLUMN purpose TEXT NOT NULL DEFAULT 'login';
--> statement-breakpoint
ALTER TABLE auth_challenges ADD COLUMN target_user_id TEXT;
--> statement-breakpoint
CREATE INDEX auth_challenges_phone_purpose ON auth_challenges(phone_identity, purpose, created_at);
