CREATE TABLE proposal_plans (proposal_id TEXT PRIMARY KEY REFERENCES proposals(id), plan TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE execution_jobs (proposal_id TEXT PRIMARY KEY REFERENCES proposals(id), phase TEXT NOT NULL, outcome TEXT NOT NULL, reason TEXT, started_at TEXT NOT NULL, finished_at TEXT);
--> statement-breakpoint
CREATE TABLE execution_calls (proposal_id TEXT NOT NULL REFERENCES proposals(id), stage TEXT NOT NULL, model TEXT NOT NULL, outcome TEXT NOT NULL, started_at TEXT NOT NULL, finished_at TEXT, http_status INTEGER, generation_id TEXT, prompt_tokens INTEGER, completion_tokens INTEGER, cost_usd REAL, PRIMARY KEY(proposal_id,stage));
--> statement-breakpoint
CREATE TABLE scope_repairs (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL);
