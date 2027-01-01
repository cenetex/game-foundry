-- Private only. The referenced immutable release contains the canonical board.
CREATE TABLE IF NOT EXISTS grid_replays (
  game_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  validator TEXT NOT NULL,
  routes TEXT NOT NULL,
  PRIMARY KEY (game_id, version),
  FOREIGN KEY (game_id, version) REFERENCES releases(game_id, version)
);
