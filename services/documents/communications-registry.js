/**
 * @komerce-arch
 * @role          communications-registry-read-model
 * @domain        documents
 * @layer         service
 * @criticality   high
 * @inputs        server_authorized_market_ids, canonical_market_code, pagination, stable_client_id
 * @outputs       whitelisted client communication metadata, existing immutable PDF bytes
 * @depends       db.js
 * @db-read       invoices, refunds, transaction_documents, orders, markets, users, notification_log, client_notifications
 * @db-write      none
 * @db-txn        none
 * @doctrine      private_documents, read_only_projection, sent_is_not_delivery, market_scope_server_resolved
 * @impact-areas  documents, notifications, market-authorization
 * @version       2026-12
 */
'use strict';
const {createHash}=require('node:crypto');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CODE=/^[A-Z]{2}$/;
const eventGroups=Object.freeze({
 'Commandes':['order_created','order.confirmed','order.created'],
 'Paiements':['payment_confirmed','payment.confirmed','payment.failed'],
 'Livraison & retrait':['order_shipped','order_delivered','order_collected','parcel_created','order.available','order.shipped','order.collected','order.in_transit','parcel_status','parcel_shipped','parcel_delivered','parcel_collected'],
 'Annulations & remboursements':['order_cancelled','order.cancelled','refund_confirmed','refund.completed','backorder_cancelled'],
 'SAV & demandes':['client_request','client.request.updated','anomaly_alert'],
 'Fidélité':['loyalty_earned','loyalty_redeemed'],
 'Authentification':['otp_sent','magic_link_sent'],
});
const events=new Map(Object.entries(eventGroups).flatMap(([cat,values])=>values.map(v=>[v,cat])));
const docs=Object.freeze({invoice:'Facture',refund_receipt:'Avoir / reçu de remboursement',wallet_receipt:'Reçu wallet',pickup_proof:'Preuve de retrait'});
const channels=Object.freeze({whatsapp:'WhatsApp',sms:'SMS',email:'Email','in-app':'In-app',in_app:'In-app'});
const outStates=new Set(['sent','failed','skipped','logged','pending','link_generated']);
const inStates=new Set(['open','acknowledged','resolved']);
const docStates=new Set(['generated','pending','error']);
function failure(status,code){return Object.assign(new Error(code),{status,code});}
function scopeParams(marketIds,marketCode){
 if(marketIds!==null&&(!Array.isArray(marketIds)||!marketIds.length||marketIds.some(id=>!UUID.test(String(id)))))throw failure(403,'COMMUNICATIONS_SCOPE_REQUIRED');
 if(marketCode!=null&&!CODE.test(marketCode))throw failure(400,'COMMUNICATIONS_MARKET_INVALID');
 return [marketIds,marketCode??null];
}
async function resolveMarket(executor,marketIds,marketCode){
 const p=scopeParams(marketIds,marketCode);
 if(marketCode==null)return;
 const {rows}=await executor.query('SELECT id FROM markets WHERE code=$2 AND ($1::uuid[] IS NULL OR id=ANY($1::uuid[]))',p);
 if(!rows.length)throw failure(marketIds===null?404:403,'COMMUNICATIONS_MARKET_DENIED');
}
// Explicit columns only; no payload, recipient, contact, OTP, URL, or raw metadata.
// A historical outbound log may identify an order by UUID or reference. Ambiguous
// or absent links are retained centrally as unassigned, never guessed by phone.
// The client field is the linked order owner, not evidence of who received a message.
const REGISTRY_SQL=String.raw`WITH records AS (
 SELECT 'invoice:'||i.id::text AS id, 'doc'::text AS kind, 'invoice'::text AS source_type,
        i.invoice_number AS reference, i.owner_user_id AS client_id,
        CASE WHEN i.owner_user_id=o.user_id THEN o.market_id END AS market_id,
        CASE WHEN i.owner_user_id=o.user_id THEN m.code END AS market_code,
        CASE WHEN i.owner_user_id=o.user_id THEN o.reference END AS order_reference,i.created_at AS emitted_at,
        NULL::text AS event,NULL::text AS channel,
        CASE WHEN i.pdf_content IS NOT NULL AND i.pdf_sha256 ~ '^[0-9a-fA-F]{64}$' THEN 'generated' ELSE 'pending' END AS state,
        CASE WHEN i.payment_total_amount IS NOT NULL AND i.payment_currency IS NOT NULL THEN i.payment_total_amount
             WHEN o.display_total_amount IS NOT NULL AND o.display_currency IS NOT NULL THEN o.display_total_amount
             ELSE i.total_kmf END::text AS amount,
        CASE WHEN i.payment_total_amount IS NOT NULL AND i.payment_currency IS NOT NULL THEN i.payment_currency
             WHEN o.display_total_amount IS NOT NULL AND o.display_currency IS NOT NULL THEN o.display_currency
             WHEN i.total_kmf IS NOT NULL THEN 'KMF' END AS currency,
        (i.owner_user_id IS NOT NULL AND i.pdf_content IS NOT NULL AND i.pdf_sha256 ~ '^[0-9a-fA-F]{64}$') AS pdf_ready
 FROM invoices i JOIN orders o ON o.id=i.order_id LEFT JOIN markets m ON m.id=o.market_id
 UNION ALL
 SELECT 'transaction:'||td.id::text,'doc',td.document_type,td.reference,td.owner_user_id,
        CASE WHEN td.owner_user_id=o.user_id THEN o.market_id END,CASE WHEN td.owner_user_id=o.user_id THEN m.code END,
        CASE WHEN td.owner_user_id=o.user_id THEN o.reference END,td.issued_at,NULL::text,NULL::text,
        CASE WHEN td.status='error' THEN 'error' WHEN td.status='available' AND td.pdf_content IS NOT NULL AND td.pdf_sha256 ~ '^[0-9a-fA-F]{64}$' THEN 'generated' ELSE 'pending' END,
        CASE WHEN rf.id IS NULL THEN NULL WHEN rf.amount_kmf=o.total_kmf AND o.display_total_amount IS NOT NULL AND o.display_currency IS NOT NULL THEN o.display_total_amount ELSE rf.amount_kmf END::text,
        CASE WHEN rf.id IS NULL THEN NULL WHEN rf.amount_kmf=o.total_kmf AND o.display_total_amount IS NOT NULL AND o.display_currency IS NOT NULL THEN o.display_currency WHEN rf.amount_kmf IS NOT NULL THEN 'KMF' END,
        (td.owner_user_id IS NOT NULL AND td.status='available' AND td.pdf_content IS NOT NULL AND td.pdf_sha256 ~ '^[0-9a-fA-F]{64}$')
 FROM transaction_documents td LEFT JOIN orders o ON o.id=td.order_id
 LEFT JOIN markets m ON m.id=o.market_id LEFT JOIN refunds rf ON rf.id=td.refund_id AND td.document_type='refund_receipt'
 WHERE td.document_type IN ('refund_receipt','wallet_receipt') OR (td.document_type='pickup_proof' AND td.subject_type='pickup_handoff')
 UNION ALL
 SELECT 'inapp:'||n.id::text,'notif','inapp',NULL::text,n.user_id,
        o.market_id,m.code,o.reference,n.created_at,n.event_key,'in_app',n.status,NULL::text,NULL::text,false
 FROM client_notifications n LEFT JOIN orders o ON n.entity_type='order' AND n.entity_id=o.id AND n.user_id=o.user_id
 LEFT JOIN markets m ON m.id=o.market_id
 UNION ALL
 SELECT 'outbound:'||n.id::text,'notif','outbound',NULL::text,o.user_id,
        o.market_id,m.code,o.reference,n.created_at,n.event,n.channel,n.status,NULL::text,NULL::text,false
 FROM notification_log n
 LEFT JOIN LATERAL (
    SELECT linked.* FROM (
      SELECT x.id,x.user_id,x.market_id,x.reference,COUNT(*) OVER() AS matches
      FROM orders x WHERE x.id::text=n.order_ref OR x.reference=n.order_ref
    ) linked WHERE linked.matches=1
 ) o ON true LEFT JOIN markets m ON m.id=o.market_id
), scoped AS (
 SELECT * FROM records WHERE ($1::uuid[] IS NULL OR market_id=ANY($1::uuid[]))
 AND ($1::uuid[] IS NULL OR COALESCE(event,'') NOT IN ('otp_sent','magic_link_sent'))
 AND ($2::text IS NULL OR market_code=$2)
 AND ($3::uuid IS NULL OR client_id=$3)
 AND ($4::text IS NULL OR order_reference=$4)
 AND ($5::timestamptz IS NULL OR emitted_at >= $5)
 AND ($6::timestamptz IS NULL OR emitted_at < $6)
), page AS (
 SELECT scoped.*, NULLIF(BTRIM(u.full_name),'') AS client_name
 FROM scoped LEFT JOIN users u ON u.id=scoped.client_id AND scoped.market_id IS NOT NULL AND scoped.order_reference IS NOT NULL
 ORDER BY scoped.emitted_at DESC NULLS LAST,scoped.id LIMIT $7 OFFSET $8
)
SELECT (SELECT COUNT(*)::int FROM scoped) AS total,
 COALESCE((SELECT jsonb_agg(page ORDER BY emitted_at DESC NULLS LAST,id) FROM page),'[]'::jsonb) AS records
`;
function normalize(row,{canDownload}){
 const doc=row.kind==='doc',inapp=row.source_type==='inapp';
 const category=doc?docs[row.source_type]:events.get(row.event)||'Autre événement';
 const state=doc?(docStates.has(row.state)?row.state:'unknown'):inapp?(inStates.has(row.state)?row.state:'unknown'):(outStates.has(row.state)?row.state:'unknown');
 const amount=doc&&row.currency&&/^[A-Z]{3}$/.test(row.currency)&&/^-?[0-9]+(?:\.[0-9]+)?$/.test(String(row.amount))?String(row.amount)+' '+row.currency:null;
 return {id:row.id,kind:row.kind,source:row.source_type,reference:row.reference??null,client_id:row.client_id??null,client_name:row.market_code&&row.order_reference&&row.client_id&&typeof row.client_name==='string'&&row.client_name.trim()?row.client_name.trim():null,market_code:row.market_code??null,
   order_reference:row.order_reference??null,emitted_at:row.emitted_at??null,category:category??'Autre document',
   event:doc?null:events.has(row.event)?row.event:'Autre événement',channel:doc?null:inapp?'In-app':channels[String(row.channel||'').toLowerCase()]??'Non disponible',
   state,amount,pdf_ready:canDownload&&doc&&row.pdf_ready===true};
}
async function list(executor,{marketIds,marketCode=null,clientId=null,orderReference=null,from=null,to=null,limit=100,offset=0,canDownload=false}){
 const scope=scopeParams(marketIds,marketCode);
 if(clientId!==null&&!UUID.test(clientId))throw failure(400,'COMMUNICATIONS_CLIENT_INVALID');
 if(orderReference!==null&&!/^[A-Za-z0-9_-]{1,80}$/.test(orderReference))throw failure(400,'COMMUNICATIONS_ORDER_INVALID');
 if([from,to].some(v=>v!==null&&(!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v)))throw failure(400,'COMMUNICATIONS_DATE_INVALID');
 if(from&&to&&from>=to)throw failure(400,'COMMUNICATIONS_DATE_INVALID');
 if(!Number.isSafeInteger(limit)||limit<1||limit>200||!Number.isSafeInteger(offset)||offset<0||offset>1000000)throw failure(400,'COMMUNICATIONS_PAGE_INVALID');
 await resolveMarket(executor,marketIds,marketCode);
 const {rows}=await executor.query(REGISTRY_SQL,[...scope,clientId,orderReference,from,to,limit,offset]);
 const result=rows[0];
 return {records:result.records.map(row=>normalize(row,{canDownload})),total:result.total,limit,offset,market_code:marketCode,coverage:{outbound_identity:'order_link_only',unassigned:'central_only',pdf:'existing_verified_only'}};
}
const PDF_SQL=Object.freeze({
 invoice:`SELECT i.pdf_content,i.pdf_sha256 FROM invoices i JOIN orders o ON o.id=i.order_id
 LEFT JOIN markets m ON m.id=o.market_id WHERE i.id=$3::uuid
 AND ($1::uuid[] IS NULL OR o.market_id=ANY($1::uuid[])) AND ($2::text IS NULL OR m.code=$2)
 AND i.owner_user_id IS NOT NULL AND i.pdf_content IS NOT NULL AND ($2::text IS NULL AND $1::uuid[] IS NULL OR i.owner_user_id=o.user_id)`,
 transaction:`SELECT td.pdf_content,td.pdf_sha256 FROM transaction_documents td LEFT JOIN orders o ON o.id=td.order_id
 LEFT JOIN markets m ON m.id=o.market_id WHERE td.id=$3::uuid
 AND ($1::uuid[] IS NULL OR o.market_id=ANY($1::uuid[])) AND ($2::text IS NULL OR m.code=$2)
 AND td.owner_user_id IS NOT NULL AND ($2::text IS NULL AND $1::uuid[] IS NULL OR td.owner_user_id=o.user_id) AND td.status='available' AND td.pdf_content IS NOT NULL
 AND (td.document_type IN ('refund_receipt','wallet_receipt') OR (td.document_type='pickup_proof' AND td.subject_type='pickup_handoff'))`
});
async function readPdf(executor,{marketIds,marketCode,id}){
 const scope=scopeParams(marketIds,marketCode);
 const [type,key,...extra]=String(id||'').split(':');
 if(extra.length||!Object.hasOwn(PDF_SQL,type)||!UUID.test(key||''))return null;
 await resolveMarket(executor,marketIds,marketCode);
 const {rows}=await executor.query(PDF_SQL[type],[...scope,key]);
 const doc=rows[0];
 if(!doc||!Buffer.isBuffer(doc.pdf_content)||!doc.pdf_sha256||createHash('sha256').update(doc.pdf_content).digest('hex')!==doc.pdf_sha256.toLowerCase())return null;
 return doc.pdf_content;
}
module.exports={list,readPdf,normalize};
