const q=(db,s,...v)=>db.prepare(s).bind(...v);
const run=(db,s,...v)=>q(db,s,...v).run();
const rows=async(db,s,...v)=>(await q(db,s,...v).all()).results;
const now=()=>new Date().toISOString();
// One time budget for the entire Worker job, not an independent timeout per call.
export const JOB_BUDGET_MS=24000;
export function remainingMs(deadline,maximum){const ms=Math.min(maximum,deadline-Date.now());if(ms<500)throw Error('deadline');return ms;}
export async function beginJob(db,pid){await run(db,"INSERT OR IGNORE INTO execution_jobs(proposal_id,phase,outcome,started_at) VALUES(?,'preflight','running',?)",pid,now());}
export async function phase(db,pid,name){await run(db,"UPDATE execution_jobs SET phase=? WHERE proposal_id=? AND outcome='running'",name,pid);}
export async function finishJob(db,pid,outcome,reason=null){await run(db,"UPDATE execution_jobs SET outcome=?,reason=?,finished_at=? WHERE proposal_id=? AND outcome='running'",outcome,reason,now(),pid);}
export async function beginCall(db,pid,stage,model){await run(db,"INSERT INTO execution_calls(proposal_id,stage,model,outcome,started_at) VALUES(?,?,?,'started',?)",pid,stage,model,now());}
function count(x){return Number.isSafeInteger(x)&&x>=0?x:null}
function cost(x){return typeof x==='number'&&Number.isFinite(x)&&x>=0?x:null}
function generation(x){return typeof x==='string'&&/^[a-zA-Z0-9_-]{1,200}$/.test(x)?x:null}
export async function finishCall(db,pid,stage,outcome,{body,httpStatus}={}){
 const u=body?.usage;
 await run(db,"UPDATE execution_calls SET outcome=?,finished_at=?,http_status=?,generation_id=?,prompt_tokens=?,completion_tokens=?,cost_usd=? WHERE proposal_id=? AND stage=? AND outcome='started'",outcome,now(),count(httpStatus),generation(body?.id),count(u?.prompt_tokens),count(u?.completion_tokens),cost(u?.cost),pid,stage);
}
export async function expireReceipts(db){
 await db.batch([q(db,"UPDATE execution_calls SET outcome='unknown',finished_at=? WHERE outcome='started' AND proposal_id IN (SELECT id FROM proposals WHERE status='failed')",now()),q(db,"UPDATE execution_jobs SET outcome='expired',reason='interrupted',finished_at=? WHERE outcome='running' AND proposal_id IN (SELECT id FROM proposals WHERE status='failed')",now())]);
}
// Patron-specific view; neither the contributor identity nor provider credentials/IDs
// leak to other patrons. Unknown cost is never represented as zero.
export async function sponsorReceipts(db,patron){
 const jobs=await rows(db,`SELECT p.id AS proposal_id,p.title,p.status,p.started_at,j.phase,j.outcome,j.reason,j.finished_at
 FROM openrouter_sponsors s JOIN proposals p ON p.id=s.proposal_id
 LEFT JOIN execution_jobs j ON j.proposal_id=p.id LEFT JOIN metered_jobs m ON m.proposal_id=p.id
 WHERE s.patron=? AND (j.proposal_id IS NOT NULL OR m.proposal_id IS NOT NULL) ORDER BY p.started_at DESC LIMIT 20`,patron);
 const calls=await rows(db,`SELECT c.* FROM execution_calls c JOIN openrouter_sponsors s ON c.proposal_id=s.proposal_id
 WHERE s.patron=? AND c.proposal_id IN (SELECT p.id FROM openrouter_sponsors s2 JOIN proposals p ON p.id=s2.proposal_id LEFT JOIN execution_jobs j2 ON j2.proposal_id=p.id LEFT JOIN metered_jobs m ON m.proposal_id=p.id WHERE s2.patron=? AND (j2.proposal_id IS NOT NULL OR m.proposal_id IS NOT NULL) ORDER BY p.started_at DESC LIMIT 20)
 ORDER BY c.started_at,c.stage`,patron,patron);
 return jobs.map(j=>{const stages=calls.filter(c=>c.proposal_id===j.proposal_id).map(({proposal_id,...c})=>c);return {...j,stages,known_cost_usd:stages.reduce((sum,c)=>sum+(c.cost_usd??0),0),cost_complete:!!j.finished_at&&j.outcome!=='expired'&&stages.length>0&&stages.every(c=>c.cost_usd!==null&&c.outcome!=='started'&&c.outcome!=='unknown')};});
}
