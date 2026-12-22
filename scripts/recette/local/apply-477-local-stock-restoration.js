'use strict';
// Apply this single additive migration only to the owner's isolated test DB.
// No staging connection, no migration replay and no historical backfill.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {Client}=require('pg');
async function main(){
 const url=new URL(process.env.DATABASE_URL||'');
 if(!['postgres:','postgresql:'].includes(url.protocol)||url.hostname!=='127.0.0.1'||url.port!=='5433'||url.pathname!=='/komerce_m06_test'||url.search)throw Error('LOCAL_DB_REQUIRED');
 const c=new Client({connectionString:url.toString(),connectionTimeoutMillis:5000});
 await c.connect();
 try{
  const {rows:[t]}=await c.query("SELECT current_database() name,host(inet_server_addr()) host,inet_server_port() port");
  if(t.name!=='komerce_m06_test'||t.host!=='127.0.0.1'||Number(t.port)!==5433)throw Error('LOCAL_DB_REQUIRED');
  const filename='477_local_stock_allocation_restoration.sql';
  const sql=fs.readFileSync(path.resolve(__dirname,'../../../migrations',filename),'utf8');
  await c.query('BEGIN');
  try{
   await c.query(sql);
   const checksum=crypto.createHash('sha256').update(sql).digest('hex').slice(0,16);
   await c.query('INSERT INTO public.schema_migrations(filename,checksum) VALUES($1,$2) ON CONFLICT(filename) DO NOTHING',[filename,checksum]);
   const {rows:[applied]}=await c.query('SELECT checksum FROM public.schema_migrations WHERE filename=$1',[filename]);
   if(applied.checksum!==checksum)throw Error('LOCAL_MIGRATION_CHECKSUM_MISMATCH');
   await c.query('COMMIT');
  }catch(e){await c.query('ROLLBACK');throw e;}
  console.log('[VERT] migration 477 appliquée uniquement sur komerce_m06_test');
 }finally{await c.end();}
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
