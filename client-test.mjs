// Runs the real page in a DOM against the real worker, and drives the 1.8s poll by hand.
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {D1} from './local/d1.mjs';
import worker,{createGridVM} from './worker/index.js';

const origin='https://foundry.test',vm=createGridVM();
const settle=async()=>{for(let i=0;i<20;i++)await new Promise(r=>setTimeout(r,1))};

async function open(hash='',change=x=>x){
 const env={DB:new D1(),FOUNDRY_LOCAL_FIXTURE:true},jobs=[];
 const call=(path,patron,init={})=>worker.fetch(new Request(origin+path,{...init,headers:{...init.headers,origin,'oai-authenticated-user-id':patron}}),env,{waitUntil:p=>jobs.push(p)});
 const html=await (await call('/','me')).text();
 let poll;
 const dom=new JSDOM(html,{url:origin+'/'+hash,runScripts:'dangerously',pretendToBeVisual:true,beforeParse(w){
  w.HTMLCanvasElement.prototype.getContext=()=>new Proxy({},{get:()=>()=>{},set:()=>true});
  w.scrollTo=()=>{};
  w.fetch=async(path,init)=>{const r=await call(path,'me',init);return path==='/api/state'?Response.json(change(await r.json())):r};
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true};
  w.setInterval=fn=>{poll=fn;return 1};
 }});
 await settle();
 const $=s=>dom.window.document.querySelector(s);
 const read=async()=>(await call('/api/state','me')).json();
 const vote=async(proposal,amount,patron='other')=>{const r=await call('/api/vote',patron,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:crypto.randomUUID(),proposal,amount})});assert.equal(r.status,200);await Promise.all(jobs.splice(0))};
 const tick=async()=>{poll();await settle()};
 const game=async id=>(await read()).games.find(g=>g.id===id);
 const go=async hash=>{dom.window.location.hash=hash;await settle()};
 return {$,go,window:dom.window,read,vote,tick,game,close:()=>dom.window.close()};
}
const openProposal=g=>g.proposals.find(p=>p.status==='open');
const solve=(page,board)=>{for(const d of vm.prove(board).moves)page.$('[data-dir="'+d+'"]').click()};

// Votes and a new release arriving between rooms must not restart the game.
{
 const page=await open();
 let grid=(await page.read()).games.find(g=>g.kind==='grid');
 while(!grid.releases.length){const p=openProposal(grid);await page.vote(p.id,Math.min(10,p.goal-p.funded),'patron-'+p.funded);grid=await page.game(grid.id)}
 await page.tick();await page.go('#/game/'+grid.id);
 const first=grid.releases[0],{boards}=vm.compile(first.spec);assert.ok(boards.length>1);
 page.$('#play').click();solve(page,boards[0]);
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
 assert.match(page.$('#notice').textContent,/1 spark allocated/);assert.equal(page.$('#amount').value,'1');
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

// Without OpenRouter a patron cannot give the last spark. The game page says why and opens the account sheet.
{
 const page=await open('#/game/tide',d=>({...d,mode:'patron',openrouter:null})),p=openProposal(await page.game('tide'));
 assert.equal(page.$('#amount').options.length,p.goal-p.funded-1,'the last spark is held back');
 await page.vote(p.id,p.goal-p.funded-1);await page.tick();
 assert.equal(page.$('#fund').disabled,true);
 page.$('[data-account]').click();
 assert.equal(page.$('#account-sheet').open,true);assert.equal(page.$('#router-panel').hidden,false);
 page.close();
}
console.log('Client tests passed.');
