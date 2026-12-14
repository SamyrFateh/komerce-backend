/**
 * Hub task reservation. A lease is coordination, never authorization or physical proof.
 * Existing business transactions remain the source of truth.
 */
'use strict';
const UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const KINDS=new Set(['purchase','receipt','labels','packing','shipping']);
const TTL=120;
function fail(status,code,message){throw Object.assign(new Error(message),{status,code});}
function validate(kind,key,token){
  if(!KINDS.has(kind)||typeof key!=='string'||(kind==='shipping'?!/^[A-Za-z0-9_.:-]{1,160}$/.test(key):!UUID.test(key))||!UUID.test(token||''))
    fail(400,'HUB_TASK_INVALID','Tâche ou session de travail invalide.');
}
async function resolve(q,marketId,kind,key){
  const sql=kind==='packing'?"SELECT id FROM hub_physical_units WHERE id=$1 AND market_id=$2 AND unit_type='MARKET_PARCEL'":
    kind==='shipping'?'SELECT id FROM international_shipments WHERE reference=$1 AND market_id=$2':
    'SELECT id FROM purchase_orders WHERE id=$1 AND market_id=$2';
  const {rows}=await q.query(sql,[key,marketId]);
  if(rows.length!==1)fail(404,'HUB_TASK_NOT_FOUND','Dossier hors périmètre ou indisponible.');
}
async function serialize(q,marketId,kind,key){
  await q.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',[JSON.stringify([marketId,kind,key])]);
}
async function list(q,marketIds,actorId,token){
  const {rows}=await q.query(`SELECT m.code AS market,l.task_kind AS kind,l.resource_key AS resource,
    COALESCE(NULLIF(u.full_name,''),'Agent Hub') AS owner,l.expires_at,
    (l.actor_id=$2 AND l.session_token=$3::uuid) AS mine
    FROM hub_task_leases l JOIN markets m ON m.id=l.market_id JOIN users u ON u.id=l.actor_id
    WHERE l.market_id=ANY($1::uuid[]) AND l.expires_at>clock_timestamp()
    ORDER BY m.code,l.task_kind,l.resource_key`,[marketIds,actorId,UUID.test(token||'')?token:null]);
  return rows.map(row=>({...row,mine:row.mine===true}));
}
async function change(q,{marketId,kind,key,actorId,token,operation,canTakeover=false}){
  validate(kind,key,token);
  if(!['claim','renew','release','takeover'].includes(operation))fail(400,'HUB_TASK_INVALID','Commande de réservation invalide.');
  if(operation==='takeover'&&!canTakeover)fail(403,'HUB_TASK_TAKEOVER_FORBIDDEN','Réattribution réservée à la direction autorisée.');
  await resolve(q,marketId,kind,key);
  await serialize(q,marketId,kind,key);
  const scope=[marketId,kind,key];
  const {rows:[previous]}=await q.query('SELECT actor_id,session_token,expires_at>clock_timestamp() AS active FROM hub_task_leases WHERE market_id=$1 AND task_kind=$2 AND resource_key=$3 FOR UPDATE',scope);
  const own=previous&&String(previous.actor_id)===String(actorId)&&previous.session_token===token;
  if(operation==='release'){
    if(!own)return {released:false};
    await q.query('DELETE FROM hub_task_leases WHERE market_id=$1 AND task_kind=$2 AND resource_key=$3',scope);
    await audit(q,scope,actorId,previous.actor_id,'release');return {released:true};
  }
  if(operation==='renew'&&(!own||!previous.active))fail(409,'HUB_TASK_LEASE_LOST','Réservation expirée ou reprise. Relisez le dossier.');
  if(previous?.active&&!own&&operation!=='takeover')fail(409,'HUB_TASK_BUSY','Cette tâche est déjà prise en charge.');
  const {rows:[row]}=await q.query(`INSERT INTO hub_task_leases (market_id,task_kind,resource_key,actor_id,session_token,expires_at)
    VALUES ($1,$2,$3,$4,$5,clock_timestamp()+make_interval(secs=>$6))
    ON CONFLICT(market_id,task_kind,resource_key) DO UPDATE SET actor_id=EXCLUDED.actor_id,
      session_token=EXCLUDED.session_token,expires_at=EXCLUDED.expires_at,
      acquired_at=CASE WHEN hub_task_leases.session_token=EXCLUDED.session_token AND hub_task_leases.expires_at>clock_timestamp()
        THEN hub_task_leases.acquired_at ELSE clock_timestamp() END
    RETURNING expires_at`,[...scope,actorId,token,TTL]);
  if(operation==='takeover'||!own||!previous.active)await audit(q,scope,actorId,previous?.actor_id||null,operation==='takeover'?'takeover':'claim');
  return {mine:true,expires_at:row.expires_at};
}
async function audit(q,scope,actorId,previous,action){
  await q.query('INSERT INTO hub_task_lease_events(market_id,task_kind,resource_key,actor_id,previous_actor_id,action) VALUES($1,$2,$3,$4,$5,$6)',[...scope,actorId,previous,action]);
}
// Use on the same transaction client as the canonical gesture whenever possible.
// Legacy callers without a token remain compatible only when no live lease exists.
async function assertLease(q,{marketId,kind,key,actorId,token}){
  if(!KINDS.has(kind)||!key||!marketId)fail(400,'HUB_TASK_INVALID','Contexte de tâche incomplet.');
  if(token&&!UUID.test(token))fail(400,'HUB_TASK_INVALID','Session de travail invalide.');
  await serialize(q,marketId,kind,key);
  const {rows:[row]}=await q.query(`SELECT actor_id,session_token FROM hub_task_leases
    WHERE market_id=$1 AND task_kind=$2 AND resource_key=$3 AND expires_at>clock_timestamp() FOR UPDATE`,[marketId,kind,key]);
  if(!row&&!token)return;
  if(!row||!token||String(row.actor_id)!==String(actorId)||row.session_token!==token)
    fail(409,'HUB_TASK_LEASE_REQUIRED','Tâche réservée ou réservation expirée. Actualisez le dossier.');
}
module.exports={validate,list,change,assertLease,TTL};
