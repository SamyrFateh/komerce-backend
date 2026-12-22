'use strict';
/** @test-kind integration @test-runner jest @test-requires postgres
 * ECO.08 avant ECO.09 sur PostgreSQL jetable : nouveau marche PROVISIONING -> politique approuvee -> ouverture.
 * Activation : ECO_DISPOSABLE_PG_PROOF=1 + DATABASE_URL d'une base jetable locale. Aucune base partagee.
 */
const request=require('supertest');
const {createMarketDelegationFixture,makeApp,uuid}=require('../helpers/marketDelegationE2EKit');
const run=process.env.ECO_DISPOSABLE_PG_PROOF==='1'&&process.env.DATABASE_URL?describe:describe.skip;
jest.setTimeout(90000);
const ATT=Object.fromEntries(['cost_centers','charges','coefficient','floor','margin','simulation'].map(k=>[k,{validated:true,justification:'Validation du responsable marche '+k}]));
const policy=(extra={})=>({version:'ECO-PREP-1',window_days:30,maturity_threshold:0.9,coverage_threshold:1,max_disposition_ratio:0.05,source:'responsable-marche',evidence_ref:'decision://prep/1',rationale:'Politique economique validee avant ouverture.',eco_attestations:ATT,...extra});
run('ECO preparation : politique approuvee avant ouverture',()=>{
  const db=require('../../db');
  const {getControlPlane}=require('../../services/market-control-plane');
  const {setMarketLifecycle}=require('../../services/market-provisioning-service');
  const {provisionCostReferences}=require('../../services/economic-cost-reference-service');
  const mount='/api/admin/workspaces/pricing';
  let fx,app,P,lead,noPolicy,assignment;
  const q=(s,p)=>db.query(s,p);
  const path=(code,s)=>mount+'/market/'+code+s;
  const policyCount=async()=>(await q('SELECT count(*)::int n FROM pricing_market_decision_policy_events WHERE market_id=$1',[P.id])).rows[0].n;
  beforeAll(async()=>{
    fx=await createMarketDelegationFixture(db);
    const taken=new Set((await q('SELECT code FROM markets')).rows.map(r=>r.code));
    let code;do{code=String.fromCharCode(65+Math.floor(Math.random()*26),65+Math.floor(Math.random()*26));}while(taken.has(code));
    P={id:uuid(),code};
    await q("INSERT INTO markets(id,code,name,currency,minor_unit,is_active,lifecycle_status,business_timezone) VALUES($1,$2,'Eco prep','XAF',0,false,'PROVISIONING','Africa/Douala')",[P.id,P.code]);
    assignment=uuid();
    await q("INSERT INTO market_operating_assignments(id,market_id,status,granted_by,central_referent_user_id) VALUES($1,$2,'ACTIVE',$3,$3)",[assignment,P.id,fx.central.id]);
    for(const c of fx.liveCapabilities)await q('INSERT INTO assignment_capability_ceiling(id,assignment_id,capability,granted_by) VALUES($1,$2,$3,$4)',[uuid(),assignment,c,fx.central.id]);
    await q("UPDATE assignment_capability_ceiling acc SET limit_amount=1000000 FROM capability_registry cr WHERE cr.capability=acc.capability AND cr.amount_bearing AND acc.assignment_id=$1",[assignment]);
    const mk=async(label,caps,isLead)=>{
      const {rows:[u]}=await q("INSERT INTO users(id,full_name,email,phone,role) VALUES($1,$2,$3,$4,'client') RETURNING id",[uuid(),'ECO '+label,'eco.'+label+'.'+Date.now()+'@komerce.test','+2693'+Math.floor(Math.random()*9000000+1000000)]);
      const m=uuid();
      await q("INSERT INTO assignment_memberships(id,assignment_id,user_id,status,granted_by,is_operating_lead) VALUES($1,$2,$3,'ACTIVE',$4,$5)",[m,assignment,u.id,fx.central.id,isLead]);
      for(const c of caps)await q('INSERT INTO membership_capabilities(id,membership_id,capability,granted_by) VALUES($1,$2,$3,$4)',[uuid(),m,c,fx.central.id]);
      return {id:u.id,token:require('../helpers/marketDelegationE2EKit').bearer(u.id,'client')};
    };
    // le responsable detient DEJA pricing.policy.set (+ capacites commerciales qui doivent rester fermees en preparation)
    lead=await mk('lead',['team.read','team.grant','pricing.read','pricing.policy.set','pricing.decide','pricing.activate','catalog.expose','pricing.cost_component.update'].filter(c=>fx.liveCapabilities.includes(c)),true);
    noPolicy=await mk('nopolicy',['team.read','pricing.read'],false);
    // fixture : tout le reste de la readiness est vert, seule la politique economique manque
    await q("INSERT INTO market_cash_control_policies(assignment_id,market_id,cash_enabled) VALUES($1,$2,true)",[assignment,P.id]);
    await q("INSERT INTO relais(id,name,agent_name,phone,address,market_id,zone,is_active) VALUES($1,'ECO relais','A','+2693000009','adr',$2,'Douala',true)",[uuid(),P.id]);
    const prod=uuid();await q("INSERT INTO products(id,name,price_kmf,stock) VALUES($1,'ECO produit',1000,0)",[prod]);
    await q("INSERT INTO product_market_price_drafts(market_id,product_id,amount,currency,reason) VALUES($1,$2,1000,'XAF','preparation prix local')",[P.id,prod]);
    await provisionCostReferences(db,{marketId:P.id,actorId:fx.central.id});
    app=makeApp([{mount,modulePath:'../../routes/admin-pricing-workspace'}]);
  });
  afterAll(async()=>{try{await fx.cleanup.run();}catch{}try{await db.pool?.end?.();}catch{}});

  test('avant approbation : seul NO_ECONOMIC_POLICY bloque, ready_for_activation=false, activation refusee',async()=>{
    const c=await getControlPlane(db,P.code);
    // MARKET_INACTIVE est l'etat normal avant ouverture (non bloquant)
    expect(c.gaps.map(g=>g.code)).toEqual(['MARKET_INACTIVE','NO_ECONOMIC_POLICY']);
    expect(c.readiness.ready_for_activation).toBe(false);
    await expect(setMarketLifecycle(db,{actorUserId:fx.central.id,marketCode:P.code,targetStatus:'ACTIVE'})).rejects.toMatchObject({code:'MARKET_NOT_READY_FOR_ACTIVATION'});
  });
  test('garde-fous : profil sans pricing.policy.set refuse (403), base inchangee ; autre marche refuse',async()=>{
    const before=await policyCount();
    const r=await request(app).post(path(P.code,'/decision-policy')).set('Authorization',noPolicy.token).send(policy());
    expect(r.status).toBe(403);
    const pv=await request(app).post(path(P.code,'/decision-policy/preview')).set('Authorization',noPolicy.token).send(policy());
    expect(pv.status).toBe(403);
    const other=await request(app).post(path(P.code,'/decision-policy')).set('Authorization',fx.managerB.token).send(policy());
    expect([403,404]).toContain(other.status);
    const wrong=await request(app).post(path(fx.marketB.code,'/decision-policy')).set('Authorization',lead.token).send(policy());
    expect([403,404]).toContain(wrong.status);
    expect(await policyCount()).toBe(before);
    expect((await getControlPlane(db,P.code)).readiness.ready_for_activation).toBe(false);
  });
  test('garde-fous : aucune autre capacite commerciale ouverte en preparation',async()=>{
    for(const [m,s,body] of [['post','/products/x/local-price/activate',{}],['post','/cost-components/k/update',{}],['post','/structure-events',{}],['post','/price-observations',{}]]){
      const r=await request(app)[m](path(P.code,s)).set('Authorization',lead.token).send(body);
      expect([403,404,409]).toContain(r.status);
      expect(r.status).not.toBe(201);
    }
    expect(await policyCount()).toBe(0);
  });
  test('simulation ECO.07 sans ecriture, puis approbation par le responsable : 201',async()=>{
    const pv=await request(app).post(path(P.code,'/decision-policy/preview')).set('Authorization',lead.token).send(policy());
    expect(pv.status).toBe(200);expect(pv.body).toMatchObject({read_only:true,persisted:false});
    expect(await policyCount()).toBe(0);
    const ok=await request(app).post(path(P.code,'/decision-policy')).set('Authorization',lead.token).send(policy());
    expect(ok.status).toBe(201);
    expect(await policyCount()).toBe(1);
  });
  test('apres approbation : ready_for_activation=true, ouverture reussie de bout en bout',async()=>{
    const c=await getControlPlane(db,P.code);
    expect(c.gaps.map(g=>g.code)).toEqual(['MARKET_INACTIVE']);expect(c.readiness.ready_for_activation).toBe(true);
    const r=await setMarketLifecycle(db,{actorUserId:fx.central.id,marketCode:P.code,targetStatus:'ACTIVE'});
    expect(r.after.lifecycle_status).toBe('ACTIVE');
  });
  test('politique enregistree aujourd hui : refus temporel distinct du cas positif',async()=>{
    const d=await request(app).get(path(P.code,'/decision')).set('Authorization',lead.token);
    expect(d.status).toBe(200);
    expect(d.body.decision_status).toBe('NOT_DECISIONAL');
    expect(d.body.reason).toBe('POLICY_DOES_NOT_COVER_CANONICAL_PERIOD');
  });
});
