CREATE TABLE IF NOT EXISTS games (id TEXT PRIMARY KEY, title TEXT NOT NULL, hook TEXT NOT NULL, persona TEXT NOT NULL, kind TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS releases (game_id TEXT NOT NULL REFERENCES games(id), version INTEGER NOT NULL, spec TEXT NOT NULL, note TEXT NOT NULL, created TEXT NOT NULL, source TEXT NOT NULL, PRIMARY KEY(game_id,version));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS proposals (id TEXT PRIMARY KEY, game_id TEXT NOT NULL REFERENCES games(id), target INTEGER NOT NULL, author TEXT NOT NULL, title TEXT NOT NULL, prompt TEXT NOT NULL, goal INTEGER NOT NULL CHECK(goal BETWEEN 1 AND 1000), status TEXT NOT NULL CHECK(status IN ('open','queued','running','published','failed')), created TEXT NOT NULL, discussion TEXT NOT NULL, source TEXT NOT NULL, error TEXT);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS one_active ON proposals(game_id) WHERE status IN ('open','queued','running');
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS votes (id TEXT PRIMARY KEY, patron TEXT NOT NULL, day TEXT NOT NULL, proposal_id TEXT NOT NULL REFERENCES proposals(id), amount INTEGER NOT NULL CHECK(amount BETWEEN 1 AND 10));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS votes_by_day ON votes(patron,day);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS votes_by_proposal ON votes(proposal_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS metered_jobs (day TEXT NOT NULL, proposal_id TEXT PRIMARY KEY);
