'use strict';
/** @test-kind unit @test-runner jest @test-requires none
 * Real international shipping never relies on a browser market_id, and
 * source invoices do not silently create N1 financial allocations.
 */
jest.mock('../../db',()=>({query:jest.fn(),withTransaction:jest.fn()}));
const journey=require('../../services/international-shipment-journey');
const market={id:'11111111-1111-1111-1111-111111111111',code:'KM'};
const admin={id:'actor-admin',role:'admin'};
const hub={id:'actor-hub',role:'agent_hub'};
const forwarder={id:'actor-forwarder',role:'agent_transitaire'};
const uuid='22222222-2222-2222-2222-222222222222';
const base={id:uuid,reference:'INT-KM-001',market_id:market.id,stage:'hub_ready',
  transport_mode:'sea',forwarder_name:'Transitaire',freight_invoice_kmf:null,
  tracking_reference:null,bill_of_lading_ref:null,customs_shipment_id:null};
function fixture(stage='hub_ready',other={}) {
  const executed=[];
  const shipment={...base,stage,...other};
  const client={query:jest.fn(async(sql,params)=>{
    executed.push({sql:String(sql),params});
    if(String(sql).includes("event_type='CARRIER_DEPARTED') AS departed"))return {rows:[{departed:other.departureCoverage!==undefined}]};
    if(String(sql).includes('COUNT(*)::int AS total')&&params?.[1]==='CARRIER_DEPARTED')
      return {rows:[{total:2,missing:other.departureCoverage}]};
    if(String(sql).startsWith('SELECT * FROM international_shipments'))return {rows:[shipment]};
    if(String(sql).startsWith('SELECT status,customs_paid_kmf FROM customs_shipments'))
      return {rows:[{status:'declared',customs_paid_kmf:'1500'}]};
    if(String(sql).startsWith('SELECT id FROM customs_shipments'))
      return {rows:[{id:'33333333-3333-3333-3333-333333333333'}]};
    if(String(sql).includes('COUNT(*)::int AS n FROM customs_shipment_parcels'))return {rows:[{n:0}]};
    if(String(sql).includes('SELECT * FROM international_shipment_charges'))return {rows:[]};
    if(String(sql).includes('SELECT id FROM customs_shipment_fees'))return {rows:[]};
    if(String(sql).includes('AS net FROM international_shipment_charges'))return {rows:[{net:'100'}]};
    if(String(sql).includes('RETURNING id'))return {rows:[{id:'cost-1'}]};
    return {rows:[]};
  })};
  const db={withTransaction:jest.fn(fn=>fn(client))};
  return {db,client,executed,shipment};
}
function expectError(promise,code){return expect(promise).rejects.toMatchObject({code});}

test('only explicit roles, server market, proofs and valid states are accepted',async()=>{
  const x=fixture();
  await expectError(journey.transition(market,hub,'INT-KM-001',{to_stage:'arrived',proof_ref:'X'},x.db),'JOURNEY_ROLE_FORBIDDEN');
  await expectError(journey.transition(market,admin,'INT-KM-001',{to_stage:'arrived',proof_ref:'X'},x.db),'JOURNEY_STAGE_ORDER');
  await expectError(journey.transition(market,hub,'INT-KM-001',{to_stage:'handed_over'},x.db),'JOURNEY_INVALID_proof_ref');
  expect(x.executed.every(e=>!e.sql.includes('UPDATE international_shipments'))).toBe(true);
  await expectError(journey.transition({id:null,code:'KM'},admin,'INT-KM-001',{to_stage:'handed_over',proof_ref:'X'},x.db),'JOURNEY_MARKET_REQUIRED');
  await expectError(journey.transition(market,{id:'no',role:'market_operator'},'INT-KM-001',{to_stage:'handed_over',proof_ref:'X'},x.db),'JOURNEY_ROLE_FORBIDDEN');
});

