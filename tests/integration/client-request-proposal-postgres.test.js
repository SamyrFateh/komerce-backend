'use strict';
/** @test-kind integration @test-runner jest @test-requires postgres */
const {randomUUID}=require('node:crypto');
const db=require('../../db');
const svc=require('../../services/market-delegation-client-request-service');
const desk=require('../../services/client-request-treatment-service');
const proposals=require('../../services/client-request-proposal-service');
const switches=require('../../services/market-feature-switch-service');
const PNG=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGO8o+HGwMDAxMDAwMDAAAAQOAFOsvRgogAAAABJRU5ErkJggg==','base64');
const photo={buffer:PNG,mimetype:'image/png',detectedMimeType:'image/png'};
const confirmed={outcome:'confirmed',item_label:'Alternateur 27060-0L020',cost_amount:'65',cost_currency:'EUR',weight_kg:'4',delay_days:'15',valid_days:'30',safety_critical:'no',note:''};
afterAll(async()=>{await db.pool.end()});

test('cinq jours ouvrés : le week-end ne compte pas',()=>{
 // Vendredi 1er janvier 2027 : cinq jours ouvrés mènent au vendredi 8.
 expect(proposals.addBusinessDays('2027-01-01T10:00:00Z').toISOString()).toBe('2027-01-08T10:00:00.000Z');
});

