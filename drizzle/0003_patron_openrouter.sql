CREATE TABLE openrouter_flows (
 user_id TEXT PRIMARY KEY, state TEXT NOT NULL UNIQUE, verifier TEXT NOT NULL,
 expires INTEGER NOT NULL, claimed INTEGER NOT NULL DEFAULT 0 CHECK(claimed IN (0,1))
);
--> statement-breakpoint
CREATE TABLE openrouter_connections (
 user_id TEXT PRIMARY KEY, connection_id TEXT NOT NULL UNIQUE,
 encrypted_key TEXT NOT NULL, credit_limit REAL NOT NULL CHECK(credit_limit>0 AND credit_limit<=5),
 expires INTEGER NOT NULL, created TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE openrouter_sponsors (
 proposal_id TEXT PRIMARY KEY REFERENCES proposals(id),
 patron TEXT NOT NULL, connection_id TEXT NOT NULL,
 consent_vote TEXT NOT NULL UNIQUE REFERENCES votes(id), created TEXT NOT NULL
);
