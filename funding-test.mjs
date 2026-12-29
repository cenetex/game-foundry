// Who pays: nightly server credit, then donated keys in turn, then an approved sponsor. All provider calls are mocked.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {D1} from './local/d1.mjs';
import {b64} from './worker/auth.js';
const {default:worker}=await import(process.argv.includes('--bundled')?'./dist/server/index.js':'./worker/index.js');
const origin='https://foundry.test',real=globalThis.fetch,SERVER='studio-key';
const spec={kind:'collect',palette:'#49e1c0',speed:3,target:10,pressure:4,duration:45},plan={...spec,target:12};
const PLANS={tide:spec,orbit:{kind:'dodge',palette:'#b8a0ff',speed:3,target:30,pressure:4,duration:40},drum:{kind:'rhythm',palette:'#ffb66b',speed:2,target:12,pressure:2,duration:40},foundry:{kind:'platform',order:'popular',accent:'mint'}};
async function studio({nightly,cost=.001,server=true}={}){
 const db=new D1(),jobs=[],paid=[],checks=[],refused=new Set(),keys=new Map();let exchange;
 const env={DB:db,FOUNDRY_LOCAL_FIXTURE:true,FOUNDRY_ORIGIN:origin,FOUNDRY_MODE:'patron',FOUNDRY_CREDENTIAL_KEY:b64(crypto.getRandomValues(new Uint8Array(32))),...(server?{OPENROUTER_API_KEY:SERVER}:{}),...(nightly===undefined?{}:{FOUNDRY_NIGHTLY_USD:String(nightly)})};
 globalThis.fetch=async(url,opts)=>{
  if(url.endsWith('/auth/keys'))return Response.json({key:exchange});
  const token=opts.headers.Authorization.replace('Bearer ',''),who=keys.get(token)||(token===SERVER?'server':'?');
  if(url.endsWith('/key')){checks.push(who);return refused.has(who)?new Response('no',{status:401}):Response.json({data:{limit:5,limit_remaining:5,limit_reset:null}})}
  paid.push(who);const body=JSON.parse(opts.body),input=JSON.parse(body.messages[1].content);assert.equal(body.provider.max_price.completion,3,'every paid call has a price ceiling');
  const kind=input.current?.kind,p=Object.values(PLANS).find(x=>x.kind===kind);
  const content=body.messages[0].content.includes('independent studio critic')?{text:'Fine.'}:body.messages[0].content.includes('Other models built')?{nextPlan:p,text:'Next.'}:{spec:p,note:'New.'};
  return Response.json({id:'gen',usage:cost===null?{}:{cost},choices:[{message:{content:JSON.stringify(content)}}]});
 };
 const req=async(path,user,body)=>{const r=await worker.fetch(new Request(origin+path,{method:body?'POST':'GET',headers:{'oai-authenticated-user-id':user,origin,'content-type':'application/json'},body:body&&JSON.stringify(body)}),env,{waitUntil:p=>jobs.push(p)});return r};
 const settle=async()=>{while(jobs.length)await jobs.shift()};
 const poll=async()=>{await req('/api/state','viewer');await settle();return (await req('/api/state','viewer')).json()};
 const connect=async(user,auto)=>{await new Promise(r=>setTimeout(r,3));exchange='sk-or-v1-'+Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');keys.set(exchange,user);
  const u=new URL((await (await req('/api/openrouter/start',user,{})).json()).url);assert.equal((await req('/api/openrouter/finish',user,{state:u.searchParams.get('state'),code:'c'})).status,200);
  if(auto)assert.equal((await req('/api/openrouter/auto',user,{auto:true})).status,200)};
 const back=async game=>{const p=db.db.prepare("SELECT * FROM proposals WHERE game_id=? AND status='open'").get(game);assert.equal((await req('/api/vote','fan-'+crypto.randomUUID(),{id:crypto.randomUUID(),proposal:p.id,amount:p.goal})).status,200);return p.id};
 const status=id=>db.db.prepare('SELECT status FROM proposals WHERE id=?').get(id).status,funded=id=>db.db.prepare('SELECT * FROM build_funding WHERE proposal_id=?').get(id);
 await poll();checks.length=0;
 return {db,env,req,settle,poll,connect,back,status,funded,paid,checks,refused};
}
try{
 // Donated keys take turns. A key that only approves builds is never used by itself.
 {
  const s=await studio();await s.connect('ana',true);await s.connect('ben',true);await s.connect('cy',false);
  for(const g of ['tide','orbit','drum']){const id=await s.back(g);await s.settle();assert.equal(s.status(id),'published')}
  assert.deepEqual([s.paid[0],s.paid[3],s.paid[6]],['ana','ben','ana']);assert.ok(!s.paid.includes('cy')&&!s.paid.includes('server'),'no budget set means the studio key never pays');
  // The daily build limit makes the fourth build wait. It does not fail or lose sparks.
  const fourth=await s.back('foundry');let v=await s.poll();assert.equal(s.status(fourth),'open');assert.equal(v.funding.buildsLeft,0);assert.equal(s.paid.length,9);
  assert.equal((await s.req('/api/sponsor','cy',{proposal:fourth})).status,409);
  s.db.db.exec("UPDATE metered_jobs SET day='2000-01-01'");await s.poll();assert.equal(s.status(fourth),'published');
  const text=JSON.stringify(v);for(const name of ['"ana"','"ben"','sk-or-'])assert.ok(!text.includes(name),'donors stay private');
  assert.equal(v.funding.donors,2);assert.equal(v.executionReceipts[0].funded_by,'donated');
 }
 // Server credit goes first and stops at the nightly budget. The next day it is back.
 {
  const s=await studio({nightly:.25,cost:.03});await s.connect('ana',true);
  const one=await s.back('tide');await s.settle();assert.equal(s.funded(one).source,'server');assert.ok(Math.abs(s.funded(one).charged_usd-.09)<1e-9,'settled to the reported cost');
  const two=await s.back('orbit');await s.settle();assert.equal(s.funded(two).source,'server');
  const three=await s.back('drum');await s.settle();assert.equal(s.funded(three).source,'donated','0.07 left cannot cover a build');
  assert.deepEqual([...new Set(s.paid)],['server','ana']);
  s.db.db.exec("UPDATE build_funding SET day='2000-01-01'; UPDATE metered_jobs SET day='2000-01-01'");
  const v=await s.poll();assert.equal(v.funding.left,.25);
 }
 // Plenty of server credit still stops at the daily build limit.
 {
  const s=await studio({nightly:5});for(const g of ['tide','orbit','drum']){await s.back(g);await s.settle()}
  const id=await s.back('foundry');await s.poll();assert.equal(s.status(id),'open');assert.equal(s.paid.length,9);
 }
 // An unreported charge keeps the whole reservation, so the budget cannot be overspent.
 {
  const s=await studio({nightly:.2,cost:null}),one=await s.back('tide');await s.settle();assert.equal(s.funded(one).charged_usd,.12);
  const two=await s.back('orbit');await s.settle();assert.equal(s.status(two),'open');assert.equal(s.paid.length,3);
  // Two requests at once cannot both take the last of the budget.
  s.db.db.exec("UPDATE build_funding SET charged_usd=0.01");const drum=await s.back('drum');await Promise.all([s.poll(),s.poll(),s.poll()]);await s.settle();
  assert.equal([two,drum].filter(id=>s.funded(id)).length,1);assert.equal(s.paid.length,6);
 }
 // Bad settings mean no budget, not an unlimited one.
 for(const nightly of ['',-1,'lots',1e9,'Infinity']){const s=await studio({nightly}),id=await s.back('tide');await s.settle();assert.equal(s.status(id),'open');assert.equal(s.paid.length,0)}
 {const s=await studio({nightly:1,server:false}),id=await s.back('tide');await s.settle();assert.equal(s.status(id),'open')}
 // A key that cannot pay is rested before any model call, and the next source takes over with sparks intact.
 {
  const s=await studio({nightly:1});await s.connect('ana',true);await s.connect('ben',true);s.refused.add('server');s.refused.add('ana');
  const id=await s.back('tide');await s.settle();assert.equal(s.status(id),'open');await s.poll();await s.poll();
  assert.equal(s.status(id),'published');assert.deepEqual([...new Set(s.paid)],['ben']);assert.deepEqual(s.checks.slice(-3),['server','ana','ben']);
  const mine=await (await s.req('/api/state','ana')).json();assert.equal(mine.openrouter.held,true);assert.equal(mine.funding.donors,1);
 }
 // Switching off, or disconnecting, just before the build starts means the key is not charged.
 for(const path of ['auto','disconnect']){
  const s=await studio();await s.connect('ana',true);const db=s.db;
  const id=await s.back('tide');await s.settle();assert.equal(s.status(id),'published');
  const next=db.db.prepare("SELECT id FROM proposals WHERE game_id='orbit' AND status='open'").get().id;
  await s.req('/api/openrouter/'+path,'ana',{auto:false});await s.back('orbit');await s.settle();await s.poll();
  assert.equal(s.status(next),'open');assert.equal(s.paid.length,3);
 }
 {
  const s=await studio();await s.connect('ana',false);const id=await s.back('tide');await s.settle();
  s.db.db.exec("INSERT INTO build_funding SELECT 'tide-2','donated',user_id,connection_id,'2026-01-01',0,NULL,created FROM openrouter_connections; UPDATE proposals SET status='queued' WHERE id='tide-2'");
  await s.poll();assert.equal(s.status(id),'open','consent withdrawn while queued');assert.equal(s.funded(id),undefined);assert.equal(s.paid.length,0);
 }
 // A new key starts at "ask me first", even when the old one was donated.
 {
  const s=await studio();await s.connect('ana',true);await s.connect('ana',false);assert.equal((await (await s.req('/api/state','ana')).json()).openrouter.auto,false);
  assert.equal((await s.req('/api/openrouter/auto','nobody',{auto:true})).status,409);assert.equal((await s.req('/api/openrouter/auto','ana',{auto:'yes'})).status,400);
 }
 // Approval: a refused key is reported at once, two sponsors cannot both pay, and a failed paid build is never repeated.
 {
  const s=await studio();await s.connect('ana',false);await s.connect('ben',false);const id=await s.back('tide');await s.settle();
  s.refused.add('ana');const no=await s.req('/api/sponsor','ana',{proposal:id});assert.equal(no.status,409);assert.match((await no.json()).error,/did not accept your key/);assert.equal(s.status(id),'open');
  s.refused.clear();const both=await Promise.all(['ana','ben'].map(u=>s.req('/api/sponsor',u,{proposal:id})));await s.settle();
  assert.deepEqual(both.map(r=>r.status).sort(),[200,409]);assert.equal(s.paid.length,3);assert.equal(new Set(s.paid).size,1);
 }
 // Upgrade: a sponsorship agreed under the old rule keeps its payer.
 {
  const old=new DatabaseSync(':memory:');const sql=n=>old.exec(readFileSync(new URL('./drizzle/'+n,import.meta.url),'utf8').replaceAll('--> statement-breakpoint',''));
  for(const n of ['0000_foundry.sql','0001_game_programs.sql','0002_passkeys.sql','0003_patron_openrouter.sql','0004_execution_scope.sql'])sql(n);
  old.exec("INSERT INTO games VALUES('g','G','h','maker','collect'); INSERT INTO proposals(id,game_id,target,author,title,prompt,goal,status,created,discussion,source) VALUES('p','g',1,'maker','t','p',5,'queued','2026-12-28T01:00:00Z','[]','live'); INSERT INTO votes VALUES('v','ana','2026-12-28','p',5); INSERT INTO openrouter_connections VALUES('ana','c','x.y',5,9999999999,'2026-12-28'); INSERT INTO openrouter_sponsors VALUES('p','ana','c','v','2026-12-28T01:00:00Z')");
  sql('0005_build_funding.sql');
  assert.deepEqual({...old.prepare('SELECT source,patron,connection_id,day FROM build_funding').get()},{source:'approved',patron:'ana',connection_id:'c',day:'2026-12-28'});assert.equal(old.prepare('SELECT auto FROM openrouter_connections').get().auto,0);
 }
 console.log('PASS: donated keys take turns, nightly budget with reservations, daily limit waits, refused keys rested before paid calls, one payer per build, private donors, safe upgrade (mock provider).');
}finally{globalThis.fetch=real}
