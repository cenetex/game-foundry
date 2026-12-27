ALTER TABLE proposals ADD COLUMN started_at TEXT;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS release_checks (game_id TEXT NOT NULL, version INTEGER NOT NULL, engine TEXT NOT NULL, receipt TEXT NOT NULL, PRIMARY KEY(game_id,version), FOREIGN KEY(game_id,version) REFERENCES releases(game_id,version));
