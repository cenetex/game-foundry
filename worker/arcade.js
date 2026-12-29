// What anyone may see without signing in. Every field is listed by hand, so a new
// column or a new part of the patron state never becomes public by accident.
// Reading it writes nothing and never starts a build.
const rows=async(db,sql)=>(await db.prepare(sql).bind().all()).results;
const receipt=r=>{const c=JSON.parse(r);return {validator:c.validator,checks:(c.checks||[]).map(x=>({moves:x.moves}))}};
export async function publicArcade(db,personas){
 const games=await rows(db,'SELECT id,title,hook,kind FROM games ORDER BY id');
 const releases=await rows(db,'SELECT r.game_id,r.version,r.spec,r.note,r.created,r.source,c.receipt FROM releases r LEFT JOIN release_checks c ON c.game_id=r.game_id AND c.version=r.version ORDER BY r.game_id,r.version DESC');
 // One idea per game: the active one, or else the latest.
 const ideas=await rows(db,`SELECT p.id,p.game_id,p.target,p.author,p.title,p.prompt,p.goal,p.status,p.source,coalesce((SELECT sum(amount) FROM votes WHERE proposal_id=p.id),0) AS funded
 FROM proposals p ORDER BY p.status IN ('open','queued','running') DESC,p.created DESC,p.target DESC`);
 return {models:personas.map(({id,name,mark,color})=>({id,name,mark,color})),games:games.map(g=>({...g,
  releases:releases.filter(r=>r.game_id===g.id).map(({version,spec,note,created,source,receipt:r})=>({version,spec:JSON.parse(spec),note,created,source,check:r?receipt(r):null})),
  proposals:ideas.filter(p=>p.game_id===g.id).slice(0,1).map(({id,target,author,title,prompt,goal,status,source,funded})=>({id,target,author,title,prompt,goal,status,source,funded}))}))};
}
