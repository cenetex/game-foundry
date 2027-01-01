// Drive the bundled Worker and Chromium with one in-memory fixture. All browser
// requests stay in this process, and the Worker gets no inference credentials.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import worker from '../dist/server/index.js';
import { D1 } from '../local/d1.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const origin = 'https://foundry.test';
const env = { DB: new D1(), FOUNDRY_LOCAL_FIXTURE: true };
const jobs = [];
const call = (path, body) => worker.fetch(new Request(origin + path, {
  method: body ? 'POST' : 'GET',
  headers: { 'oai-authenticated-user-id': 'smoke', origin, 'content-type': 'application/json' },
  body: JSON.stringify(body)
}), env, { waitUntil: job => jobs.push(job) });

await call('/api/state');
const vote = await call('/api/vote', { id: 'smoke', proposal: 'pitch-lantern-1', amount: 7 });
assert.equal(vote.status, 200);
await Promise.all(jobs);
const stored = env.DB.db.prepare("SELECT routes FROM grid_replays WHERE game_id='pitch-lantern' AND version=1").get();
const [first] = JSON.parse(stored.routes);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin || route.request().method() !== 'GET') return route.abort();
    const response = await call(url.pathname);
    await route.fulfill({
      status: response.status,
      headers: Object.fromEntries(response.headers),
      body: Buffer.from(await response.arrayBuffer())
    });
  });
  await page.goto(origin + '/#/game/pitch-lantern');
  await page.locator('#play').click();
  const frame = () => page.locator('#canvas').evaluate(canvas => {
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    if (new Set(new Uint32Array(data.buffer)).size < 4) throw Error('Blank game canvas');
    return canvas.toDataURL();
  });
  const initial = await frame();
  for (const [index, move] of first.moves.entries()) {
    await page.locator('[data-dir="' + move + '"]').click();
    if (index === 0) {
      assert.match(await page.locator('#score').textContent(), /Room 1 · 1 move/);
      assert.ok(initial !== await frame(), 'The first move must change the visible board');
    }
  }
  assert.match(await page.locator('#overlay').textContent(), /Room solved/);
  assert.deepEqual(errors, []);
  console.log('PASS: bundled game rendered, moved and completed a room using the recorded route');
} finally {
  await browser.close();
}
