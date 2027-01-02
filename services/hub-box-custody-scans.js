/**
 * @komerce-arch
 * @role          hub-box-custody-scan-service
 * @domain        logistics
 * @layer         service
 * @criticality   critical
 * @inputs        scoped_market, shipment_reference, QR_scan, authenticated_actor
 * @outputs       immutable_per_box_custody_evidence
 * @depends       db, services/hub-opaque-labels
 * @used-by       routes/admin-shipping-customs-workspace.js, services/international-shipment-journey.js
 * @db-read       international_shipments, international_shipment_hub_units, hub_scan_labels, hub_physical_units, hub_physical_unit_placements, hub_purchase_allocations, orders, customs_shipment_holds
 * @db-write      hub_box_custody_scans
 * @db-txn        caller_owned_or_withTransaction
 * @doctrine      scan_is_not_a_transition, dual_party_handover, explicit_per_box_departure
 */
'use strict';
const db = require('../db');
const labels = require('./hub-opaque-labels');
const sharedTaskLeases = require('./hub-task-leases');

const STEPS=Object.freeze({
  HUB_HANDOVER:{role:['admin','agent_hub'],stage:'hub_ready'},
  CARRIER_ACCEPTED:{role:['admin','agent_transitaire'],stage:'handed_over',prior:'HUB_HANDOVER'},
  CARRIER_LOADED:{role:['admin','agent_transitaire'],stage:'forwarder_received',prior:'CARRIER_ACCEPTED'},
  CARRIER_DEPARTED:{role:['admin','agent_transitaire'],stage:'forwarder_received',prior:'CARRIER_LOADED'},
});
class CustodyError extends Error {
  constructor(status,code,message){super(message);this.status=status;this.code=code;}
}
const deny=(status,code,message)=>{throw new CustodyError(status,code,message);};
function validateActor(actor,step){
  if(!actor||!actor.id||!STEPS[step]?.role.includes(actor.role))
    deny(403,'CUSTODY_ACTOR_FORBIDDEN','Acteur non habilité pour cette opération');
}
// Le nouveau format ou une étiquette existante exige le scan custody.
// Le manifeste historique sans QR reste compatible.
async function needsScanCoverage(q, shipmentId) {
  const sql = [
    "SELECT EXISTS (SELECT 1 FROM international_shipment_hub_units h",
    "WHERE h.shipment_id=$1 AND (",
    "EXISTS (SELECT 1 FROM hub_scan_labels l",
    "WHERE l.physical_unit_id=h.physical_unit_id AND l.target_type='COMBOX')",
    "OR EXISTS (SELECT 1 FROM hub_physical_unit_placements p",
    "JOIN hub_purchase_allocations a ON a.id=p.allocation_id",
    "JOIN orders o ON o.id=a.order_id",
    "WHERE p.physical_unit_id=h.physical_unit_id AND p.removed_at IS NULL",
    "AND (o.reference ~ '^[A-Z]{2}-[A-Z]{2}[0-9]{2}-[A-Z][A-Z0-9]{2}[0-9]{2}$'",
    "OR EXISTS (SELECT 1 FROM hub_scan_labels l",
    "WHERE l.allocation_id=a.id AND l.target_type='ARTICLE'))) )) AS qr_required",
  ].join(' ');
  const {rows:[result]} = await q.query(sql, [shipmentId]);
  return result?.qr_required === true;
}
async function requireScanCoverage(q,shipmentId,eventType){
  const {rows:[r]}=await q.query(
    `SELECT COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE c.id IS NULL)::int AS missing
       FROM international_shipment_hub_units h
       LEFT JOIN hub_box_custody_scans c
         ON c.shipment_id=h.shipment_id AND c.box_unit_id=h.physical_unit_id AND c.event_type=$2
      WHERE h.shipment_id=$1`,
    [shipmentId,eventType]);
  if(!r||!Number(r.total)||Number(r.missing))
    deny(409,'CUSTODY_MANIFEST_INCOMPLETE',
      'Toutes les COMBOX du manifeste doivent être scannées et confirmées : '+(r?.missing??'inconnu')+' manquante(s)');
  return {total:Number(r.total),missing:0};
}
async function hasDepartures(q,shipmentId) {
  const {rows:[result]}=await q.query(
    "SELECT EXISTS (SELECT 1 FROM hub_box_custody_scans WHERE shipment_id=$1 AND event_type='CARRIER_DEPARTED') AS departed",
    [shipmentId]);
  return result?.departed===true;
}
async function departureEvidence(q,shipment,input){
  if(shipment.customs_shipment_id){
    const {rows}=await q.query(
      "SELECT 1 FROM customs_shipment_holds WHERE shipment_id=$1 AND status='held' LIMIT 1",
      [shipment.customs_shipment_id]);
    if(rows.length)deny(409,'JOURNEY_CUSTOMS_HELD','Dossier retenu en douane : mainlevée requise avant départ');
  }
  if(shipment.transport_mode==='sea'&&!shipment.container_reference)
    deny(409,'JOURNEY_CONTAINER_REQUIRED','Référence conteneur obligatoire avant départ maritime');
  if(shipment.transport_mode==='sea'&&input.container_sealed!==true)
    deny(409,'JOURNEY_CONTAINER_SEAL_REQUIRED','Attestation explicite de fermeture du conteneur et départ requise');
  if(!shipment.tracking_reference&&!shipment.bill_of_lading_ref)
    deny(409,'JOURNEY_TRACKING_REQUIRED','Suivi ou connaissement requis avant départ');
  return {
    transport_mode:shipment.transport_mode,tracking_reference:shipment.tracking_reference,
    bill_of_lading_ref:shipment.bill_of_lading_ref,container_reference:shipment.container_reference,
    container_sealed:shipment.transport_mode==='sea'?true:null,
  };
}
async function confirmBoxScan(market,actor,reference,input={},database=db){
  if(!market?.id)deny(400,'CUSTODY_MARKET_REQUIRED','Marché serveur requis');
  const step=String(input.event_type||'').trim().toUpperCase();
  validateActor(actor,step);
  const proof=String(input.proof_ref||'').trim();
  if(proof.length<3||proof.length>240)deny(400,'CUSTODY_PROOF_REQUIRED','Preuve de scan requise');
  if(input.confirmed!==true)deny(400,'CUSTODY_CONFIRMATION_REQUIRED','Confirmer explicitement le geste après scan');
  const shipmentRef=String(reference||'').trim();
  if(!/^[a-z0-9_.:-]{3,96}$/i.test(shipmentRef))
    deny(400,'CUSTODY_SHIPMENT_INVALID','Référence expédition invalide');
  return database.withTransaction(async q=>{
    const {rows:[shipment]}=await q.query(
      'SELECT id,stage,transport_mode,tracking_reference,bill_of_lading_ref,container_reference,customs_shipment_id FROM international_shipments WHERE reference=$1 AND market_id=$2 FOR UPDATE',
      [shipmentRef,market.id]);
    if(!shipment)deny(404,'CUSTODY_SHIPMENT_NOT_FOUND','Expédition introuvable');
    await sharedTaskLeases.assertLease(q,{marketId:market.id,kind:'shipping',key:shipmentRef,actorId:actor.id,token:actor.taskSession});
    if(shipment.stage!==STEPS[step].stage)
      deny(409,'CUSTODY_SHIPMENT_STAGE','Étape non autorisée dans cet état du transport');
    let label;
    try {
      label=await labels.resolveLabel(q,{code:input.qr_code,marketId:market.id});
    }catch(e){
      if(e instanceof labels.LabelError)
        deny(e.status===400?400:404,'CUSTODY_LABEL_INVALID','QR COMBOX introuvable ou illisible');
      throw e;
    }
    if(label.target_type!=='COMBOX')
      deny(409,'CUSTODY_NOT_A_COMBOX','Scanner une étiquette COMBOX, pas ARTICLE');
    const {rows:[box]}=await q.query(
      `SELECT u.id,u.state,u.outcome_type FROM international_shipment_hub_units h
         JOIN hub_physical_units u ON u.id=h.physical_unit_id
        WHERE h.shipment_id=$1 AND u.id=$2 FOR UPDATE OF u`,
      [shipment.id,label.physical_unit_id]);
    if(!box)deny(409,'CUSTODY_BOX_NOT_IN_MANIFEST','COMBOX absente du manifeste');
    if(box.state!=='DISPATCHED'||box.outcome_type)
      deny(409,'CUSTODY_BOX_NOT_DISPATCHED','COMBOX non expédiée du Hub ou en anomalie');
    if(STEPS[step].prior){
      const {rows:prior}=await q.query(
        'SELECT actor_id FROM hub_box_custody_scans WHERE shipment_id=$1 AND box_unit_id=$2 AND event_type=$3',
        [shipment.id,box.id,STEPS[step].prior]);
      if(!prior.length)deny(409,'CUSTODY_PRIOR_SCAN_REQUIRED','Confirmation précédente de la COMBOX manquante');
      if(step==='CARRIER_ACCEPTED'&&String(prior[0].actor_id)===String(actor.id)&&!(await require('./market-team-mode-service').isSolo(q,market.id)))
        deny(409,'CUSTODY_DUAL_ACTOR_REQUIRED','Remise Hub et acceptation transitaire doivent être confirmées par deux acteurs distincts');
    }
    const transport=step==='CARRIER_DEPARTED'?await departureEvidence(q,shipment,input):null;
    const {rows:[saved]}=await q.query(
      `INSERT INTO hub_box_custody_scans
         (shipment_id,box_unit_id,label_id,event_type,actor_id,proof_ref,transport_evidence)
       VALUES($1,$2,$3,$4,$5,$6,$7::jsonb)
       ON CONFLICT (shipment_id,box_unit_id,event_type) DO NOTHING
       RETURNING id,occurred_at`,
      [shipment.id,box.id,label.label_id,step,actor.id,proof,transport]);
    if(!saved)deny(409,'CUSTODY_ALREADY_CONFIRMED','Cette COMBOX a déjà été confirmée à cette étape');
    return {shipment_reference:shipmentRef,box_unit_id:box.id,event_type:step,
      occurred_at:saved.occurred_at,confirmed:true};
  });
}
module.exports={STEPS,CustodyError,confirmBoxScan,requireScanCoverage,needsScanCoverage,hasDepartures};
