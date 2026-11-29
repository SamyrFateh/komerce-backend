/**
 * @komerce-arch
 * @role          purchasing-stage-notes
 * @domain        purchasing
 * @layer         service
 * @criticality   medium
 * @inputs        grouped_purchase_order_id, stage_key, authenticated_hub_actor
 * @outputs       immutable_internal_po_notes
 * @depends       db.js
 * @used-by       routes/purchasing.js
 * @db-read       purchase_orders, purchase_order_stage_notes
 * @db-write      purchase_order_stage_notes
 * @db-txn        single_statement
 * @doctrine      notes_are_not_business_transitions
 * @impact-areas  purchasing, hub
 * @version       2026-11
 */
'use strict';
const db = require('../db');
const STAGES = ['commitment','submission','send','confirmation','reception','summary'];
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
function fail(status,code,message){throw Object.assign(new Error(message),{status,code});}
function guard(poId,actor,stage){
  if(!actor?.id || !['admin','agent_hub'].includes(actor.role))fail(403,'PO_NOTE_FORBIDDEN','Accès refusé');
  if(!UUID.test(String(poId||'')))fail(400,'PO_NOTE_INVALID_PO','PO invalide');
  if(!STAGES.includes(stage))fail(400,'PO_NOTE_INVALID_STAGE','Étape invalide');
}
async function list(poId,stage,actor,q=db){
  guard(poId,actor,stage);
  const {rows:[row]}=await q.query(`SELECT po.id, COALESCE((SELECT jsonb_agg(to_jsonb(n) ORDER BY n.created_at DESC,n.id DESC)
    FROM (SELECT id,author_name,body,created_at FROM purchase_order_stage_notes
          WHERE purchase_order_id=po.id AND stage_key=$2 ORDER BY created_at DESC,id DESC LIMIT 50) n),'[]'::jsonb) AS notes
    FROM purchase_orders po WHERE po.id=$1 AND po.order_id IS NULL`,[poId,stage]);
  if(!row)fail(404,'PO_NOTE_NOT_FOUND','PO introuvable');
  return row.notes;
}
async function add(poId,stage,actor,body,q=db){
  guard(poId,actor,stage);
  const note=typeof body==='string'?body.trim():'';
  if(note.length<3||note.length>1500)fail(400,'PO_NOTE_INVALID_BODY','3 à 1 500 caractères requis');
  const {rows:[row]}=await q.query(`INSERT INTO purchase_order_stage_notes(purchase_order_id,stage_key,author_id,author_name,body)
    SELECT id,$2,$3,$4,$5 FROM purchase_orders WHERE id=$1 AND order_id IS NULL
    RETURNING id,author_name,body,created_at`,[poId,stage,actor.id,actor.full_name||'Équipe Hub',note]);
  if(!row)fail(404,'PO_NOTE_NOT_FOUND','PO introuvable');
  return row;
}
module.exports={list,add};
