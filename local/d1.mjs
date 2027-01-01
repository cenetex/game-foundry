import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
export class D1 {
  constructor(filename=':memory:') {
    this.db=new DatabaseSync(filename);
    this.db.exec('PRAGMA foreign_keys=ON; CREATE TABLE IF NOT EXISTS schema_migrations(name TEXT PRIMARY KEY)');
    for(const name of ['0000_foundry.sql','0001_game_programs.sql','0002_passkeys.sql','0003_patron_openrouter.sql','0004_execution_scope.sql','0005_build_funding.sql','0006_grid_replays.sql']) {
      if(this.db.prepare('SELECT name FROM schema_migrations WHERE name=?').get(name))continue;
      this.db.exec('BEGIN IMMEDIATE');
      try {
        this.db.exec(readFileSync(new URL('../drizzle/'+name,import.meta.url),'utf8').replaceAll('--> statement-breakpoint',''));
        this.db.prepare('INSERT INTO schema_migrations VALUES(?)').run(name);
        this.db.exec('COMMIT');
      } catch(e){this.db.exec('ROLLBACK');throw e}
    }
  }
  prepare(sql) {
    const p=this.db.prepare(sql);
    return {bind:(...v)=>{const write=()=>({meta:{changes:p.run(...v).changes}});return {first:async()=>p.get(...v)||null,all:async()=>({results:p.all(...v)}),run:async()=>write(),_run:write}}};
  }
  async batch(statements){this.db.exec('BEGIN IMMEDIATE');try{const out=statements.map(s=>s._run());this.db.exec('COMMIT');return out}catch(e){this.db.exec('ROLLBACK');throw e}}
}