test('Hub remise atomique : projection des colis éligibles et aucune douane inventée',async()=>{
  const x=fixture();
  const res=await journey.transition(market,hub,'INT-KM-001',{to_stage:'handed_over',proof_ref:'HUB-HANDOVER-1'},x.db);
  expect(res).toEqual({reference:'INT-KM-001',from_stage:'hub_ready',stage:'handed_over',client_parcels_shipped:[]});
  expect(x.db.withTransaction).toHaveBeenCalledTimes(1);
  expect(x.executed.some(q=>q.sql.includes('UPDATE international_shipments SET stage'))).toBe(true);
  expect(x.executed.some(q=>q.sql.includes('international_shipment_events')&&
    q.params.includes('HUB-HANDOVER-1'))).toBe(true);
  expect(x.executed.some(q=>/UPDATE parcels|customs_cleared_at|order_item_real_cost_allocations/.test(q.sql))).toBe(false);
  expect(x.executed[0].params).toEqual([market.id,'INT-KM-001']);
});

test('container tracking is mandatory before confirming shipment, and is editable with history',async()=>{
  const x=fixture('forwarder_received');
  await expectError(journey.transition(market,forwarder,'INT-KM-001',{to_stage:'in_transit',proof_ref:'SHIP-1'},x.db),'JOURNEY_TRACKING_REQUIRED');
  const y=fixture('forwarder_received');
  const result=await journey.updateTracking(market,forwarder,'INT-KM-001',
    {tracking_reference:'BOL-2026-1',container_reference:'MSCU1234567',
      estimated_arrival_date:'2026-12-01',proof_ref:'BOL-PROOF'},y.db);
  expect(result.tracking_reference).toBe('BOL-2026-1');
  expect(y.executed.some(q=>q.sql.startsWith('UPDATE international_shipments')&&q.params.includes('BOL-2026-1'))).toBe(true);
  expect(y.executed.some(q=>q.sql.includes('international_shipment_events')&&q.params.includes('BOL-PROOF'))).toBe(true);
  await expectError(journey.updateTracking(market,forwarder,'INT-KM-001',{proof_ref:'X',estimated_arrival_date:'2026-02-31'},y.db),'JOURNEY_INVALID_DATE');
});

test('release requires related customs and real mainlevee proof, not just transport invoice',async()=>{
  const x=fixture('arrived');
  await expectError(journey.transition(market,admin,'INT-KM-001',
    {to_stage:'customs_released',proof_ref:'MAINLEVEE-001'},x.db),'JOURNEY_CUSTOMS_REQUIRED');
  const y=fixture('arrived',{customs_shipment_id:'33333333-3333-3333-3333-333333333333'});
  const result=await journey.transition(market,admin,'INT-KM-001',
    {to_stage:'customs_released',proof_ref:'MAINLEVEE-001'},y.db);
  expect(result.stage).toBe('customs_released');
  expect(y.executed.some(q=>q.sql.includes('SELECT status,customs_paid_kmf FROM customs_shipments'))).toBe(true);
  expect(y.executed.some(q=>q.params&&q.params.includes('MAINLEVEE-001'))).toBe(true);
});

test('freight invoice only after forwarder receipt, with actual amount plus evidence and no double allocation',async()=>{
  await expectError(journey.recordFreight(market,admin,'INT-KM-001',
    {invoice_ref:'F-1',amount_kmf:'15000'},fixture().db),'JOURNEY_FORWARDER_RECEIPT_REQUIRED');
  const x=fixture('forwarder_received');
  const result=await journey.recordFreight(market,admin,'INT-KM-001',
    {invoice_ref:'F-1',amount_kmf:'15000',volume_m3:'1.25',rate_kmf_per_m3:'12000'},x.db);
  expect(result.cost_reconciliation).toBe('not_reconciled');
  expect(x.executed.some(q=>q.sql.includes('freight_invoice_kmf=$3')&&q.params[2]==='15000')).toBe(true);
  expect(x.executed.some(q=>/order_item_real_cost_allocations|UPDATE customs_shipments|cost_components/.test(q.sql))).toBe(false);
  await expectError(journey.recordFreight(market,admin,'INT-KM-001',
    {invoice_ref:'F-1',amount_kmf:'15000'},fixture('forwarder_received',{freight_invoice_kmf:'15000'}).db),
  'JOURNEY_FREIGHT_ALREADY_RECORDED');
});

