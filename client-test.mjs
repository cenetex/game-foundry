// Runs the real page in a DOM against the real worker, and drives the 1.8s poll by hand.
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {D1} from './local/d1.mjs';
import worker from './worker/index.js';

const origin='https://foundry.test';
const settle=async()=>{for(let i=0;i<20;i++)await new Promise(r=>setTimeout(r,1))};

async function open(hash='',change=x=>x,visitor=false){
 const env={DB:new D1(),FOUNDRY_LOCAL_FIXTURE:true},jobs=[];
 const call=(path,patron,init={})=>worker.fetch(new Request(origin+path,{...init,headers:{...init.headers,origin,...(patron?{'oai-authenticated-user-id':patron}:{})}}),env,{waitUntil:p=>jobs.push(p)});
 let me='me';if(visitor){await call('/api/state','me');me=null}
 const html=await (await call('/',me)).text();
 let poll;const asked=[];
 const dom=new JSDOM(html,{url:origin+'/'+hash,runScripts:'dangerously',pretendToBeVisual:true,beforeParse(w){
  w.HTMLCanvasElement.prototype.getContext=()=>new Proxy({},{get:()=>()=>{},set:()=>true});
  w.scrollTo=()=>{};
  w.fetch=async(path,init)=>{asked.push(path);const r=await call(path,me,init);return r.ok&&['/api/state','/api/arcade'].includes(path)?Response.json(change(await r.json())):r};
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true};
  w.setInterval=fn=>{poll=fn;return 1};w.clearInterval=()=>{poll=null};
 }});
 await settle();
 const $=s=>dom.window.document.querySelector(s);
 const read=async()=>(await call('/api/state','me')).json();
 const vote=async(proposal,amount,patron='other')=>{const r=await call('/api/vote',patron,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:crypto.randomUUID(),proposal,amount})});assert.equal(r.status,200);await Promise.all(jobs.splice(0))};
 const tick=async()=>{poll?.();await settle()};
 const signOut=()=>{me=null};
 const game=async id=>(await read()).games.find(g=>g.id===id);
 const go=async hash=>{dom.window.location.hash=hash;await settle()};
 // The harness reads the database directly. The page never receives a solution.
 const routes=(id,version)=>JSON.parse(env.DB.db.prepare('SELECT routes FROM grid_replays WHERE game_id=? AND version=?').get(id,version).routes);
 return {$,routes,go,asked,signOut,window:dom.window,read,vote,tick,game,close:()=>dom.window.close()};
}
const openProposal=g=>g.proposals.find(p=>p.status==='open');
const playRoute=(page,route)=>{for(const d of route.moves)page.$('[data-dir="'+d+'"]').click()};

// Votes and a new release arriving between rooms must not restart the game.
{
 const page=await open();
 let grid=(await page.read()).games.find(g=>g.kind==='grid');
 while(!grid.releases.length){const p=openProposal(grid);await page.vote(p.id,Math.min(10,p.goal-p.funded),'patron-'+p.funded);grid=await page.game(grid.id)}
 await page.tick();await page.go('#/game/'+grid.id);
 const routes=page.routes(grid.id,grid.releases[0].version);assert.ok(routes.length>1);
 page.$('#play').click();playRoute(page,routes[0]);
 assert.match(page.$('#overlay').textContent,/Room solved/);

 const p=openProposal(grid);await page.vote(p.id,1);await page.tick();
 assert.match(page.$('#funding').textContent,new RegExp((p.funded+1)+' of '+p.goal+' sparks'),'funding still updates');
 assert.match(page.$('#overlay').textContent,/Room solved/,'a vote keeps the solved room');

 while((grid=await page.game(grid.id)).releases.length===1){const q=openProposal(grid);await page.vote(q.id,Math.min(10,q.goal-q.funded),'builder-'+q.funded)}
 await page.tick();
 assert.match(page.$('#overlay').textContent,/Room solved/,'a new release keeps the game in progress');
 const next=page.$('[data-version="'+grid.releases[0].version+'"]');assert.equal(next.disabled,false,'the new release is offered');
 page.$('#play').click();assert.match(page.$('#score').textContent,/Room 2 · 0 moves/);
 next.click();assert.match(page.$('#stage .eyebrow').textContent,new RegExp('RELEASE '+grid.releases[0].version));
 page.close();
}

