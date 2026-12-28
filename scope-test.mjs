import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {D1} from './local/d1.mjs';
import {canonicalPlan,planMatches,scopedNext,scopedPitch} from './worker/plans.js';
import {repairLegacyScope} from './worker/scope-repair.js';
import {remainingMs} from './worker/receipts.js';
const {default:worker}=await import(process.argv.includes('--bundled')?'./dist/server/index.js':'./worker/index.js');
const db=new D1(),env={DB:db,FOUNDRY_LOCAL_FIXTURE:true,FOUNDRY_MODE:'live',OPENROUTER_API_KEY:'mock',MODEL_ARCHITECT:'mock/a',MODEL_MAKER:'mock/m',MODEL_CRITIC:'mock/c'};
const jobs=[];const req=(path,user,body)=>worker.fetch(new Request('https://foundry.test'+path,{method:body?'POST':'GET',headers:{'oai-authenticated-user-id':user,...(body?{'content-type':'application/json',origin:'https://foundry.test'}:{})},body:body?JSON.stringify(body):undefined}),env,{waitUntil:p=>jobs.push(p)});
await req('/api/state','a');
const platform={kind:'platform',order:'pitches',accent:'mint'};
assert.equal(scopedNext('platform',platform,{title:'Portal Push',prompt:'Push crates'}).repaired,true);
assert.equal(scopedNext('platform',platform,{nextPlan:{order:'pitches',accent:'mint'}}).repaired,true);
assert.equal(scopedNext('platform',platform,{nextPlan:{order:'popular',accent:'blue'}}).repaired,false);
assert.equal(scopedPitch({title:'Mirrors',plan:{rooms:2,goals:['exit','collect'],features:['mirrors']}}),null);
assert.throws(()=>canonicalPlan('grid',{rooms:4,goals:['exit'],features:[]}));
assert.equal(planMatches(platform,{order:'popular',accent:'mint'}),false);
assert.throws(()=>remainingMs(Date.now()-1,8500),/deadline/);
assert.ok(remainingMs(Date.now()+1500,8500)<=1500);
const orig=globalThis.fetch;let calls=0,answers=[{spec:platform,note:'Updated catalogue.'},{text:'Valid configuration.'},{title:'Portal Push',prompt:'Push crates.',text:'Maze',newGame:{title:'Mirrorflux',plan:{rooms:1,goals:['exit'],features:['prisms']}}}];
globalThis.fetch=async()=>{calls++;return Response.json({id:'gen-scope-'+calls,usage:{cost:.001,prompt_tokens:10,completion_tokens:5},choices:[{message:{content:JSON.stringify(answers.shift())}}]})};
try{
 assert.equal((await req('/api/vote','a',{id:'one',proposal:'foundry-2',amount:6})).status,200);await Promise.all(jobs);
 assert.equal(calls,3);const g=(await (await req('/api/state','a')).json()).games.find(x=>x.id==='foundry');
 assert.equal(g.releases[0].source,'live');const p=g.proposals.find(x=>x.status==='open');assert.equal(p.source,'repair');assert.match(p.prompt,/studio catalogue order/);assert.doesNotMatch(p.prompt,/crates/);
 assert.ok(!db.db.prepare("SELECT id FROM games WHERE title='Mirrorflux'").get());assert.equal(db.db.prepare("SELECT outcome FROM execution_jobs WHERE proposal_id='foundry-2'").get().outcome,'published_with_repair');
 const plan=JSON.parse(db.db.prepare('SELECT plan FROM proposal_plans WHERE proposal_id=?').get(p.id).plan);assert.equal(plan.kind,'platform');
 // A different valid configuration is still rejected when it violates the funded plan.
 answers=[{spec:{kind:'platform',order:'library',accent:'gold'},note:'Not the funded plan'}];await req('/api/vote','b',{id:'two',proposal:p.id,amount:p.goal});await Promise.all(jobs);assert.equal(calls,4);
 const st=await (await req('/api/state','b')).json();assert.equal(st.remaining,10);assert.equal(st.games.find(x=>x.id==='foundry').releases[0].version,2);
 const retry=st.games.find(x=>x.id==='foundry').proposals.find(x=>x.status==='open');assert.deepEqual(JSON.parse(db.db.prepare('SELECT plan FROM proposal_plans WHERE proposal_id=?').get(retry.id).plan),plan);
 assert.equal(db.db.prepare('SELECT reason FROM execution_jobs WHERE proposal_id=?').get(p.id).reason,'funded plan mismatch');
 // Transport failure of the next model does not charge a fourth call or discard a validated build.
 answers=[{spec:{kind:'platform',order:plan.order,accent:plan.accent},note:'Entered funded state.'},{text:'Confirmed.'}];globalThis.fetch=async()=>{calls++;if(!answers.length)throw Error('timeout');return Response.json({id:'gen-'+calls,usage:{cost:.002},choices:[{message:{content:JSON.stringify(answers.shift())}}]})};
 await req('/api/vote','c',{id:'three',proposal:retry.id,amount:retry.goal});await Promise.all(jobs);
 assert.equal(calls,7);assert.equal(db.db.prepare("SELECT outcome FROM execution_calls WHERE proposal_id=? AND stage='next'").get(retry.id).outcome,'unknown');
 const shared=await (await req('/api/state','c')).json();
 assert.equal(shared.games.find(x=>x.id==='foundry').releases[0].version,3);
 assert.deepEqual(shared.executionReceipts,(await (await req('/api/state','observer')).json()).executionReceipts);
 assert.equal(shared.executionReceipts.length,3);assert.equal(shared.executionReceipts.find(j=>j.proposal_id===p.id).outcome,'failed');
 const incomplete=shared.executionReceipts.find(j=>j.proposal_id===retry.id);assert.equal(incomplete.cost_complete,false);assert.equal(incomplete.stages.find(s=>s.stage==='next').outcome,'unknown');
 assert.ok(shared.executionReceipts.every(j=>j.stages.every(s=>!Object.hasOwn(s,'generation_id'))));
 // Old metered attempts remain visible without inventing usage or exposing sponsor IDs.
 db.db.prepare('INSERT INTO metered_jobs(day,proposal_id) VALUES(?,?)').run('2026-12-26','tide-2');
 const history=(await (await req('/api/state','observer')).json()).executionReceipts;
 const historical=history.find(j=>j.proposal_id==='tide-2');assert.ok(historical);assert.equal(historical.stages.length,0);assert.equal(historical.cost_complete,false);

}finally{globalThis.fetch=orig}
// Migration regression: old source, prompts, vote rows and releases are preserved; invalid
// open proposals are retired and get new independently funded IDs with structured plans.
const legacy=new D1();legacy.db.exec('DROP TABLE proposal_plans; DROP TABLE execution_calls; DROP TABLE execution_jobs; DROP TABLE scope_repairs');
const addGame=legacy.db.prepare('INSERT INTO games VALUES(?,?,?,?,?)'),addP=legacy.db.prepare("INSERT INTO proposals(id,game_id,target,author,title,prompt,goal,status,created,discussion,source) VALUES(?,?,?,'critic',?,?,7,'open','2026-12-27T00:00:00Z','[]','live')");
addGame.run('foundry','Foundry','Studio','architect','platform');addGame.run('mirror','Mirrorflux Maze','Redirect beams','critic','grid');addGame.run('lantern','Lantern Courier','Puzzles','architect','grid');
addP.run('bad-platform','foundry',3,'Portal Push','Push crates onto targets');addP.run('bad-mirror','mirror',1,'Build Mirrorflux Maze','Use prisms with mirrors');addP.run('bad-lantern','lantern',2,'Lantern Courier: Shuttered Passage','Use crates to bridge gaps');
legacy.db.prepare("INSERT INTO votes VALUES('paid-sparks','p','2026-12-28','bad-platform',2)").run();
legacy.db.prepare("INSERT INTO releases VALUES('foundry',2,?,'Previous release','2026-12-28','live')").run(JSON.stringify(platform));
legacy.db.exec(readFileSync(new URL('./drizzle/0004_execution_scope.sql',import.meta.url),'utf8').replaceAll('--> statement-breakpoint',''));
await repairLegacyScope(legacy);await repairLegacyScope(legacy);
assert.equal(legacy.db.prepare("SELECT count(*) n FROM proposals WHERE status='failed'").get().n,3);
assert.equal(legacy.db.prepare("SELECT count(*) n FROM proposals WHERE status='open' AND source='repair'").get().n,3);
assert.equal(legacy.db.prepare('SELECT count(*) n FROM proposal_plans').get().n,3);assert.equal(legacy.db.prepare('SELECT count(*) n FROM votes').get().n,1);assert.equal(legacy.db.prepare('SELECT count(*) n FROM releases').get().n,1);
assert.equal(legacy.db.prepare("SELECT prompt FROM proposals WHERE id='bad-platform'").get().prompt,'Push crates onto targets');
console.log('PASS: model scope contract, repaired proposals, frozen funding migration, unknown charge handling, exact contract enforcement and no paid retry.');
