-- Keep successful session creation history after logout or password reset.
CREATE TABLE account_login_events (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id TEXT NOT NULL REFERENCES accounts(id),
 logged_in_at INTEGER NOT NULL,
 source TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX account_login_events_user_time ON account_login_events(user_id, logged_in_at);
--> statement-breakpoint
INSERT INTO account_login_events (user_id, logged_in_at, source)
SELECT user_id, created_at, 'existing_session' FROM auth_sessions;
--> statement-breakpoint
CREATE TRIGGER account_session_login AFTER INSERT ON auth_sessions
BEGIN
 INSERT INTO account_login_events (user_id, logged_in_at, source)
 VALUES (NEW.user_id, NEW.created_at, 'session_created');
END;