// The chosen spark amount and focus survive other patrons' votes; it drops only when fewer sparks fit.
{
 const page=await open(),games=(await page.read()).games;
 const game=games.find(g=>{const p=openProposal(g);return p&&p.goal-p.funded>=5}),other=games.find(g=>g.id!==game.id&&openProposal(g)),p=openProposal(game);
 await page.go('#/game/'+game.id);
 page.$('#amount').value='3';page.$('#amount').focus();
 const control=page.$('#amount');
 await page.vote(openProposal(other).id,1);await page.tick();
 assert.equal(page.$('#amount'),control,'a vote elsewhere leaves the control alone');
 await page.vote(p.id,1);await page.tick();
 assert.equal(page.$('#amount').value,'3');assert.equal(page.$('#amount').ownerDocument.activeElement,page.$('#amount'));
 await page.vote(p.id,p.goal-p.funded-3);await page.tick();
 assert.equal(page.$('#amount').value,'2','limited to what still fits');
 await page.go('#/game/'+other.id);assert.equal(page.$('#amount').value,'1','another proposal starts at one');
 page.$('#fund').click();await settle();
 assert.match(page.$('#notice').textContent,/1 spark given/);assert.equal(page.$('#amount').value,'1');
 page.close();
}

// Each place has its own link. Leaving a game ends it, and Back returns to its page.
{
 const page=await open(),shown=()=>['arcade','game','workshop'].filter(v=>!page.$('#view-'+v).hidden).join();
 const {games,community}=await page.read(),built=games.filter(g=>g.releases.length&&g.kind!=='platform');
 assert.equal(shown(),'arcade');assert.equal(page.$('#games').children.length,built.length,'only playable games are listed under Play');
 assert.equal(page.$('#ideas').children.length,games.length,'every project can be backed');
 page.$('[data-game="'+built[0].id+'"]').click();await settle();
 assert.equal(shown(),'game');assert.match(page.window.document.title,new RegExp(built[0].title));
 assert.equal(page.window.document.activeElement,page.$('#stage h1'),'focus moves to the new page');
 page.$('#play').click();assert.equal(page.$('#overlay').style.display,'none');
 page.$('[data-nav="workshop"]').click();await settle();
 assert.equal(shown(),'workshop');assert.equal(page.$('#stage').children.length,0,'leaving ends the game');
 assert.equal(page.$('[data-nav="workshop"]').getAttribute('aria-current'),'page');
 assert.match(page.$('#patrons').textContent,new RegExp(community.self));
 page.window.history.back();await settle();assert.equal(shown(),'game');assert.ok(page.$('#play'));
 await page.go('#/game/missing');assert.equal(shown(),'arcade','an unknown link opens the arcade');
 page.$('#ideas a').focus();const href=page.window.document.activeElement.href;
 await page.vote(openProposal(games[0]).id,1);await page.tick();
 assert.equal(page.window.document.activeElement.href,href,'a vote keeps keyboard focus');
 page.close();
 const direct=await open('#/game/'+built[1].id);
 assert.match(direct.$('#stage h1').textContent,new RegExp(built[1].title),'a shared link opens its game');
 direct.close();
}

// A fully backed build waits for a sponsor. The page explains why, and offers to connect or pay.
{
 let connected=false,buildsLeft=3;const posts=[];
 const page=await open('#/game/tide',d=>({...d,mode:'patron',openrouter:connected?{connected:true,limit:5,expires:'2027-01-01',auto:false}:{connected:false},funding:{nightly:.5,left:.05,serverReady:false,donors:0,buildsLeft,dailyBuilds:3},
  games:d.games.map(g=>g.id==='tide'?{...g,proposals:g.proposals.map(p=>({...p,funded:p.goal}))}:g)}));
 assert.match(page.$('#funding').textContent,/Fully backed.*studio credit is used up.*needs someone to pay/);
 assert.equal(page.$('#fund'),null,'no more sparks can be given');
 page.$('#phone-bar [data-sponsor]').click();assert.equal(page.$('#sponsor-sheet').open,true);
 assert.equal(page.$('#sponsor-go').textContent,'Connect OpenRouter');
 connected=true;await page.tick();const real=page.window.fetch;
 page.window.fetch=async(path,init)=>{if(path==='/api/state')return real(path,init);posts.push([path,JSON.parse(init.body)]);return Response.json({error:'Key refused.'},{status:409})};
 page.$('#funding [data-sponsor]').click();assert.equal(page.$('#sponsor-go').textContent,'Pay for this build');assert.equal(posts.length,0,'opening the sheet pays nothing');
 page.$('#sponsor-go').click();await settle();
 assert.deepEqual(posts,[['/api/sponsor',{proposal:'tide-2'}]]);assert.match(page.$('#sponsor-status').textContent,/Key refused/);assert.equal(page.$('#sponsor-go').disabled,false);
 // Automatic use needs a clear yes. Saying no leaves "ask me first" chosen.
 page.window.confirm=()=>false;page.$('[value=auto]').click();await settle();
 assert.equal(posts.length,1);assert.equal(page.$('[value=ask]').checked,true);
 page.window.confirm=()=>true;page.$('[value=auto]').click();await settle();assert.deepEqual(posts[1],['/api/openrouter/auto',{auto:true}]);
 buildsLeft=0;await page.tick();assert.match(page.$('#funding').textContent,/used its 3 builds for today/);assert.equal(page.$('[data-sponsor]'),null);
 page.close();
}

