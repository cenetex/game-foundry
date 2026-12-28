// The passkey account ID is random, high-entropy, and never sent in the roster.
// Domain-separated hashing produces a stable app-specific alias without
// collecting names, adding account state, or requiring a database migration.
const colors=['Amber','Ashen','Blue','Copper','Cinder','Crimson','Golden','Indigo','Ivory','Jade','Lilac','Mint','Obsidian','Rose','Silver','Verdant'];
const creatures=['Badger','Crane','Finch','Fox','Hare','Heron','Kite','Lynx','Moth','Otter','Owl','Pika','Raven','Stoat','Swift','Wren'];
export async function patronAlias(id){
 const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('game-foundry/patron-alias/v1\0'+id)));
 const tag=Array.from(digest.subarray(2,6),b=>b.toString(16).padStart(2,'0')).join('').toUpperCase();
 return colors[digest[0]%colors.length]+' '+creatures[digest[1]%creatures.length]+' · '+tag;
}
export async function patronCommunity(db,viewer,fixture=false){
 // No sessions, credentials, individual activity, connection settings, or
 // account creation dates are projected. Backups remain one human account.
 const roster=(await db.prepare('SELECT id FROM passkey_users').bind().all()).results.map(r=>r.id);
 const ids=new Set(roster);
 if(fixture){
  ids.add(viewer);
  for(const r of (await db.prepare('SELECT DISTINCT patron FROM votes').bind().all()).results)ids.add(r.patron);
 }
 const aliases=await Promise.all([...ids].map(patronAlias));
 return {self:await patronAlias(viewer),patrons:aliases.sort((a,b)=>a.localeCompare(b))};
}
