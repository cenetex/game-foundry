// Who pays for a fully backed build. Sparks never pay. The order is:
// 1. the studio's own key, inside a fixed budget per UTC day;
// 2. keys donated for automatic use, least recently used first;
// 3. a patron who approves this one build.
// Every claim is one atomic batch, so two requests cannot fund the same build or
// both spend the last of the budget.
import {patronReady,sponsorKey,connectionKey,checkKey,checkServerKey} from './openrouter.js';
export const DAILY_BUILDS=3;
// More than three bounded calls can cost under the provider price ceilings.
export const BUILD_RESERVE=0.12;
const HOLD=3600,SERVER='server';
const q=(db,s,...v)=>db.prepare(s).bind(...v),first=(db,s,...v)=>q(db,s,...v).first(),run=(db,s,...v)=>q(db,s,...v).run();
const seconds=()=>Math.floor(Date.now()/1000),iso=()=>new Date().toISOString(),day=()=>iso().slice(0,10);
const BACKED="p.status='open' AND p.goal<=coalesce((SELECT sum(amount) FROM votes WHERE proposal_id=p.id),0)";
const STARTED="(SELECT count(*) FROM (SELECT proposal_id FROM metered_jobs WHERE day=? UNION SELECT id FROM proposals WHERE status IN ('queued','running')))";
const SPENT="coalesce((SELECT sum(coalesce(charged_usd,reserved_usd)) FROM build_funding WHERE source='server' AND day=?),0)";
const FREE="NOT EXISTS(SELECT 1 FROM build_funding f JOIN proposals a ON a.id=f.proposal_id WHERE f.patron=c.user_id AND a.status IN ('queued','running'))";
const HELD="EXISTS(SELECT 1 FROM funding_holds h WHERE h.holder=c.connection_id AND h.until>?)";
export function nightlyBudget(env){const n=Number(env.FOUNDRY_NIGHTLY_USD);return env.OPENROUTER_API_KEY&&Number.isFinite(n)&&n>0&&n<=100?n:0}
async function claim(db,pid,insert){
 const out=await db.batch([insert,
  q(db,"UPDATE openrouter_connections SET last_used=? WHERE changes()=1 AND connection_id=(SELECT connection_id FROM build_funding WHERE proposal_id=?)",iso(),pid),
  q(db,"UPDATE proposals SET status='queued' WHERE id=? AND status='open' AND EXISTS(SELECT 1 FROM build_funding WHERE proposal_id=proposals.id)",pid)]);
 return Boolean(out[0].meta.changes);
}
const INSERT='INSERT OR IGNORE INTO build_funding(proposal_id,source,patron,connection_id,day,reserved_usd,created) ';
function claimServer(db,env,pid){
 return claim(db,pid,q(db,INSERT+`SELECT p.id,'server',NULL,NULL,?,?,? FROM proposals p WHERE p.id=? AND ${BACKED} AND ${STARTED}<? AND ${SPENT}+?<=?
  AND NOT EXISTS(SELECT 1 FROM funding_holds WHERE holder='server' AND until>?)`,day(),BUILD_RESERVE,iso(),pid,day(),DAILY_BUILDS,day(),BUILD_RESERVE,nightlyBudget(env)+1e-9,seconds()));
}
function claimPatron(db,pid,user=null){
 return claim(db,pid,q(db,INSERT+`SELECT p.id,?,c.user_id,c.connection_id,?,0,? FROM proposals p JOIN openrouter_connections c ON c.expires>? AND ${user?'c.user_id=?':'c.auto=1 AND NOT '+HELD}
  WHERE p.id=? AND ${BACKED} AND ${STARTED}<? AND ${FREE} ORDER BY coalesce(c.last_used,''),c.created,c.connection_id LIMIT 1`,user?'approved':'donated',day(),iso(),seconds(),user||seconds(),pid,day(),DAILY_BUILDS));
}
// Fund the oldest waiting build without asking anyone, if a source allows it.
export async function routeFunding(db,env){
 const waiting=await first(db,`SELECT p.id FROM proposals p WHERE ${BACKED} ORDER BY p.created,p.id LIMIT 1`);
 if(waiting&&!(nightlyBudget(env)&&await claimServer(db,env,waiting.id)))await claimPatron(db,waiting.id);
}
// One patron approves one build. Returns an error message, or null when it is funded.
export async function approveBuild(db,env,user,pid){
 const mine=await first(db,"SELECT proposal_id FROM build_funding WHERE proposal_id=? AND patron=? AND source='approved'",pid,user);if(mine)return null;
 if(!await first(db,`SELECT p.id FROM proposals p WHERE p.id=? AND ${BACKED}`,pid))return 'This build is not waiting for a sponsor.';
 const key=await connectionKey(db,env,user);if(!key)return 'Connect OpenRouter first.';
 try{await checkKey(key,BUILD_RESERVE,4000)}catch{return 'OpenRouter did not accept your key. Check that it is active and has credit left, or reconnect.'}
 if(await claimPatron(db,pid,user))return null;
 return (await buildsLeft(db))?'This build has already started, or you are paying for another one right now.':'The studio has used all its builds for today. Try again after 00:00 UTC.';
}
// The key for a funded build. With check, also confirm it can still pay, before any model call.
export async function payingKey(db,env,pid,{check=false,timeout=4000}={}){
 const f=await first(db,'SELECT source FROM build_funding WHERE proposal_id=?',pid);if(!f)throw Error('sponsor disconnected');
 if(f.source!=='server')return sponsorKey(db,env,pid,{check,required:BUILD_RESERVE,timeout});
 if(!nightlyBudget(env))throw Error('sponsor disconnected');
 if(check)await checkServerKey(env.OPENROUTER_API_KEY,BUILD_RESERVE,timeout);
 return env.OPENROUTER_API_KEY;
}
// Nothing has been sent to a model yet, so the build can go back to waiting for another source.
export async function releaseFunding(db,pid,hold){
 const unpaid="NOT EXISTS(SELECT 1 FROM execution_calls WHERE proposal_id=?)";
 await db.batch([
  ...(hold?[q(db,`INSERT INTO funding_holds(holder,until) SELECT coalesce(connection_id,'${SERVER}'),? FROM build_funding WHERE proposal_id=? ON CONFLICT(holder) DO UPDATE SET until=excluded.until`,seconds()+HOLD,pid)]:[]),
  q(db,`UPDATE proposals SET status='open',started_at=NULL WHERE id=? AND status='running' AND ${unpaid}`,pid,pid),
  q(db,`DELETE FROM execution_jobs WHERE proposal_id=? AND ${unpaid}`,pid,pid),
  q(db,`DELETE FROM build_funding WHERE proposal_id=? AND ${unpaid}`,pid,pid)]);
}
// Replace the reservation with the reported cost. An unreported charge keeps the whole reservation.
export async function settleFunding(db,pid){
 await run(db,`UPDATE build_funding SET charged_usd=(SELECT CASE WHEN count(*)=count(cost_usd) THEN coalesce(sum(cost_usd),0) ELSE max(build_funding.reserved_usd,coalesce(sum(cost_usd),0)) END
  FROM execution_calls WHERE proposal_id=build_funding.proposal_id AND outcome!='not_sent') WHERE proposal_id=? AND source='server' AND charged_usd IS NULL`,pid);
}
async function buildsLeft(db){return Math.max(0,DAILY_BUILDS-(await first(db,`SELECT ${STARTED} AS n`,day())).n)}
// Shared with every signed-in patron: totals only, never who donates.
export async function fundingStatus(db,env){
 if(!patronReady(env))return null;
 const nightly=nightlyBudget(env),spent=(await first(db,`SELECT ${SPENT} AS n`,day())).n;
 const held=await first(db,"SELECT holder FROM funding_holds WHERE holder='server' AND until>?",seconds());
 const donors=(await first(db,`SELECT count(*) AS n FROM openrouter_connections c WHERE c.auto=1 AND c.expires>? AND NOT ${HELD}`,seconds(),seconds())).n;
 const left=Math.max(0,nightly-spent);
 return {nightly,left,serverReady:nightly>0&&!held&&left+1e-9>=BUILD_RESERVE,donors,buildsLeft:await buildsLeft(db),dailyBuilds:DAILY_BUILDS};
}
