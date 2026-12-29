import assert from 'node:assert/strict';
import {D1} from './local/d1.mjs';
import {b64,hash} from './worker/auth.js';
const {default:worker}=await import(process.argv.includes('--bundled')?'./dist/server/index.js':'./worker/index.js');
const db=new D1(),env={DB:db,FOUNDRY_LOCAL_FIXTURE:true,FOUNDRY_ORIGIN:'https://foundry.test',FOUNDRY_MODE:'patron',FOUNDRY_CREDENTIAL_KEY:b64(crypto.getRandomValues(new Uint8Array(32)))};
const jobs=[],orig=globalThis.fetch,keys={a:'sk-or-v1-'+'a'.repeat(64),b:'sk-or-v1-'+'b'.repeat(64)};
const received=[],exchanges=[],calls=[];const requests=new Map();let providerLimit=3,answers=[],callbackGate=null;
globalThis.fetch=async(url,opts)=>{
 assert.ok(url.startsWith('https://openrouter.ai/api/v1/'));assert.equal(opts.redirect,'error');
 if(url.endsWith('/auth/keys')){
  const x=JSON.parse(opts.body),v=requests.get(x.code);assert.ok(v);assert.equal(x.code_challenge_method,'S256');assert.equal(await hash(x.code_verifier),v.challenge);exchanges.push(x.code);requests.delete(x.code);
  if(callbackGate)await callbackGate;return Response.json({key:keys[v.owner]});
 }
 if(url.endsWith('/key')){assert.ok(Object.values(keys).includes(opts.headers.Authorization.replace('Bearer ','')));return Response.json({data:{limit:providerLimit,limit_remaining:providerLimit,limit_reset:null}})}
 assert.ok(url.endsWith('/chat/completions'));calls.push({token:opts.headers.Authorization,payload:JSON.parse(opts.body)});return Response.json({id:'gen-test-'+calls.length,usage:{cost:0.000123,prompt_tokens:42,completion_tokens:10},choices:[{message:{content:JSON.stringify(answers.shift())}}]});
};
const req=(path,user,body,{origin='https://foundry.test'}={})=>worker.fetch(new Request('https://foundry.test'+path,{method:body===undefined?'GET':'POST',headers:{...(user?{'oai-authenticated-user-id':user}:{}),...(body!==undefined?{'content-type':'application/json',origin}:{})},body:body===undefined?undefined:JSON.stringify(body)}),env,{waitUntil:p=>jobs.push(p)});
async function start(owner,code){const r=await req('/api/openrouter/start',owner,{});assert.equal(r.status,200);const u=new URL((await r.json()).url);assert.equal(u.origin,'https://openrouter.ai');assert.equal(u.pathname,'/auth');assert.equal(u.searchParams.get('callback_url'),'https://foundry.test/openrouter/callback');assert.equal(u.searchParams.get('limit'),'5');assert.equal(u.searchParams.get('expiration'),'30-days');assert.equal(u.searchParams.get('code_challenge_method'),'S256');const state=u.searchParams.get('state');requests.set(code,{owner,challenge:u.searchParams.get('code_challenge')});return {code,state};}
async function state(user){const r=await req('/api/state',user);assert.equal(r.status,200);return r.json()}
async function vote(user,id,proposal,amount,sponsor=false){return req('/api/vote',user,{id,proposal,amount,sponsor})}
const sponsor=(user,proposal,opts)=>req('/api/sponsor',user,{proposal},opts),settle=()=>Promise.all(jobs);
try{
 assert.equal((await req('/api/openrouter/start',null,{})).status,401);assert.equal((await req('/api/openrouter/start','a',{}, {origin:'https://evil.test'})).status,403);assert.equal((await req('/api/openrouter/disconnect','a',{}, {origin:'https://evil.test'})).status,403);
 assert.equal((await req('/openrouter/callback?code=FAKE&state=FAKE',null)).status,200);const cb=await (await req('/openrouter/callback',null)).text();assert.ok(cb.includes('history.replaceState'));new Function(cb.match(/<script>([\s\S]*?)<\/script>/)[1]);
 const a=await start('a','codeA');assert.equal((await req('/api/openrouter/finish','b',a)).status,409);assert.equal(exchanges.length,0);
 assert.equal((await req('/api/openrouter/finish','a',a)).status,200);assert.equal((await req('/api/openrouter/finish','a',a)).status,409);assert.equal(exchanges.length,1);
 const record=db.db.prepare('SELECT * FROM openrouter_connections WHERE user_id=?').get('a');assert.ok(record.encrypted_key.includes('.'));assert.ok(!JSON.stringify(record).includes(keys.a));
 const aState=await state('a'),bState=await state('b');assert.equal(aState.mode,'patron');assert.equal(aState.openrouter.connected,true);assert.equal(bState.openrouter.connected,false);assert.ok(!JSON.stringify(aState).includes(keys.a));assert.ok(!JSON.stringify(aState).includes(record.connection_id));assert.ok(!JSON.stringify(aState).includes(record.encrypted_key));
 const html=await (await req('/','a')).text();assert.ok(html.includes('Connect OpenRouter'));new Function(html.match(/<script>([\s\S]*?)<\/script>/)[1]);assert.ok(!html.includes(keys.a));
 const b=await start('b','codeB');providerLimit=100;assert.equal((await req('/api/openrouter/finish','b',b)).status,400);providerLimit=3;assert.equal((await state('b')).openrouter.connected,false);
 const b2=await start('b','codeB2');assert.equal((await req('/api/openrouter/finish','b',b2)).status,200);
 // Sparks are free for everyone, including the last one. Backing a build never charges a key.
 assert.equal((await vote('unconnected','v1','tide-2',4)).status,200);
 assert.equal((await sponsor('b','tide-2')).status,409,'not fully backed yet');
 assert.equal((await vote('a','v2','tide-2',1,true)).status,200);await settle();assert.equal(calls.length,0);
 const waiting=(await state('a')).games.find(g=>g.id==='tide').proposals[0];await settle();
 assert.equal(waiting.status,'open');assert.equal(waiting.funded,waiting.goal);assert.equal(waiting.yours,1);assert.equal(calls.length,0);
 assert.equal((await sponsor('unconnected','tide-2')).status,409);assert.equal((await sponsor('b','tide-2',{origin:'https://evil.test'})).status,403);assert.equal((await sponsor(null,'tide-2')).status,401);
 answers=[{spec:{kind:'collect',palette:'#49e1c0',speed:3,target:10,pressure:4,duration:45},note:'New challenge'},{text:'Valid boundaries'},{nextPlan:{kind:'collect',palette:'#49e1c0',speed:3,target:12,pressure:4,duration:45},text:'Try another iteration.'}];
 assert.equal((await sponsor('b','tide-2')).status,200);await Promise.all(jobs);
 assert.equal(calls.length,3);assert.ok(calls.every(x=>x.token==='Bearer '+keys.b));assert.equal(new Set(calls.map(x=>x.payload.model)).size,3);assert.ok(calls.every(x=>x.payload.provider.data_collection==='deny'&&x.payload.provider.max_price.request===0));assert.ok(calls.every(x=>!JSON.stringify(x.payload).includes(keys.b)));
 const vA=await state('a'),vB=await state('b');assert.equal(vA.games.find(g=>g.id==='tide').releases[0].source,'live');assert.deepEqual(vA.executionReceipts,vB.executionReceipts);const observer=await state('unconnected');assert.deepEqual(observer.executionReceipts,vB.executionReceipts);assert.equal(observer.openrouter.connected,false);assert.equal(vB.executionReceipts.length,1);const receipt=vB.executionReceipts[0];assert.equal(receipt.stages.length,3);assert.ok(receipt.cost_complete);assert.ok(Math.abs(receipt.known_cost_usd-0.000369)<1e-9);assert.equal(receipt.stages[0].prompt_tokens,42);assert.equal(receipt.stages[0].completion_tokens,10);assert.ok(!JSON.stringify(receipt).includes('gen-test-1'));assert.ok(!JSON.stringify(receipt).includes('generation_id'));assert.ok(!JSON.stringify(receipt).includes('patron'));assert.ok(!JSON.stringify(receipt).includes('connection_id'));assert.ok(!JSON.stringify(observer).includes(keys.b));assert.ok(html.includes('Community build history'));assert.ok(!html.includes('My sponsored builds'));
 assert.equal((await sponsor('b','tide-2')).status,200);await Promise.all(jobs);assert.equal(calls.length,3);assert.equal(receipt.funded_by,'approved');
 // Disconnect never lets another patron, an obsolete key or a shared key pay.
 assert.equal((await req('/api/openrouter/disconnect','b',{})).status,200);assert.equal((await state('b')).openrouter.connected,false);assert.equal((await vote('b','v5','orbit-2',8,true)).status,200);assert.equal((await sponsor('b','orbit-2')).status,409);
 assert.equal((await state('a')).openrouter.connected,true);
 const c=await start('a','codeCancel');await req('/api/openrouter/disconnect','a',{});assert.equal((await req('/api/openrouter/finish','a',c)).status,409);assert.equal((await state('a')).openrouter.connected,false);
 // A logout, expiration or prior callback cannot reconnect a patron. Old state is invalid after restart.
 const old=await start('a','old'),fresh=await start('a','fresh');assert.equal((await req('/api/openrouter/finish','a',old)).status,409);
 db.db.exec('UPDATE openrouter_flows SET expires=0');assert.equal((await req('/api/openrouter/finish','a',fresh)).status,409);
 console.log('PASS: PKCE/S256, anonymous and cross-origin denial, account-bound replay protection, cap validation, encrypted keys and redacted state, free sparks, explicit sponsor, three live-model requests charged only to sponsor (mock), duplicate protection, disconnect and stale callback denial.');
}finally{globalThis.fetch=orig;}
