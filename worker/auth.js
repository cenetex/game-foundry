import {generateRegistrationOptions,verifyRegistrationResponse,generateAuthenticationOptions,verifyAuthenticationResponse} from '@simplewebauthn/server';
const SESSION='__Host-foundry_session', TTL=7*24*60*60, CHALLENGE_TTL=300, MAX_CHALLENGES=128;
const encoder=new TextEncoder();
const random=()=>crypto.getRandomValues(new Uint8Array(32));
export const b64=buf=>btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
export const unb64=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
export const hash=async value=>b64(await crypto.subtle.digest('SHA-256',encoder.encode(value)));
const now=()=>Math.floor(Date.now()/1000);
const q=(db,sql,...params)=>db.prepare(sql).bind(...params);
const first=(db,sql,...params)=>q(db,sql,...params).first();
const run=(db,sql,...params)=>q(db,sql,...params).run();
const constantEqual=(a,b)=>{if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length)return false;let c=0;for(let i=0;i<a.length;i++)c|=a.charCodeAt(i)^b.charCodeAt(i);return c===0};
const json=(data,status=200,cookie)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...(cookie?{'Set-Cookie':cookie}:{})}});
const cookie=(token,maxAge)=>`${SESSION}=${token}; Path=/; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=Strict`;
function readCookie(request){const m=(request.headers.get('cookie')||'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(SESSION+'='));return m.length===1?m[0].slice(SESSION.length+1):null;}
export function originFor(env){const s=env.FOUNDRY_ORIGIN||'https://foundry.cenetex.com';let u;try{u=new URL(s)}catch{return null}if(u.origin!==s||!(u.protocol==='https:'||u.hostname==='localhost'&&u.protocol==='http:'))return null;return u;}
export function canonicalRequest(request,env){const expected=originFor(env);return expected&&new URL(request.url).origin===expected.origin;}
export async function sessionUser(request,env){
 // Only an explicitly injected Boolean test binding can enable synthetic local patrons.
 // Never trust an internet client's ChatGPT or arbitrary user-id header in production.
 if(env.FOUNDRY_LOCAL_FIXTURE===true)return request.headers.get('oai-authenticated-user-id')||null;
 if(!env.DB||!canonicalRequest(request,env))return null;
 const token=readCookie(request);if(!token||!/^[-_a-zA-Z0-9]{43}$/.test(token))return null;
 const s=await first(env.DB,'SELECT user_id FROM passkey_sessions WHERE hash=? AND expires>?',await hash(token),now());return s?.user_id||null;
}
export function registrationMode(env){return /^[-_a-zA-Z0-9]{43}$/.test(env.FOUNDRY_INVITE_HASH||'')?'invite':'closed';}
export async function invitationUnused(env){return registrationMode(env)==='invite'&&!await first(env.DB,'SELECT hash FROM passkey_invites_used WHERE hash=?',env.FOUNDRY_INVITE_HASH);}
async function saveChallenge(db,challenge,purpose,user=null,invite=null){const id=b64(random()),t=now();await db.batch([q(db,'DELETE FROM passkey_challenges WHERE expires<=?',t),q(db,'DELETE FROM passkey_sessions WHERE expires<=?',t),q(db,`INSERT INTO passkey_challenges (id,challenge,purpose,user_id,invite_hash,expires) SELECT ?,?,?,?,?,? WHERE (SELECT count(*) FROM passkey_challenges)<${MAX_CHALLENGES}`,id,challenge,purpose,user,invite,t+CHALLENGE_TTL)]).then(res=>{if(!res[2].meta.changes)throw Error('challenge capacity')});return id;}
async function consumeChallenge(db,id,purpose){if(typeof id!=='string'||!/^[-_a-zA-Z0-9]{43}$/.test(id))return null;return first(db,'DELETE FROM passkey_challenges WHERE id=? AND purpose=? AND expires>? RETURNING *',id,purpose,now());}
async function body(request){if(!(request.headers.get('content-type')||'').startsWith('application/json'))throw Error('body type');const len=Number(request.headers.get('content-length')||0);if(len>65536)throw Error('body size');const reader=request.body?.getReader();if(!reader)throw Error('missing body');let bytes=0,parts=[];while(true){const {value,done}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>65536){await reader.cancel();throw Error('body size')}parts.push(value)}const combined=new Uint8Array(bytes);let p=0;for(const v of parts){combined.set(v,p);p+=v.length}return JSON.parse(new TextDecoder().decode(combined));}
async function newSession(db,user,dbWrites=[]){const token=b64(random()),sessionHash=await hash(token);await db.batch([...dbWrites,q(db,'INSERT INTO passkey_sessions VALUES (?,?,?)',sessionHash,user,now()+TTL)]);return json({ok:true},200,cookie(token,TTL));}
export async function handleAuth(request,env){
 const path=new URL(request.url).pathname,expected=originFor(env),db=env.DB;
 if(!db||!expected)return json({error:'Authentication unavailable'},503);
 if(!canonicalRequest(request,env))return json({error:'Use the canonical Foundry domain'},421);
 if(path==='/auth/status'&&request.method==='GET')return json({authenticated:!!await sessionUser(request,env),registration:await invitationUnused(env)?'invite':'closed'});
 if(request.method!=='POST')return json({error:'Method not allowed'},405);
 // All mutations require an explicit same-origin browser request. Missing origin is rejected.
 if(request.headers.get('origin')!==expected.origin)return json({error:'Invalid origin'},403);
 try{
  const data=await body(request);
  if(path==='/auth/register/options'){
   if(typeof data.invite!=='string'||data.invite.length>256||!await invitationUnused(env)||!constantEqual(await hash(data.invite.trim()),env.FOUNDRY_INVITE_HASH))return json({error:'An unused Foundry invitation is required'},403);
   const user=b64(random());const opt=await generateRegistrationOptions({rpName:'Game Foundry',rpID:expected.hostname,userID:unb64(user),userName:'Patron '+user.slice(0,8),userDisplayName:'Foundry patron '+user.slice(0,8),attestationType:'none',authenticatorSelection:{residentKey:'required',requireResidentKey:true,userVerification:'required'},supportedAlgorithmIDs:[-7,-257]});
   return json({options:opt,challengeId:await saveChallenge(db,opt.challenge,'register',user,env.FOUNDRY_INVITE_HASH)});
  }
  if(path==='/auth/backup/options'){
   const user=await sessionUser(request,env);if(!user)return json({error:'Sign in required'},401);
   const keys=(await q(db,'SELECT id,transports FROM passkey_credentials WHERE user_id=?',user).all()).results;if(keys.length>=5)return json({error:'Maximum five passkeys per patron'},409);
   const opt=await generateRegistrationOptions({rpName:'Game Foundry',rpID:expected.hostname,userID:unb64(user),userName:'Patron '+user.slice(0,8),userDisplayName:'Foundry patron '+user.slice(0,8),attestationType:'none',excludeCredentials:keys.map(k=>({id:k.id,transports:JSON.parse(k.transports)})),authenticatorSelection:{residentKey:'required',requireResidentKey:true,userVerification:'required'},supportedAlgorithmIDs:[-7,-257]});
   return json({options:opt,challengeId:await saveChallenge(db,opt.challenge,'register',user,null)});
  }
  if(path==='/auth/backup/verify'){
   const user=await sessionUser(request,env);if(!user)return json({error:'Sign in required'},401);const c=await consumeChallenge(db,data.challengeId,'register');if(!c||c.invite_hash!==null||c.user_id!==user)return json({error:'Backup challenge expired'},400);
   const v=await verifyRegistrationResponse({response:data.response,expectedChallenge:c.challenge,expectedOrigin:expected.origin,expectedRPID:expected.hostname,requireUserVerification:true});if(!v.verified||!v.registrationInfo)return json({error:'Passkey verification failed'},400);
   const cred=v.registrationInfo.credential;const result=await run(db,'INSERT INTO passkey_credentials(id,user_id,public_key,counter,transports,created) SELECT ?,?,?,?,?,? WHERE (SELECT count(*) FROM passkey_credentials WHERE user_id=?)<5',cred.id,user,b64(cred.publicKey),cred.counter,JSON.stringify(cred.transports||[]),new Date().toISOString(),user);if(!result.meta.changes)return json({error:'Maximum five passkeys per patron'},409);return json({ok:true})
  }
  if(path==='/auth/register/verify'){
   const c=await consumeChallenge(db,data.challengeId,'register');if(!c||!constantEqual(c.invite_hash,env.FOUNDRY_INVITE_HASH)||!await invitationUnused(env))return json({error:'Invitation or challenge expired'},400);
   const v=await verifyRegistrationResponse({response:data.response,expectedChallenge:c.challenge,expectedOrigin:expected.origin,expectedRPID:expected.hostname,requireUserVerification:true});
   if(!v.verified||!v.registrationInfo)return json({error:'Passkey verification failed'},400);
   const cred=v.registrationInfo.credential,created=new Date().toISOString();
   if(!cred?.id||!cred.publicKey||!Number.isSafeInteger(cred.counter))return json({error:'Invalid passkey'},400);
   // D1 batch atomically consumes the invite and creates one user, credential, and session.
   // A second concurrent registration with the same invite fails the unique key; no second patron.
   return await newSession(db,c.user_id,[q(db,'INSERT INTO passkey_invites_used VALUES (?,?)',c.invite_hash,created),q(db,'INSERT INTO passkey_users VALUES (?,?)',c.user_id,created),q(db,'INSERT INTO passkey_credentials VALUES (?,?,?,?,?,?)',cred.id,c.user_id,b64(cred.publicKey),cred.counter,JSON.stringify(cred.transports||[]),created)]);
  }
  if(path==='/auth/login/options'){
   const opt=await generateAuthenticationOptions({rpID:expected.hostname,userVerification:'required',allowCredentials:[]});return json({options:opt,challengeId:await saveChallenge(db,opt.challenge,'authenticate')});
  }
  if(path==='/auth/login/verify'){
   const c=await consumeChallenge(db,data.challengeId,'authenticate');if(!c||typeof data.response?.id!=='string')return json({error:'Authentication failed'},400);
   const cred=await first(db,'SELECT * FROM passkey_credentials WHERE id=?',data.response.id);
   if(!cred||data.response.response?.userHandle!==cred.user_id)return json({error:'Authentication failed'},400);
   const v=await verifyAuthenticationResponse({response:data.response,expectedChallenge:c.challenge,expectedOrigin:expected.origin,expectedRPID:expected.hostname,credential:{id:cred.id,publicKey:unb64(cred.public_key),counter:cred.counter,transports:JSON.parse(cred.transports)},requireUserVerification:true});
   if(!v.verified||!v.authenticationInfo)return json({error:'Authentication failed'},400);
   const next=v.authenticationInfo.newCounter;if(!Number.isSafeInteger(next)||next<cred.counter)return json({error:'Authentication failed'},400);
   // Counter update is monotonic: never lower a credential's count during concurrent assertions.
   const token=b64(random()),h=await hash(token);const out=await db.batch([q(db,'UPDATE passkey_credentials SET counter=? WHERE id=? AND counter=?',next,cred.id,cred.counter),q(db,'INSERT INTO passkey_sessions (hash,user_id,expires) SELECT ?,user_id,? FROM passkey_credentials WHERE id=? AND changes()=1',h,now()+TTL,cred.id)]);if(!out[1].meta.changes)return json({error:'Please try signing in again'},409);return json({ok:true},200,cookie(token,TTL));
  }
  if(path==='/auth/logout'){const token=readCookie(request);if(token&&/^[-_a-zA-Z0-9]{43}$/.test(token))await run(db,'DELETE FROM passkey_sessions WHERE hash=?',await hash(token));return json({ok:true},200,cookie('',0))}
  return json({error:'Not found'},404);
 }catch(e){return json({error:'Passkey operation could not be verified. Try again.'},400)}
}
