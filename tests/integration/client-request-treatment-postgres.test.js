'use strict';
/** @test-kind integration @test-runner jest @test-requires postgres */
const {randomUUID}=require('node:crypto');
const db=require('../../db');
const svc=require('../../services/market-delegation-client-request-service');
const desk=require('../../services/client-request-treatment-service');
const PNG=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGO8o+HGwMDAxMDAwMDAAAAQOAFOsvRgogAAAABJRU5ErkJggg==','base64');
const photo={buffer:PNG,mimetype:'image/png',detectedMimeType:'image/png'};
const confirmed={outcome:'confirmed',item_label:'Alternateur 27060-0L020',cost_amount:'65,5',cost_currency:'USD',weight_kg:'4.2',delay_days:'15',valid_days:'7',safety_critical:'no',note:''};
afterAll(async()=>{await db.pool.end()});
test('agent desk: qualify, forward, record one supplier answer, never shown to the client',async()=>{
 const q=await db.getClient();
 try{
  await q.query('BEGIN');
  const existing=new Set((await q.query('SELECT code FROM markets')).rows.map(r=>r.code)),codes=[];
  for(const a of 'ZYXWVUTSRQ')for(const b of 'ZYXWVUTSRQ')if(!existing.has(a+b)&&codes.length<2)codes.push(a+b);
  async function market(code){
   const {rows:[m]}=await q.query("INSERT INTO markets(code,name,currency,minor_unit,is_active,lifecycle_status) VALUES($1,'On Demand test','KMF',0,TRUE,'ACTIVE') RETURNING id",[code]);
   const {rows:[a]}=await q.query("INSERT INTO market_operating_assignments(market_id,status) VALUES($1,'ACTIVE') RETURNING id",[m.id]);
   for(const cap of ['client.read','client.case.handle'])await q.query('INSERT INTO assignment_capability_ceiling(assignment_id,capability) VALUES($1,$2)',[a.id,cap]);
   return {id:m.id,assignment:a.id,code};
  }
  async function user(role){
   const id=randomUUID(),phone='+269'+String(3000000+Math.floor(Math.random()*5999999));
   await q.query('INSERT INTO users(id,full_name,email,phone,role) VALUES($1,$2,$3,$4,$5::public.user_role)',[id,'On Demand test',id+'@test.local',phone,role]);
   return {id,role,verifiedOtpPhone:phone};
  }
  async function grant(u,m,caps){
   const {rows:[member]}=await q.query("INSERT INTO assignment_memberships(assignment_id,user_id,status) VALUES($1,$2,'ACTIVE') RETURNING id",[m.assignment,u.id]);
   for(const cap of caps)await q.query('INSERT INTO membership_capabilities(membership_id,capability) VALUES($1,$2)',[member.id,cap]);
  }
  const m=await market(codes[0]),other=await market(codes[1]);
  const owner=await user('client'),agent=await user('market_operator'),reader=await user('market_operator'),wrong=await user('market_operator'),admin=await user('admin'),hub=await user('agent_hub');
  await grant(agent,m,['client.read','client.case.handle']);await grant(reader,m,['client.read']);await grant(wrong,other,['client.read','client.case.handle']);
  const supplier=async(name,marketId)=>(await q.query("INSERT INTO suppliers(name,platform,owner_scope,owner_market_id) VALUES($1,'whatsapp',$2,$3) RETURNING id",[name,marketId?'market':'hub',marketId])).rows[0].id;
  const mine=await supplier('Pièces du port',m.id),foreign=await supplier('Autre marché',other.id),central=await supplier('Dubaï pièces',null);
  const opened=await svc.create(q,{actor:owner,market:m.code,motif:'other',body:'Alternateur Hilux',files:[photo]});
  const as=actor=>({actor,market:m.code,ref:opened.request.reference});
  const refuse=async(work,code)=>{await q.query('SAVEPOINT s');await expect(work()).rejects.toMatchObject({code});await q.query('ROLLBACK TO s')};

  // Avant le second message : dans une même transaction, now() leur donne la même heure.
  expect((await svc.list(q,{actor:agent,scope:'market',market:m.code}))[0]).toMatchObject({preview:'Alternateur Hilux',outcome:null});

  // Droits : lecture seule et autre marché ne traitent rien.
  await q.query('SAVEPOINT r');await expect(desk.qualify(q,{...as(reader),value:'sufficient'})).rejects.toMatchObject({status:403});await q.query('ROLLBACK TO r');
  await q.query('SAVEPOINT w');await expect(desk.take(q,{actor:wrong,market:other.code,ref:opened.request.reference})).rejects.toMatchObject({status:404});await q.query('ROLLBACK TO w');
  expect((await desk.suppliers(q,as(agent))).map(s=>s.id)).toEqual([mine]);
  expect((await desk.suppliers(q,as(admin))).map(s=>s.id)).toEqual(expect.arrayContaining([mine,central]));

  await refuse(()=>desk.forward(q,{...as(agent),supplierId:mine,channel:'whatsapp'}),'CLIENT_REQUEST_NOT_QUALIFIED');
  await desk.qualify(q,{...as(agent),value:'more'});
  await svc.post(q,{...as(owner),scope:'client',visibility:'client',body:'Voici la référence'});
  expect((await desk.read(q,as(agent))).request.qualification).toBe('pending');
  await desk.qualify(q,{...as(agent),value:'sufficient'});
  await refuse(()=>desk.forward(q,{...as(agent),supplierId:foreign,channel:'whatsapp'}),'CLIENT_REQUEST_SUPPLIER_INVALID');
  await refuse(()=>desk.reply(q,{...as(agent),body:confirmed,files:[photo]}),'CLIENT_REQUEST_NOT_HANDLED');
  await desk.forward(q,{...as(agent),supplierId:mine,channel:'whatsapp',text:'Alternateur Hilux'});
  expect((await desk.read(q,as(agent))).request).toMatchObject({handling:'supplier',status:'in_progress',consultation:{outcome:null,supplier_name:'Pièces du port'}});

  // Une confirmation incomplète n'est jamais enregistrée.
  await refuse(()=>desk.reply(q,{...as(agent),body:confirmed,files:[]}),'CLIENT_REQUEST_REPLY_PHOTO_REQUIRED');
  await refuse(()=>desk.reply(q,{...as(agent),body:{...confirmed,safety_critical:''},files:[photo]}),'CLIENT_REQUEST_SAFETY_REQUIRED');
  await refuse(()=>desk.reply(q,{...as(agent),body:{...confirmed,cost_amount:'0'},files:[photo]}),'CLIENT_REQUEST_REPLY_INVALID');
  await desk.reply(q,{...as(agent),body:confirmed,files:[photo]});
  const done=(await desk.read(q,as(agent))).request.consultation;
  expect(done).toMatchObject({outcome:'confirmed',item_label:'Alternateur 27060-0L020',cost_currency:'USD',delay_days:15,safety_critical:false});
  expect(Number(done.cost_amount)).toBe(65.5);
  await refuse(()=>desk.reply(q,{...as(agent),body:confirmed,files:[photo]}),'CLIENT_REQUEST_REPLY_RECORDED');
  await refuse(()=>q.query("UPDATE client_request_consultations SET cost_amount=1 WHERE id=$1",[done.id]),'23514');

  // Ni le coût, ni le fournisseur, ni sa photo ne sortent vers le client ; le Hub non partagé ne voit rien.
  const seen=await svc.read(q,{...as(owner),scope:'client'});
  expect(JSON.stringify(seen)).not.toMatch(/65[.,]5|USD|27060|Pièces du port|qualification|consultation/);
  const inner=(await desk.read(q,as(agent))).messages.find(x=>x.event_type==='supplier_reply');
  await expect(svc.attachment(q,{...as(owner),scope:'client',attachmentId:inner.attachments[0].id})).rejects.toMatchObject({status:404});
  await expect(svc.read(q,{actor:hub,scope:'hub',ref:opened.request.reference})).rejects.toMatchObject({status:404});
  expect((await svc.list(q,{actor:agent,scope:'market',market:m.code}))[0]).toMatchObject({outcome:'confirmed',handling:'supplier'});
  expect((await svc.list(q,{actor:owner,scope:'client'}))[0]).not.toHaveProperty('outcome');

  // Traitement direct par Komerce : une seule personne suffit, mêmes exigences.
  await desk.take(q,as(agent));
  await refuse(()=>desk.reply(q,{...as(agent),body:{outcome:'unavailable',note:'non'},files:[]}),'CLIENT_REQUEST_REPLY_INVALID');
  await desk.reply(q,{...as(agent),body:{...confirmed,safety_critical:'yes'},files:[photo]});
  expect((await desk.read(q,as(agent))).request).toMatchObject({handling:'manual',consultation:{channel:'manual',safety_critical:true}});
  expect((await q.query('SELECT id FROM orders WHERE user_id=$1',[owner.id])).rows).toHaveLength(0);
 }finally{await q.query('ROLLBACK');q.release()}
},30000);
