// Model proposals are executable contracts, never unbounded promises about the engine.
const orders=['library','pitches','popular','recent'],accents=['gold','mint','violet','blue'];
const goals=['exit','collect','crates','switch'],features=['doors','traps','portals'];
const labels={exit:'reach the exit',collect:'collect every gem',crates:'push crates onto their targets',switch:'activate every switch',doors:'switch-operated doors',traps:'fatal traps',portals:'paired portals'};
const integer=(n,min,max)=>Number.isInteger(n)&&n>=min&&n<=max;
const distinct=(a,allowed,min=0)=>Array.isArray(a)&&a.length>=min&&new Set(a).size===a.length&&a.every(x=>allowed.includes(x));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const sortBy=(a,order)=>order.filter(v=>a.includes(v));
export function canonicalPlan(kind,p){
 if(!p||typeof p!=='object'||Array.isArray(p))throw Error('invalid proposal plan');
 if(kind==='platform'){
  if(!orders.includes(p.order)||!accents.includes(p.accent))throw Error('invalid platform plan');
  return {kind,order:p.order,accent:p.accent};
 }
 if(kind==='grid'){
  if(!integer(p.rooms,1,3)||!distinct(p.goals,goals,1)||!distinct(p.features,features))throw Error('invalid grid plan');
  return {kind,rooms:p.rooms,goals:sortBy(p.goals,goals),features:sortBy(p.features,features)};
 }
 if(!['collect','rhythm','dodge'].includes(kind)||!/^#[0-9a-f]{6}$/i.test(p.palette)||!integer(p.speed,1,6)||!integer(p.target,5,60)||!integer(p.pressure,1,8)||!integer(p.duration,20,90)||kind==='dodge'&&p.target>p.duration)throw Error('invalid classic plan');
 return {kind,palette:p.palette.toLowerCase(),speed:p.speed,target:p.target,pressure:p.pressure,duration:p.duration};
}
export function planFromSpec(spec){
 if(spec.kind!=='grid')return canonicalPlan(spec.kind,spec);
 const map=spec.levels.flatMap(l=>l.map).join('');
 return canonicalPlan('grid',{rooms:spec.levels.length,goals:spec.goals,features:features.filter(f=>map.includes({doors:'d',traps:'!',portals:'?'}[f]))});
}
export function planMatches(spec,plan){return same(planFromSpec(spec),canonicalPlan(spec.kind,plan))}
export function planPrompt(p){
 if(p.kind==='platform')return 'Set the studio catalogue order to '+p.order+' and the accent to '+p.accent+'. Do not change identity, funding, credentials, model execution, validation, deployment or permissions.';
 if(p.kind==='grid')return 'Build '+p.rooms+' room'+(p.rooms===1?'':'s')+' in the Arcade VM. Every room must '+p.goals.map(g=>labels[g]).join(', ')+'. Include '+(p.features.length?p.features.map(f=>labels[f]).join(', '):'no extra hazards, doors or portals')+'. Use only the current VM entities and rules; prove every room.';
 return 'Set '+p.kind+' speed to '+p.speed+', target to '+p.target+', pressure to '+p.pressure+', duration to '+p.duration+' seconds and palette to '+p.palette+'. Keep the existing controls and mechanic.';
}
export function planTitle(p){
 if(p.kind==='platform')return 'Studio: '+p.order+' catalogue · '+p.accent+' accent';
 if(p.kind==='grid')return 'Puzzle: '+p.rooms+' room'+(p.rooms===1?'':'s')+' · '+p.goals.join(' + ');
 return 'Tune '+p.kind+' · target '+p.target+' · pressure '+p.pressure;
}
export function planContract(kind){
 if(kind==='platform')return 'nextPlan: {order:"library"|"pitches"|"popular"|"recent",accent:"gold"|"mint"|"violet"|"blue"}; ONLY a changed studio presentation. Never propose a game as the studio update or change policy.';
 if(kind==='grid')return 'nextPlan: {rooms:1..3,goals:unique nonempty subset of ["exit","collect","crates","switch"],features:unique subset of ["doors","traps","portals"]}. No mirrors, prisms, beam simulation, jumping, physics or new primitives. Goals apply to every room; each named feature must occur somewhere.';
 return 'nextPlan: {palette:"#RRGGBB",speed:1..6,target:5..60,pressure:1..8,duration:20..90}; preserve '+kind+' controls and mechanic; dodge target <= duration. Choose at least one changed parameter.';
}
export function repairPlan(spec){
 const p=planFromSpec(spec);
 if(p.kind==='platform')return {...p,order:p.order==='popular'?'recent':'popular'};
 if(p.kind==='grid')return p;
 return {...p,pressure:p.pressure===8?7:p.pressure+1};
}
export function scopedNext(kind,current,raw){
 try{
  const plan=canonicalPlan(kind,raw?.nextPlan);
  if(kind!=='grid'&&planMatches(current,plan))throw Error('no change');
  return {plan,title:planTitle(plan),prompt:planPrompt(plan),repaired:false};
 }catch{
  const plan=repairPlan(current);
  return {plan,title:planTitle(plan),prompt:planPrompt(plan),repaired:true};
 }
}
export function scopedPitch(raw){
 if(typeof raw?.title!=='string'||!raw.title.trim()||raw.title.trim().length>54)return null;
 try{
  const plan=canonicalPlan('grid',raw.plan);
  return {title:raw.title.trim(),hook:'A '+plan.rooms+'-room tile puzzle: '+plan.goals.map(g=>labels[g]).join(', ')+'.',prompt:planPrompt(plan),plan};
 }catch{return null}
}
