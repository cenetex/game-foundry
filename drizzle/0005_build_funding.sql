ALTER TABLE openrouter_connections ADD COLUMN auto INTEGER NOT NULL DEFAULT 0 CHECK(auto IN (0,1));
--> statement-breakpoint
ALTER TABLE openrouter_connections ADD COLUMN last_used TEXT;
--> statement-breakpoint
CREATE TABLE build_funding (
 proposal_id TEXT PRIMARY KEY REFERENCES proposals(id),
 source TEXT NOT NULL CHECK(source IN ('server','donated','approved')),
 patron TEXT, connection_id TEXT, day TEXT NOT NULL,
 reserved_usd REAL NOT NULL, charged_usd REAL, created TEXT NOT NULL,
 CHECK((source='server')=(connection_id IS NULL))
);
--> statement-breakpoint
CREATE INDEX build_funding_by_day ON build_funding(source,day);
--> statement-breakpoint
CREATE TABLE funding_holds (holder TEXT PRIMARY KEY, until INTEGER NOT NULL);
--> statement-breakpoint
INSERT INTO build_funding(proposal_id,source,patron,connection_id,day,reserved_usd,created) SELECT proposal_id,'approved',patron,connection_id,substr(created,1,10),0,created FROM openrouter_sponsors;
