// Offline only. Never give a browser or a model access to historical routes.
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { readFileSync } from 'node:fs';
import { createGridVM } from '../worker/index.js';

export function replay({ spec, validator, routes }, vm = createGridVM()) {
  if (validator !== 'arcade-vm/1') throw Error('Unsupported replay rules');
  const { boards } = vm.compile(spec);
  if (!Array.isArray(routes) || routes.length !== boards.length) throw Error('Missing level route');
  boards.forEach((board, index) => {
    const { moves, checkpoints } = routes[index];
    const level = 'Level ' + (index + 1);
    if (!Array.isArray(moves) || moves.length < 2 || moves.length > 100 ||
        !Array.isArray(checkpoints) || checkpoints.length !== moves.length + 1) {
      throw Error(level + ' has incomplete checkpoints');
    }
    let state = vm.start(board);
    for (let i = 0; i <= moves.length; i++) {
      if (i) {
        if (vm.won(board, state)) throw Error(level + ' won before move ' + i);
        state = vm.step(board, state, moves[i - 1]);
      }
      if (!isDeepStrictEqual(state, checkpoints[i]) || state.steps !== i) {
        throw Error(level + ' diverged at move ' + i);
      }
    }
    if (!vm.won(board, state)) throw Error(level + ' no longer wins');
  });
  return boards.length;
}

export function auditDatabase(db) {
  const rows = db.prepare(`SELECT r.game_id, r.version, r.spec, p.validator, p.routes
    FROM releases r JOIN games g ON g.id = r.game_id
    LEFT JOIN grid_replays p USING (game_id, version)
    WHERE g.kind = 'grid' ORDER BY r.game_id, r.version`).iterate();
  let total = 0, verified = 0;
  for (const row of rows) {
    const spec = JSON.parse(row.spec);
    total += spec.levels.length;
    if (row.routes === null) continue; // Releases published before the migration.
    try {
      verified += replay({ spec, validator: row.validator, routes: JSON.parse(row.routes) });
    } catch (err) {
      throw Error(row.game_id + ' v' + row.version + ': ' +
        (err instanceof SyntaxError ? 'invalid route record' : err.message));
    }
  }
  return { verified, total };
}

if (import.meta.main) {
  const path = process.argv[2];
  if (!path) {
    const fixtures = JSON.parse(readFileSync(new URL('../test-fixtures/grids.json', import.meta.url)));
    const levels = fixtures.reduce((n, entry) => n + replay(entry), 0);
    console.log('Verified ' + levels + ' synthetic fixture levels');
  } else {
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      const { verified, total } = auditDatabase(db);
      console.log('Verified ' + verified + '/' + total + ' published grid levels');
      if (verified !== total) process.exitCode = 1;
    } finally {
      db.close();
    }
  }
}
