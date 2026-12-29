// OpenRouter keys are spend-capable credentials. Only this server module handles them.
// OAuth state is one-use and bound to the existing passkey account, not to the callback URL.
import {b64,unb64,hash,originFor} from './auth.js';
export const MODELS={architect:'openai/gpt-4.1-mini',maker:'google/gemini-2.5-flash-lite',critic:'qwen/qwen3-235b-a22b-2507'};
export const ACCOUNT_CAP=5;
const TTL=30*24*3600, FLOW_TTL=600, BASE='https://openrouter.ai', encoder=new TextEncoder();
const now=()=>Math.floor(Date.now()/1000), random=()=>b64(crypto.getRandomValues(new Uint8Array(32)));
const q=(db,sql,...args)=>db.prepare(sql).bind(...args), first=(db,sql,...args)=>q(db,sql,...args).first(), run=(db,sql,...args)=>q(db,sql,...args).run();
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'}});
export const patronMode=env=>env.FOUNDRY_MODE==='patron';
export function patronReady(env){return patronMode(env)&&/^[-_a-zA-Z0-9]{43}$/.test(env.FOUNDRY_CREDENTIAL_KEY||'')&&!!originFor(env)}
async function encryptionKey(env){if(!patronReady(env))throw Error('Patron connections unavailable');return crypto.subtle.importKey('raw',unb64(env.FOUNDRY_CREDENTIAL_KEY),{name:'AES-GCM'},false,['encrypt','decrypt'])}
async function seal(env,value,context){const iv=crypto.getRandomValues(new Uint8Array(12));const out=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode(context)},await encryptionKey(env),encoder.encode(value));return b64(iv)+'.'+b64(out)}
async function open(env,token,context){const [iv,cipher]=token.split('.');return new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:unb64(iv),additionalData:encoder.encode(context)},await encryptionKey(env),unb64(cipher)))}
const flowAAD=(user,state)=>'foundry/openrouter/pkce/v1/'+user+'/'+state, keyAAD=(user,id)=>'foundry/openrouter/key/v1/'+user+'/'+id;
const keyFormat=key=>typeof key==='string'&&/^sk-or-v1-[a-f0-9]{64}$/.test(key);
export async function connectionStatus(db,user){await run(db,'DELETE FROM openrouter_connections WHERE user_id=? AND expires<=?',user,now());const row=await first(db,'SELECT credit_limit,expires,auto,EXISTS(SELECT 1 FROM funding_holds WHERE holder=connection_id AND until>?) AS held FROM openrouter_connections WHERE user_id=? AND expires>?',now(),user,now());return row?{connected:true,auto:!!row.auto,held:!!row.held,limit:row.credit_limit,expires:new Date(row.expires*1000).toISOString()}:{connected:false}}
async function requestJSON(path,opts={},timeout=10000){const r=await fetch(BASE+path,{...opts,redirect:'error',signal:AbortSignal.timeout(timeout)});if(!r.ok)throw Error('OpenRouter request not accepted');return r.json()}
export async function checkKey(key,required=0,timeout=10000){
 const data=(await requestJSON('/api/v1/key',{headers:{Authorization:'Bearer '+key}},timeout)).data;
 // A prefilled cap is editable on OpenRouter's consent screen. Require the issued key
 // to actually be capped, not recurring, and to have enough remaining credit.
 if(!data||typeof data.limit!=='number'||!(data.limit>0&&data.limit<=ACCOUNT_CAP)||data.limit_reset!=null||typeof data.limit_remaining!=='number'||data.limit_remaining<=required)throw Error('OpenRouter key limit is invalid or exhausted');
 return data.limit;
}
async function start(db,env,user){
 const state=random(),verifier=random(),expires=now()+FLOW_TTL;
 await db.batch([q(db,'DELETE FROM openrouter_flows WHERE expires<=? OR user_id=?',now(),user),q(db,'INSERT INTO openrouter_flows(user_id,state,verifier,expires) VALUES(?,?,?,?)',user,state,await seal(env,verifier,flowAAD(user,state)),expires)]);
 const u=new URL(BASE+'/auth');
 for(const [k,v] of Object.entries({callback_url:originFor(env).origin+'/openrouter/callback',code_challenge:await hash(verifier),code_challenge_method:'S256',state,key_label:'Game Foundry',limit:String(ACCOUNT_CAP),expiration:'30-days'}))u.searchParams.set(k,v);
 return json({url:u.href});
}
async function finish(db,env,user,body){
 if(typeof body?.state!=='string'||!/^[-_a-zA-Z0-9]{43}$/.test(body.state)||typeof body.code!=='string'||!body.code||body.code.length>2048)return json({error:'Invalid authorization callback.'},400);
 const flow=await first(db,'UPDATE openrouter_flows SET claimed=1 WHERE user_id=? AND state=? AND expires>? AND claimed=0 RETURNING *',user,body.state,now());
 if(!flow)return json({error:'This authorization expired or belongs to a different patron. Connect again.'},409);
 try{
  const verifier=await open(env,flow.verifier,flowAAD(user,body.state));
  const response=await requestJSON('/api/v1/auth/keys',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:body.code,code_verifier:verifier,code_challenge_method:'S256'})});
  if(!keyFormat(response.key))throw Error('Invalid issued key');
  const limit=await checkKey(response.key),id=random(),created=new Date().toISOString();
  const encrypted=await seal(env,response.key,keyAAD(user,id));
  // If the patron disconnected or started over during exchange, do not restore the connection.
  const result=await db.batch([q(db,`INSERT INTO openrouter_connections(user_id,connection_id,encrypted_key,credit_limit,expires,created)
    SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM openrouter_flows WHERE user_id=? AND state=? AND claimed=1 AND expires>?)
    ON CONFLICT(user_id) DO UPDATE SET connection_id=excluded.connection_id,encrypted_key=excluded.encrypted_key,credit_limit=excluded.credit_limit,expires=excluded.expires,created=excluded.created,auto=0,last_used=NULL`,user,id,encrypted,limit,now()+TTL,created,user,body.state,now()),q(db,'DELETE FROM openrouter_flows WHERE user_id=? AND state=?',user,body.state)]);
  if(!result[0].meta.changes)return json({error:'Authorization was cancelled. Revoke the unused key in OpenRouter settings.'},409);
  return json({ok:true});
 }catch{
  await run(db,'DELETE FROM openrouter_flows WHERE user_id=? AND state=?',user,body.state);
  return json({error:'Connection failed. Authorize a capped non-recurring key of $5 or less, with credit remaining. Revoke any unused key in OpenRouter settings and try again.'},400);
 }
}
export async function handleOpenRouter(request,env,user){
 if(!user)return json({error:'Passkey sign-in required'},401);
 if(!patronReady(env))return json({error:'OpenRouter connection is unavailable'},503);
 const path=new URL(request.url).pathname;
 if(path==='/api/openrouter/status'&&request.method==='GET')return json(await connectionStatus(env.DB,user));
 if(request.method!=='POST')return json({error:'Method not allowed'},405);
 if(request.headers.get('origin')!==originFor(env).origin)return json({error:'Invalid origin'},403);
 if(!(request.headers.get('content-type')||'').startsWith('application/json'))return json({error:'JSON required'},415);
 // Bound streamed input, not just the client-supplied Content-Length.
 const r=request.body?.getReader();if(!r)return json({error:'Missing body'},400);
 let buf='';const decoder=new TextDecoder();while(true){const {done,value}=await r.read();if(done)break;buf+=decoder.decode(value,{stream:true});if(buf.length>6000){await r.cancel();return json({error:'Request too large'},413)}}buf+=decoder.decode();
 let body;try{body=JSON.parse(buf)}catch{return json({error:'Invalid JSON'},400)}
 if(path==='/api/openrouter/start')return start(env.DB,env,user);
 if(path==='/api/openrouter/finish')return finish(env.DB,env,user,body);
 // Automatic use is a standing choice for this one key. A new key starts at "ask me first".
 if(path==='/api/openrouter/auto'){
  if(typeof body?.auto!=='boolean')return json({error:'Choose how your key is used.'},400);
  const r=await run(env.DB,'UPDATE openrouter_connections SET auto=? WHERE user_id=? AND expires>?',body.auto?1:0,user,now());
  return r.meta.changes?json({ok:true}):json({error:'Connect OpenRouter first.'},409);
 }
 if(path==='/api/openrouter/disconnect'){
  await env.DB.batch([q(env.DB,'DELETE FROM openrouter_flows WHERE user_id=?',user),q(env.DB,'DELETE FROM openrouter_connections WHERE user_id=?',user)]);
  return json({ok:true});
 }
 return json({error:'Not found'},404);
}
async function unlock(env,row){const key=await open(env,row.encrypted_key,keyAAD(row.user_id,row.connection_id));if(!keyFormat(key))throw Error('invalid sponsor key');return key}
export async function connectionKey(db,env,user){const row=await first(db,'SELECT * FROM openrouter_connections WHERE user_id=? AND expires>?',user,now());return row?unlock(env,row):null}
// A donated key pays only while its owner still allows automatic use when the build begins.
export async function sponsorKey(db,env,pid,{check=false,required=0,timeout=10000}={}){
 const row=await first(db,`SELECT c.*,f.source FROM build_funding f JOIN openrouter_connections c ON c.user_id=f.patron AND c.connection_id=f.connection_id
   WHERE f.proposal_id=? AND c.expires>?`,pid,now());
 if(!row||check&&row.source==='donated'&&!row.auto)throw Error('sponsor disconnected');
 const key=await unlock(env,row);
 if(check)await checkKey(key,required,timeout);
 return key;
}
// The studio's own key may have any limit; it only has to work and cover one build.
export async function checkServerKey(key,required,timeout){
 const data=(await requestJSON('/api/v1/key',{headers:{Authorization:'Bearer '+key}},timeout)).data;
 if(!data||data.limit_remaining!=null&&!(data.limit_remaining>required))throw Error('Studio key is exhausted');
}
export function callbackPage(){
 return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Connect OpenRouter · Foundry</title></head><body style="font:16px system-ui;background:#10131a;color:#f0f1f6;padding:30px"><h1>Connecting OpenRouter</h1><p id="status" role="status">Checking your one-time authorization…</p><p><a href="/" style="color:#a4cafe">Return to Foundry</a> · <a href="https://openrouter.ai/settings/keys" rel="noreferrer" style="color:#a4cafe">Manage OpenRouter keys</a></p><script>('+callbackClient.toString()+')()</script></body></html>';
}
async function callbackClient(){
 const q=new URLSearchParams(location.search),code=q.get('code'),state=q.get('state');
 history.replaceState(null,'','/openrouter/callback');
 function status(text){document.getElementById('status').textContent=text}
 if(!code||!state){status('Connection cancelled. You can return to Foundry.');return}
 try{
  const r=await fetch('/api/openrouter/finish',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code,state})});
  const b=await r.json();if(!r.ok)throw Error(b.error||'Connection failed.');
  const back=sessionStorage.getItem('foundry-return');sessionStorage.removeItem('foundry-return');
  location.replace('/'+(back?.startsWith('#/')?back:''));
 }catch(e){status(e.message+' If needed, sign in and start the connection again.')}
}