test('arrival costs and relay transport cannot be posted prematurely or without proof',async()=>{
  const x=fixture('in_transit');
  await expectError(journey.recordCost(market,admin,'INT-KM-001',
    {fee_type:'handling',amount_kmf:'1200',proof_ref:'PORT-1',idempotency_key:'PORT-1'},x.db),
  'JOURNEY_ARRIVAL_REQUIRED');
  await expectError(journey.recordCost(market,admin,'INT-KM-001',
    {fee_type:'local_transport',amount_kmf:'1200',proof_ref:'TR-1',idempotency_key:'TR-1'},fixture('arrived').db),
  'JOURNEY_RELEASE_REQUIRED');
  const y=fixture('arrived');
  const result=await journey.recordCost(market,admin,'INT-KM-001',
    {fee_type:'handling',amount_kmf:'1200',proof_ref:'PORT-1',idempotency_key:'PORT-1'},y.db);
  expect(result).toMatchObject({idempotent:false,cost_reconciliation:'not_reconciled'});
  expect(y.executed.some(q=>q.sql.includes('INSERT INTO international_shipment_charges'))).toBe(true);
  expect(y.executed.some(q=>/order_item_real_cost_allocations/.test(q.sql))).toBe(false);
  await expectError(journey.recordCost(market,admin,'INT-KM-001',
    {fee_type:'customs_duties',amount_kmf:'1200',proof_ref:'X',idempotency_key:'X'},y.db),
  'JOURNEY_FEE_UNKNOWN');
});

test('la douane suit la composition KOM-BOX et refuse les liens de colis historiques',async()=>{
  const x=fixture('arrived');
  const original=x.client.query.getMockImplementation();
  x.client.query.mockImplementation(async(sql,params)=>{
    if(String(sql).includes('COUNT(*)::int AS total, COUNT(*) FILTER')){
      x.executed.push({sql:String(sql),params});
      return {rows:[{total:2,bad:0}]};
    }
    return original(sql,params);
  });
  const linked=await journey.linkCustoms(market,admin,'INT-KM-001',{customs_reference:'CUS-001',proof_ref:'CUSTOMS-1'},x.db);
  expect(linked.customs_reference).toBe('CUS-001');
  expect(x.executed.some(q=>q.sql.includes('international_shipment_hub_units'))).toBe(true);
  expect(x.executed.some(q=>q.sql.includes('international_shipment_parcels'))).toBe(false);
  const y=fixture('arrived');
  await expectError(journey.linkCustoms(market,admin,'INT-KM-001',
    {customs_reference:'CUS-001',proof_ref:'CUSTOMS-1'},y.db),'JOURNEY_CUSTOMS_BOX_SCOPE');
});
test('la déclaration documentée des droits ne ventile rien aux articles',async()=>{
  const x=fixture('arrived',{customs_shipment_id:'33333333-3333-3333-3333-333333333333'});
  const old=x.client.query.getMockImplementation();
  x.client.query.mockImplementation(async(sql,params)=>{
    if(String(sql).startsWith('SELECT id,status,is_active,customs_paid_kmf FROM customs_shipments'))
      return {rows:[{id:'33333333-3333-3333-3333-333333333333',is_active:true,status:'pending',customs_paid_kmf:null}]};
    return old(sql,params);
  });
  const r=await journey.declareCustoms(market,admin,'INT-KM-001',{amount_kmf:'0',proof_ref:'DECLARED-ZERO'},x.db);
  expect(r).toMatchObject({amount_kmf:'0',customs_status:'declared'});
  expect(x.executed.some(q=>q.sql.includes('UPDATE customs_shipments SET customs_paid_kmf'))).toBe(true);
  expect(x.executed.every(q=>!q.sql.includes('order_item_real_cost_allocations'))).toBe(true);
});
test('un agent Hub ouvre un dossier vide sans transitaire, mode ni fausse preuve', async()=>{
  const x=fixture();
  x.client.query.mockImplementation(async(sql,params)=>{
    x.executed.push({sql:String(sql),params});
    if(String(sql).startsWith('INSERT INTO international_shipments'))
      return {rows:[{...base,reference:'KM-DRAFT-001',hub_draft:true,forwarder_name:null,transport_mode:null}]};
    return {rows:[]};
  });
  const opened=await journey.open(market,hub,{reference:'KM-DRAFT-001',hub_unit_ids:[]},x.db);
  expect(opened).toMatchObject({stage:'hub_ready',hub_draft:true,hub_units:0});
  expect(x.executed.find(q=>q.sql.includes('INSERT INTO international_shipments')).params).toEqual([market.id,'KM-DRAFT-001',hub.id]);
  const event=x.executed.find(q=>q.sql.includes('INSERT INTO international_shipment_events'));
  expect(event.sql).toContain('NULL');
  expect(event.sql).toContain("'opened'");
  expect(x.executed.some(q=>q.sql.includes('international_shipment_parcels'))).toBe(false);
  await expectError(journey.open(market,{id:'op',role:'market_operator'},{reference:'KM-DRAFT-002'},x.db),'JOURNEY_ROLE_FORBIDDEN');
});

