import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { D1 } from './local/d1.mjs';
import worker, { createGridVM } from './worker/index.js';
import { replay, auditDatabase } from './scripts/replay.mjs';

const fixtures = JSON.parse(readFileSync(new URL('./test-fixtures/grids.json', import.meta.url)));
const vm = createGridVM();
const noSolver = { ...vm, prove: assert.fail, gate: assert.fail };
assert.equal(fixtures.reduce((sum, record) => sum + replay(record, noSolver), 0), 6);

// The lower portal in room two moves by one square. The board is still solvable,
// but the published route now lands on the wrong square after move six.
const moved = structuredClone(fixtures[2]);
moved.spec.levels[1].map[3] = '#?...X.#';
assert.notDeepEqual(vm.gate(moved.spec).routes[1].moves, moved.routes[1].moves);
assert.throws(() => replay(moved, noSolver), /Level 2 diverged at move 6/);
assert.throws(() => replay({ ...moved, routes: [] }), /Missing level route/);
assert.throws(() => replay({ ...moved, validator: 'unknown' }), /Unsupported replay rules/);

async function publish(blockStorage) {
  const store = new D1(), db = store.db, jobs = [];
  const call = (path, body) => worker.fetch(new Request('https://foundry.test' + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'oai-authenticated-user-id': 'test', origin: 'https://foundry.test', 'content-type': 'application/json' },
    body: JSON.stringify(body)
  }), { DB: store, FOUNDRY_LOCAL_FIXTURE: true }, { waitUntil: promise => jobs.push(promise) });
  await call('/api/state');
  if (blockStorage) db.exec(`CREATE TRIGGER unavailable BEFORE INSERT ON grid_replays
    BEGIN SELECT RAISE(ABORT, 'test storage failure'); END`);
  const vote = await call('/api/vote', { id: 'fixture-grid', proposal: 'pitch-lantern-1', amount: 7 });
  assert.equal(vote.status, 200);
  await Promise.all(jobs);
  return { db, call };
}

const { db, call } = await publish(false);
assert.deepEqual(auditDatabase(db), { verified: 2, total: 2 });
const row = db.prepare('SELECT routes FROM grid_replays').get();
assert.deepEqual(JSON.parse(row.routes), fixtures[0].routes);
for (const endpoint of ['/api/arcade', '/api/state']) {
  const response = await call(endpoint);
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.doesNotMatch(JSON.stringify(payload), /"routes"|"checkpoints"|"moves":\[/);
  const published = payload.games.find(game => game.id === 'pitch-lantern').releases[0];
  assert.equal(published.check.checks[0].moves, fixtures[0].routes[0].moves.length);
}
db.exec('DELETE FROM grid_replays');
assert.deepEqual(auditDatabase(db), { verified: 0, total: 2 });
const failed = await publish(true);
assert.equal(failed.db.prepare("SELECT COUNT(*) AS n FROM releases WHERE game_id='pitch-lantern'").get().n, 0);
assert.equal(failed.db.prepare("SELECT COUNT(*) AS n FROM release_checks WHERE game_id='pitch-lantern'").get().n, 0);
console.log('PASS: six fixed routes, portal regression, private storage, coverage and publication rollback');
