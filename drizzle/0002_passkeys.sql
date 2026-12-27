CREATE TABLE passkey_users (id TEXT PRIMARY KEY, created TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE passkey_credentials (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES passkey_users(id), public_key TEXT NOT NULL, counter INTEGER NOT NULL CHECK(counter>=0), transports TEXT NOT NULL, created TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE passkey_challenges (id TEXT PRIMARY KEY, challenge TEXT NOT NULL, purpose TEXT NOT NULL CHECK(purpose IN ('register','authenticate')), user_id TEXT, invite_hash TEXT, expires INTEGER NOT NULL);
--> statement-breakpoint
CREATE INDEX passkey_challenge_expiry ON passkey_challenges(expires);
--> statement-breakpoint
CREATE TABLE passkey_invites_used (hash TEXT PRIMARY KEY, consumed TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE passkey_sessions (hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES passkey_users(id), expires INTEGER NOT NULL);
--> statement-breakpoint
CREATE INDEX passkey_session_expiry ON passkey_sessions(expires);