test('la remise du brouillon refuse zéro carton ou carton non expédié, puis exige transitaire et preuve',async()=>{
  const empty=fixture('hub_ready',{hub_draft:true,forwarder_name:null,transport_mode:null});
  await expectError(journey.transition(market,hub,'INT-KM-001',
    {to_stage:'handed_over',proof_ref:'HANDOVER-1',forwarder_name:'Transitaire',transport_mode:'sea'},empty.db),'JOURNEY_HUB_DRAFT_EMPTY');
  expect(empty.executed.some(q=>q.sql.startsWith('UPDATE international_shipments'))).toBe(false);

  const x=fixture('hub_ready',{hub_draft:true,forwarder_name:null,transport_mode:null});
  const original=x.client.query.getMockImplementation();
  x.client.query.mockImplementation(async(sql,params)=>{
    if(String(sql).startsWith('SELECT u.id,u.reference,u.state,u.outcome_type'))
      return {rows:[{id:uuid,reference:'BOX-1',state:'PACKED',outcome_type:null}]};
    return original(sql,params);
  });
  await expectError(journey.transition(market,hub,'INT-KM-001',
    {to_stage:'handed_over',proof_ref:'HANDOVER-2',forwarder_name:'Transitaire',transport_mode:'sea'},x.db),'JOURNEY_HUB_UNITS_NOT_DISPATCHED');
  expect(x.executed.some(q=>q.sql.startsWith('UPDATE international_shipments'))).toBe(false);

  const y=fixture('hub_ready',{hub_draft:true,forwarder_name:null,transport_mode:null});
  const old=y.client.query.getMockImplementation();
  y.client.query.mockImplementation(async(sql,params)=>{
    if(String(sql).includes('AS qr_required'))
      return {rows:[{qr_required:true}]};
    if(String(sql).startsWith('SELECT u.id,u.reference,u.state,u.outcome_type'))
      return {rows:[{id:uuid,reference:'BOX-1',state:'DISPATCHED',outcome_type:null}]};
    return old(sql,params);
  });
  await expectError(journey.transition(market,hub,'INT-KM-001',
    {to_stage:'handed_over',proof_ref:'HANDOVER-3',transport_mode:'sea'},y.db),'JOURNEY_INVALID_forwarder_name');
  await expectError(journey.transition(market,hub,'INT-KM-001',
    {to_stage:'handed_over',proof_ref:'HANDOVER-4',forwarder_name:'Transitaire réel',transport_mode:'sea'},y.db),'CUSTODY_MANIFEST_INCOMPLETE');
  expect(y.executed.some(q=>q.sql.startsWith('UPDATE international_shipments'))).toBe(false);
  // Le geste Hub exige ensuite la preuve de scan de chaque COMBOX du manifeste.
  y.client.query.mockImplementation(async(sql,params)=>{
    if(String(sql).includes('AS qr_required'))return {rows:[{qr_required:true}]};
    if(String(sql).includes('COUNT(*)::int AS total') && String(sql).includes('hub_box_custody_scans'))
      return {rows:[{total:1,missing:0}]};
    if(String(sql).startsWith('SELECT u.id,u.reference,u.state,u.outcome_type'))
      return {rows:[{id:uuid,reference:'BOX-1',state:'DISPATCHED',outcome_type:null}]};
    return old(sql,params);
  });
  const done=await journey.transition(market,hub,'INT-KM-001',
    {to_stage:'handed_over',proof_ref:'HANDOVER-5',forwarder_name:'Transitaire réel',transport_mode:'sea'},y.db);
  expect(done.stage).toBe('handed_over');
  expect(y.executed.some(q=>q.sql.includes('forwarder_name=$4')&&q.params.includes('Transitaire réel'))).toBe(true);
});