// A build shows its steps, then the finished version is announced to the people who backed it.
{
 let building=true;
 const page=await open('#/game/tide',d=>building?{...d,executionReceipts:[{proposal_id:'tide-2',title:'x',phase:'critique',outcome:'running',stages:[]}],games:d.games.map(g=>g.id==='tide'?{...g,releases:g.releases.slice(-1),proposals:g.proposals.filter(p=>p.id==='tide-2').map(p=>({...p,status:'running'}))}:g)}:d);
 assert.equal(page.$('#funding .steps .now').textContent,'NowGet a review from another model');assert.equal(page.window.document.querySelectorAll('.steps .done').length,2);
 await page.vote('tide-2',2,'me');await page.vote('tide-2',3);
 building=false;await page.tick();
 assert.match(page.$('#ready').textContent,/Version 2 is ready, and you helped build it/);
 page.$('#ready-play').click();assert.equal(page.$('#overlay').style.display,'none','it starts version 2');assert.equal(page.$('#ready').textContent,'');
 assert.match(page.$('#stage .eyebrow').textContent,/RELEASE 2/);
 page.close();
}

// One tap on a phone gives one spark, and the button works again after an error.
{
 const page=await open('#/game/tide');let fail=true;const real=page.window.fetch;
 page.window.fetch=async(path,init)=>path==='/api/vote'&&fail?Response.json({error:'Try again.'},{status:500}):real(path,init);
 page.$('#phone-fund').click();await settle();assert.match(page.$('#notice').textContent,/Try again/);assert.equal(page.$('#phone-fund').disabled,false);
 fail=false;page.$('#phone-fund').click();await settle();assert.match(page.$('#phone-bar').textContent,/1 of 5/);
 page.close();
}
// A visitor can open and play a game, but sees no wallet, Workshop or controls that would fail.
{
 const page=await open('#/game/tide',x=>x,true),off=s=>!!page.$(s).closest('[hidden]');
 assert.match(page.$('#stage h1').textContent,/\S/,'a shared link opens its game');
 page.$('#play').click();assert.equal(page.$('#overlay').style.display,'none');
 for(const s of ['#account','[data-nav="workshop"]','#messages'])assert.ok(off(s),s);
 for(const s of ['#fund','#amount','#phone-fund','[data-sponsor]'])assert.equal(page.$(s),null,s);
 assert.equal(page.$('#funding a.button').getAttribute('href'),'/sign-in#/game/tide');assert.equal(page.$('header [data-signin]').getAttribute('href'),'/sign-in#/game/tide');assert.ok(!off('header [data-signin]'));
 await page.tick();assert.deepEqual(page.asked,['/api/state','/api/arcade'],'visitors do not poll');
 await page.go('');assert.ok(page.$('#games').children.length>0);assert.ok(page.$('#ideas').children.length>0);
 await page.go('#/game/foundry');assert.match(page.$('#stage').textContent,/Foundry is a product/);
 await page.go('#/workshop');assert.ok(off('#view-workshop'));assert.match(page.$('#alert').textContent,/Sign in to see the Workshop/);assert.equal(page.$('header [data-signin]').getAttribute('href'),'/sign-in#/workshop');
 await page.go('#/');assert.ok(off('#alert'));
 page.close();
}
{
 // A visitor sees where a build stands without promises about steps they cannot follow.
 let status='open';const p=g=>({...g.proposals[0],status,funded:g.proposals[0].goal});
 for(const [now,words] of [['open',/Fully backed.*waiting to be built/],['running',/The models are building this now/]]){status=now;const page=await open('#/game/tide',d=>({...d,games:d.games.map(g=>g.id==='tide'?{...g,proposals:[p(g)]}:g)}),true);assert.match(page.$('#funding').textContent,words);assert.equal(page.$('.steps'),null);assert.equal(page.$('#funding a.button').textContent,'Sign in');page.close()}
}
// A patron is never shown the visitor page. If their session ends mid-game, the game stays and the page says so.
{
 const page=await open('#/game/tide');assert.deepEqual(page.asked,['/api/state']);assert.ok(page.$('header [data-signin]').hidden);assert.equal(page.$('#account').hidden,false);assert.equal(page.$('[data-nav="workshop"]').hidden,false);
 page.$('#play').click();page.signOut();await page.tick();
 assert.match(page.$('#alert').textContent,/signed out/);assert.equal(page.$('#overlay').style.display,'none');assert.ok(!page.asked.includes('/api/arcade'));
 page.close();
}
console.log('Client tests passed.');
