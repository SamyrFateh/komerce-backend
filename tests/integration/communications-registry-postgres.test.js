'use strict';
/** @test-kind integration @test-runner jest @test-requires postgres
 * @brief SQL fixture isolated from application data: prove exact scope, pagination, private bytes and SELECT only.
 */
const {Client}=require('pg');
const {createHash}=require('node:crypto');
const registry=require('../../services/documents/communications-registry');
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const km=id(1),cg=id(2),client=id(3),other=id(4),o1=id(5),o2=id(6),inv1=id(7),inv2=id(8),refund=id(9),wallet=id(10);
const pdf=Buffer.from('%PDF-1.4\nproof');
const digest=createHash('sha256').update(pdf).digest('hex');
let db;
beforeAll(async()=>{
 db=new Client({connectionString:process.env.DATABASE_URL});
 await db.connect();
 // PostgreSQL session-local tables only; never touch a permanent schema.
 await db.query("CREATE TEMP TABLE users(id uuid PRIMARY KEY, full_name text); CREATE TEMP TABLE markets(id uuid PRIMARY KEY, code text); CREATE TEMP TABLE orders(id uuid PRIMARY KEY, user_id uuid, market_id uuid, reference text, total_kmf numeric, display_total_amount numeric(14,2), display_currency text); CREATE TEMP TABLE invoices(id uuid PRIMARY KEY, order_id uuid, invoice_number text, owner_user_id uuid, created_at timestamptz, pdf_content bytea, pdf_sha256 text, payment_total_amount numeric, payment_currency text, total_kmf numeric); CREATE TEMP TABLE transaction_documents(id uuid PRIMARY KEY, order_id uuid, document_type text, subject_type text, reference text, owner_user_id uuid, issued_at timestamptz, status text, pdf_content bytea, pdf_sha256 text, refund_id uuid); CREATE TEMP TABLE refunds(id uuid PRIMARY KEY, amount_kmf numeric); CREATE TEMP TABLE client_notifications(id uuid PRIMARY KEY,user_id uuid,entity_type text,entity_id uuid,created_at timestamptz,event_key text,status text); CREATE TEMP TABLE notification_log(id uuid PRIMARY KEY,order_ref text,created_at timestamptz,event text,channel text,status text,recipient text,detail jsonb)");
 await db.query("INSERT INTO users VALUES($1,'Client KM'),($2,'Client CG')",[client,other]);
 await db.query("INSERT INTO markets VALUES($1,'KM'),($2,'CG')",[km,cg]);
 await db.query("INSERT INTO orders(id,user_id,market_id,reference) VALUES($1,$2,$3,'K000001'),($4,$5,$6,'K000002')",[o1,client,km,o2,other,cg]);
 await db.query("INSERT INTO invoices VALUES($1,$2,'FAC-KM',$3,'2026-11-29T10:00Z',$4,$5,12.5,'EUR'),($6,$7,'FAC-CG',$8,'2026-11-29T10:00Z',$4,$5,10,'XAF')",[inv1,o1,client,pdf,digest,inv2,o2,other]);
 await db.query("INSERT INTO refunds VALUES($1,7500)",[refund]);
 await db.query("INSERT INTO transaction_documents VALUES($1,$2,'refund_receipt','refund','REM-KM',$3,'2026-11-29T11:00Z','available',$4,'bad-digest'),($5,NULL,'wallet_receipt','wallet_tx','WAL-1',$3,'2026-11-29T11:00Z','pending',NULL,NULL)",[refund,o1,client,pdf,wallet]);
 await db.query("UPDATE transaction_documents SET refund_id=$1 WHERE id=$1",[refund]);
 await db.query("INSERT INTO client_notifications VALUES($1,$2,'order',$3,'2026-11-29T12:00Z','order.available','acknowledged'),($4,$5,'order',$6,'2026-11-29T12:00Z','order.available','open')",[id(11),client,o1,id(12),other,o2]);
 await db.query("INSERT INTO notification_log VALUES($1,'K000001','2026-11-29T13:00Z','order_created','whatsapp','sent','SECRET','{\"otp\":\"123456\"}'),($2,$3,'2026-11-29T13:00Z','payment_confirmed','whatsapp','failed','SECRET','{}'),($4,NULL,'2026-11-29T13:00Z','otp_sent','whatsapp','sent','SECRET','{\"otp\":\"123456\"}'),($5,'K000001','2026-11-29T13:00Z','magic_link_sent','whatsapp','sent','SECRET','{}')",[id(13),id(14),o2,id(15),id(16)]);
 await db.query('BEGIN READ ONLY');
});
afterAll(async()=>{if(db){try{await db.query('ROLLBACK');}finally{await db.end();}}});
const read={query:(sql,args)=>{if(!/^\s*(SELECT|WITH)\b/i.test(sql))throw Error('writer rejected');return db.query(sql,args);}};
test('exact SQL: delegated market, no auth logs, no other market, stable pages and exact client filter',async()=>{
 const access={marketIds:[km],marketCode:'KM',limit:2};
 const first=await registry.list(read,access),second=await registry.list(read,{...access,offset:2});
 expect(first.total).toBe(4);expect(second.total).toBe(4);
 const rows=[...first.records,...second.records];
 expect(new Set(rows.map(r=>r.id)).size).toBe(4);
 expect(rows.every(r=>r.market_code==='KM'&&r.client_id===client&&r.client_name==='Client KM'&&!r.pdf_ready)).toBe(true);
 expect(rows.find(r=>r.id==='outbound:'+id(13))).toMatchObject({state:'sent',channel:'WhatsApp'});
 expect(rows.find(r=>r.id==='inapp:'+id(11))).toMatchObject({state:'acknowledged',channel:'In-app'});
 expect(JSON.stringify(rows)).not.toMatch(/SECRET|123456|FAC-CG|magic_link_sent/);
 expect((await registry.list(read,{...access,clientId:other})).total).toBe(0);
 await expect(registry.list(read,{marketIds:[km],marketCode:'CG'})).rejects.toMatchObject({status:403});
});
test('central sees unassigned source metadata without inventing scope and preserves immutable file boundary',async()=>{
 const all=await registry.list(read,{marketIds:null,canDownload:true});
 expect(all.total).toBe(10);
 expect(all.records.find(r=>r.id==='transaction:'+wallet)).toMatchObject({market_code:null,client_id:client,client_name:null,pdf_ready:false});
 expect(all.records.find(r=>r.id==='outbound:'+id(15))).toMatchObject({category:'Authentification',market_code:null,client_id:null});
 expect(all.records.find(r=>r.id==='transaction:'+refund)).toMatchObject({amount:'7500 KMF'});
 expect(all.records.find(r=>r.id==='invoice:'+inv1)).toMatchObject({amount:'12.5 EUR',pdf_ready:true});
 expect(await registry.readPdf(read,{marketIds:null,marketCode:'KM',id:'invoice:'+inv1})).toEqual(pdf);
 expect(await registry.readPdf(read,{marketIds:null,marketCode:'KM',id:'invoice:'+inv2})).toBeNull();
 expect(await registry.readPdf(read,{marketIds:null,marketCode:'KM',id:'transaction:'+refund})).toBeNull();
});