test('schema has FK and audit-only financial boundary, no automatic N1 double counting',()=>{
  const fs=require('fs'),path=require('path');
  const migration=fs.readFileSync(path.join(__dirname,'../../migrations/354_international_shipment_journey.sql'),'utf8');
  expect(migration).toContain('international_shipment_charges');
  expect(migration).toContain('BEFORE UPDATE OR DELETE');
  expect(migration).not.toMatch(/INSERT INTO public\.order_item_real_cost_allocations/);
});

test('measured gross weight is optional and requires a document, never guessed from m3',async()=>{
  const x=fixture('forwarder_received');
  const result=await journey.recordFreight(market,admin,'INT-KM-001',{invoice_ref:'F-1',amount_kmf:'15000',actual_weight_kg:'12.345',weight_proof_ref:'WEIGH-1'},x.db);
  expect(result).toMatchObject({actual_weight_kg:'12.345',weight_proof_ref:'WEIGH-1'});
  const evt=x.executed.find(q=>q.sql.includes('INSERT INTO international_shipment_events'));
  expect(JSON.parse(evt.params[6])).toMatchObject({actual_weight_kg:'12.345',weight_proof_ref:'WEIGH-1',weight_basis:'MEASURED_GROSS_KG'});
  await expectError(journey.recordFreight(market,admin,'INT-KM-001',{invoice_ref:'F-1',amount_kmf:'100',actual_weight_kg:'12'},fixture('forwarder_received').db),'JOURNEY_WEIGHT_PROOF_REQUIRED');
  await expectError(journey.recordFreight(market,admin,'INT-KM-001',{invoice_ref:'F-1',amount_kmf:'100',actual_weight_kg:'0',weight_proof_ref:'WEIGH'},fixture('forwarder_received').db),'JOURNEY_INVALID_actual_weight_kg');
  const y=fixture('forwarder_received');await journey.recordFreight(market,admin,'INT-KM-001',{invoice_ref:'F-1',amount_kmf:'100',volume_m3:'1'},y.db);
  expect(JSON.parse(y.executed.find(q=>q.sql.includes('INSERT INTO international_shipment_events')).params[6])).not.toHaveProperty('actual_weight_kg');
});

test('V42 — détail expédition : poids mesuré conservé par unité, sans inventer le poids absent',async()=>{
  const row={unit_id:uuid,reference:'BOX-A',state:'DISPATCHED',gross_weight_kg:'2.125',order_ref:'K-1',quantity:2};
  const database={query:jest.fn(async(sql)=>{
    if(sql.startsWith('SELECT * FROM international_shipments'))return {rows:[base]};
    if(sql.includes('h.attached_at,a.purchase_order_id'))return {rows:[row,{...row,order_ref:'K-2',quantity:3},{...row,unit_id:'BOX-B',reference:'BOX-B',gross_weight_kg:null}]};
    return {rows:[]};
  })};
  const d=await journey.detail(market,'INT-KM-001',database);
  expect(d.hub_units).toHaveLength(2);
  expect(d.hub_units[0]).toMatchObject({gross_weight_kg:2.125,contents:[{quantity:2},{quantity:3}]});
  expect(d.hub_units[1].gross_weight_kg).toBeNull();
  expect(database.query.mock.calls.some(([sql])=>sql.includes('u.gross_weight_kg'))).toBe(true);
});


test('le départ du dossier reste bloqué tant qu’un carton attend après un premier départ individuel',async()=>{
  const partial=fixture('forwarder_received',{departureCoverage:1});
  const payload={to_stage:'in_transit',proof_ref:'CLOTURE-1'};
  await expectError(journey.transition(market,forwarder,'INT-KM-001',payload,partial.db),'CUSTODY_MANIFEST_INCOMPLETE');
  expect(partial.executed.some(q=>q.sql.includes('UPDATE international_shipments'))).toBe(false);
  const complete=fixture('forwarder_received',{departureCoverage:0});
  expect(await journey.transition(market,forwarder,'INT-KM-001',payload,complete.db)).toMatchObject({stage:'in_transit'});
});