test('proposition : éteinte par défaut, bornée par le moteur, une réponse, jamais le coût au client',async()=>{
 const q=await db.getClient();
 try{
  await q.query('BEGIN');
  const existing=new Set((await q.query('SELECT code FROM markets')).rows.map(r=>r.code));
  let code;for(const a of 'QRSTUVWXYZ')for(const b of 'QRSTUVWXYZ')if(!code&&!existing.has(a+b))code=a+b;
  const {rows:[m]}=await q.query("INSERT INTO markets(code,name,currency,minor_unit,is_active,lifecycle_status) VALUES($1,'Proposal test','KMF',0,TRUE,'ACTIVE') RETURNING id",[code]);
  const {rows:[asg]}=await q.query("INSERT INTO market_operating_assignments(market_id,status) VALUES($1,'ACTIVE') RETURNING id",[m.id]);
  for(const cap of ['client.read','client.case.handle'])await q.query('INSERT INTO assignment_capability_ceiling(assignment_id,capability) VALUES($1,$2)',[asg.id,cap]);
  async function user(role){
   const id=randomUUID(),phone='+269'+String(3000000+Math.floor(Math.random()*5999999));
   await q.query('INSERT INTO users(id,full_name,email,phone,role) VALUES($1,$2,$3,$4,$5::public.user_role)',[id,'Proposal test',id+'@test.local',phone,role]);
   return {id,role,verifiedOtpPhone:phone};
  }
  const owner=await user('client'),stranger=await user('client'),agent=await user('market_operator'),admin=await user('admin');
  const {rows:[member]}=await q.query("INSERT INTO assignment_memberships(assignment_id,user_id,status) VALUES($1,$2,'ACTIVE') RETURNING id",[asg.id,agent.id]);
  for(const cap of ['client.read','client.case.handle'])await q.query('INSERT INTO membership_capabilities(membership_id,capability) VALUES($1,$2)',[member.id,cap]);
  const opened=await svc.create(q,{actor:owner,market:code,motif:'other',body:'Alternateur Hilux',files:[photo]});
  const ref=opened.request.reference,as=actor=>({actor,market:code,ref});
  const refuse=async(work,expected)=>{await q.query('SAVEPOINT s');await expect(work()).rejects.toMatchObject({code:expected});await q.query('ROLLBACK TO s')};

  await desk.take(q,as(agent));
  await desk.reply(q,{...as(agent),body:confirmed,files:[photo]});
  await refuse(()=>proposals.preview(q,as(agent)),'PROPOSAL_DISABLED');
  await refuse(()=>switches.set(q,{actor:agent,market:code,feature:proposals.FEATURE,enabled:true}),'FEATURE_FORBIDDEN');
  await switches.set(q,{actor:admin,market:code,feature:proposals.FEATURE,enabled:true});

  const p=await proposals.preview(q,as(agent));
  expect(p.currency).toBe('KMF');
  expect(p.floor).toBeGreaterThan(0);
  expect(p.safe).toBeGreaterThanOrEqual(p.floor);
  expect(p.recommended).toBeGreaterThanOrEqual(p.safe);
  const send=(body,files=[])=>proposals.send(q,{...as(agent),body,files});
  await refuse(()=>send({amount:String(p.floor-1),delay_days:'20'}),'PROPOSAL_BELOW_COST');
  if(p.safe>p.floor)await refuse(()=>send({amount:String(p.floor),delay_days:'20'}),'PROPOSAL_RISK_ACK_REQUIRED');
  await refuse(()=>send({amount:'12,5',delay_days:'20'}),'PROPOSAL_AMOUNT_INVALID');
  await send({amount:String(p.recommended),delay_days:'20'});

  const mine=await proposals.forClient(q,{actor:owner,ref});
  expect(mine).toMatchObject({version:1,status:'sent',amount:p.recommended,currency:'KMF',delay_days:20});
  expect(Object.keys(mine).sort()).toEqual(['amount','currency','decided_at','delay_days','expires_at','label','sent_at','status','version']);
  const thread=await svc.read(q,{actor:owner,scope:'client',ref});
  expect(JSON.stringify([mine,thread])).not.toMatch(/65 EUR|"cost|floor|recommended|safe/);
  await refuse(()=>proposals.forClient(q,{actor:stranger,ref}),'CLIENT_REQUEST_NOT_FOUND');
  await refuse(()=>proposals.decide(q,{actor:stranger,ref,version:1,decision:'accept'}),'CLIENT_REQUEST_NOT_FOUND');

  // Une nouvelle version retire la précédente ; répondre à l'ancienne est refusé.
  await send({amount:String(p.recommended+500),delay_days:'20'});
  await refuse(()=>proposals.decide(q,{actor:owner,ref,version:1,decision:'accept'}),'PROPOSAL_OUTDATED');
  await refuse(()=>q.query('UPDATE client_request_proposals SET amount=1 WHERE request_id=(SELECT id FROM client_requests WHERE reference=$1)',[ref]),'23514');
  expect((await proposals.decide(q,{actor:owner,ref,version:2,decision:'accept'})).changed).toBe(true);
  expect((await proposals.decide(q,{actor:owner,ref,version:2,decision:'accept'})).changed).toBe(false);
  await refuse(()=>proposals.decide(q,{actor:owner,ref,version:2,decision:'decline'}),'PROPOSAL_NOT_OPEN');
  await refuse(()=>send({amount:String(p.recommended),delay_days:'20'}),'PROPOSAL_ALREADY_ACCEPTED');
  expect((await proposals.forMarket(q,as(agent)))).toMatchObject({enabled:true,can_switch:false,proposal:{status:'accepted',version:2}});
  expect((await q.query('SELECT id FROM orders WHERE user_id=$1',[owner.id])).rows).toHaveLength(0);

  // Article de sécurité : pas de proposition sans professionnel et preuve.
  const second=await svc.create(q,{actor:owner,market:code,motif:'other',body:'Plaquettes',files:[photo]});
  const as2={actor:agent,market:code,ref:second.request.reference};
  await desk.take(q,as2);
  await desk.reply(q,{...as2,body:{...confirmed,safety_critical:'yes'},files:[photo]});
  const p2=await proposals.preview(q,as2);
  await refuse(()=>proposals.send(q,{...as2,body:{amount:String(p2.recommended),delay_days:'20'},files:[]}),'PROPOSAL_SAFETY_PROOF_REQUIRED');
  await proposals.send(q,{...as2,body:{amount:String(p2.recommended),delay_days:'20',safety_professional:'Garage Saïd'},files:[photo]});
  await proposals.withdraw(q,as2);
  expect(await proposals.forClient(q,{actor:owner,ref:second.request.reference})).toBeNull();
 }finally{await q.query('ROLLBACK');q.release()}
},60000);