test.each([null,'0.00'])('detail projects scoped customs facts without confusing unknown and zero (%s)',async paid=>{
  const customsId='33333333-3333-4333-8333-333333333333';
  const database={query:jest.fn(async(sql,params)=>{
    if(sql.startsWith('SELECT * FROM international_shipments'))return {rows:[{...base,stage:'arrived',customs_shipment_id:customsId}]};
    if(sql.startsWith('SELECT reference AS customs_reference')) {
      expect(params).toEqual([customsId,market.id]);
      return {rows:[{customs_reference:'DOU-KM-1',customs_paid_kmf:paid,customs_status:paid===null?'pending':'declared'}]};
    }
    return {rows:[]};
  })};
  const result=await journey.detail(market,'INT-KM-001',database);
  expect(result.shipment).toMatchObject({customs_reference:'DOU-KM-1',customs_paid_kmf:paid,customs_status:paid===null?'pending':'declared'});
  expect(database.query.mock.calls.every(([sql])=>sql.startsWith('SELECT'))).toBe(true);
});

describe('setPlannedDeparture',()=>{
  const NOW=new Date('2026-12-10T08:00:00Z');
  const now=()=>NOW;
  const future='2026-12-20T00:00:00.000Z';
  test('role refuse',async()=>{
    const x=fixture();
    await expectError(journey.setPlannedDeparture(market,forwarder,'INT-KM-001',{planned_departure_at:future},x.db,now),'JOURNEY_ROLE_FORBIDDEN');
    expect(x.db.withTransaction).not.toHaveBeenCalled();
  });
  test('stade non hub_ready refuse',async()=>{
    const x=fixture('handed_over');
    await expectError(journey.setPlannedDeparture(market,hub,'INT-KM-001',{planned_departure_at:future},x.db,now),'JOURNEY_PLANNED_DEPARTURE_STAGE');
    expect(x.executed.every(e=>!e.sql.includes('UPDATE international_shipments'))).toBe(true);
  });
  test('date passee refusee, champ absent refuse',async()=>{
    const x=fixture();
    await expectError(journey.setPlannedDeparture(market,hub,'INT-KM-001',{planned_departure_at:'2026-12-01T00:00:00Z'},x.db,now),'JOURNEY_PLANNED_DEPARTURE_PAST');
    await expectError(journey.setPlannedDeparture(market,hub,'INT-KM-001',{planned_departure_at:'pas une date'},x.db,now),'JOURNEY_INVALID_DATE');
    await expectError(journey.setPlannedDeparture(market,hub,'INT-KM-001',{},x.db,now),'JOURNEY_PLANNED_DEPARTURE_REQUIRED');
  });
  test('definition : mise a jour + evenement d\'audit (acteur, ancienne -> nouvelle valeur)',async()=>{
    const x=fixture('hub_ready',{planned_departure_at:'2026-12-15T00:00:00.000Z'});
    const res=await journey.setPlannedDeparture(market,admin,'INT-KM-001',{planned_departure_at:future},x.db,now);
    expect(res).toEqual({reference:'INT-KM-001',planned_departure_at:future});
    expect(x.executed.some(q=>q.sql.includes('SET planned_departure_at=$3')&&q.params[2].toISOString()===future)).toBe(true);
    const ev=x.executed.find(q=>q.sql.includes('INSERT INTO international_shipment_events'));
    expect(ev.sql).toContain("'planned_departure_set'");
    expect(ev.params[1]).toBe('hub_ready');
    expect(ev.params[2]).toBe('actor-admin');
    expect(JSON.parse(ev.params[3])).toEqual({from:'2026-12-15T00:00:00.000Z',to:future});
  });
  test('effacement (null) autorise et trace',async()=>{
    const x=fixture('hub_ready',{planned_departure_at:'2026-12-15T00:00:00.000Z'});
    const res=await journey.setPlannedDeparture(market,hub,'INT-KM-001',{planned_departure_at:null},x.db,now);
    expect(res.planned_departure_at).toBeNull();
    const ev=x.executed.find(q=>q.sql.includes('INSERT INTO international_shipment_events'));
    expect(JSON.parse(ev.params[3])).toEqual({from:'2026-12-15T00:00:00.000Z',to:null});
  });
});
