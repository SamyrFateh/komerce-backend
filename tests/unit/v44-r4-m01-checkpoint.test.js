/** @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief An R4 read-only qualification is pinned to the R1 order, PO and physical shipment.
 */
'use strict';

const { checkpointFromR1, checkpointFromFreshHub, qualifyPostgres, qualifyApi, acceptHandoverPost, TRANSPORT_STEPS, transportBody, CUSTOMS_STEPS, customsBody } = require('../../scripts/recette/v44-r4-m01-checkpoint');
const id = suffix => '00000000-0000-4000-8000-00000000000' + suffix;
const checkpoint = {
  order_id: '7051eb1c-1949-497e-85df-ad5e00b5dbc4',
  po_id: '030d87e1-ff8d-499d-9242-1def598a659c',
  box_id: id(1), parcel_id: id(2), allocation_id: id(3), shipment_id: id(4),
  box_ref: 'KB-1', shipment_ref: 'INT-1', stage: 'hub_ready', box_state: 'DISPATCHED',
};
const report = {
  schema: 'komerce-v44-r1-proof/1', verdict: 'V44_R1_M01_HUB_CHROMIUM_API_PG_PASS_NOT_R4',
  db_write: false, external_effects: false, production_permitted: false,
  sha: 'a'.repeat(40), db_fingerprint: 'b'.repeat(24), checkpoint,
};

test('le checkpoint exige la certification R1 de la commande et de la PO exactes', () => {
  expect(checkpointFromR1(report)).toBe(checkpoint);
  expect(() => checkpointFromR1({ ...report, verdict: 'BLOCKED' })).toThrow('R1_CHECKPOINT_INVALID');
  expect(() => checkpointFromR1({ ...report, checkpoint: { ...checkpoint, order_id: id(5) } })).toThrow('R1_CHECKPOINT_INVALID');
});

test('le checkpoint frais exige le run, le SHA, la base et la preuve du départ exacts', () => {
  const fresh = { ...checkpoint, order_id: id(5), po_id: id(6), order_reference: 'KTEST22' };
  const expected = { sha: 'a'.repeat(40), db_fingerprint: 'b'.repeat(24), run_id: '12345', evidence_sha256: 'c'.repeat(64) };
  const record = {
    scenario_id: 'M01', market: 'KM', environment: 'staging', stage_id: 'HUB_SHIPMENT', verdict: 'PASS',
    production_permitted: false, attestation_origin: 'INDEPENDENT_CHROMIUM_POSTGRESQL',
    staging_sha: expected.sha, db_fingerprint: expected.db_fingerprint, source_run_id: expected.run_id,
    evidence_sha256: expected.evidence_sha256, order_id: fresh.order_id, order_reference: fresh.order_reference,
    r4_checkpoint: fresh,
  };
  expect(checkpointFromFreshHub(record, expected)).toBe(fresh);
  expect(() => checkpointFromFreshHub(record, { ...expected, run_id: '54321' })).toThrow('FRESH_HUB_CHECKPOINT_INVALID');
  expect(() => checkpointFromFreshHub({ ...record, order_reference: 'KZSJS56',
    r4_checkpoint: { ...fresh, order_reference: 'KZSJS56' } }, expected)).toThrow('FRESH_HUB_CHECKPOINT_INVALID');
  expect(() => checkpointFromFreshHub(record, { ...expected, evidence_sha256: 'd'.repeat(64) })).toThrow('FRESH_HUB_CHECKPOINT_INVALID');
});

test('la lecture PostgreSQL lie tous les identifiants et refuse une filiation absente ou ambiguë', async () => {
  const row = { quantity: 1 };
  const db = { query: jest.fn().mockResolvedValueOnce({ rows: [row] })
    .mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [row, row] }) };
  await expect(qualifyPostgres(db, checkpoint)).resolves.toBeUndefined();
  expect(db.query.mock.calls[0][0]).toMatch(/^SELECT/);
  expect(db.query.mock.calls[0][0]).toContain("po.status = 'hub_received'");
  expect(db.query.mock.calls[0][1]).toEqual([
    checkpoint.order_id, checkpoint.po_id, id(1), id(4), id(3), id(2), 'KZSJS56', 'KB-1', 'INT-1', null, null, 'hub_ready', 'preparation', 0, 0, 1,
  ]);
  await expect(qualifyPostgres(db, checkpoint)).rejects.toThrow('PG_CHECKPOINT_DRIFT');
  await expect(qualifyPostgres(db, checkpoint)).rejects.toThrow('PG_CHECKPOINT_DRIFT');
});

test('la lecture API confirme le même manifeste et refuse une remise déjà entamée', () => {
  const box = { unit_id: id(1), reference: 'KB-1', status: { key: 'not_started' }, proofs: [] };
  const api = {
    shipment: { id: id(4), reference: 'INT-1', stage: 'hub_ready' },
    hub_units: [{ unit_id: id(1), reference: 'KB-1', state: 'DISPATCHED',
      contents: [{ order_ref: 'KZSJS56', purchase_order_id: checkpoint.po_id, quantity: 1 }] }],
    box_journey: { boxes: [box] },
  };
  expect(() => qualifyApi(api, checkpoint)).not.toThrow();
  expect(() => qualifyApi({ ...api, shipment: { ...api.shipment, id: id(5) } }, checkpoint)).toThrow('API_CHECKPOINT_DRIFT');
  box.proofs.push({ event_type: 'HUB_HANDOVER' });
  expect(() => qualifyApi(api, checkpoint)).toThrow('API_CHECKPOINT_DRIFT');
});

test('le premier scan autorise un seul POST dont le corps correspond exactement', () => {
  const body = { event_type: 'HUB_HANDOVER', qr_code: 'ABCD2345', confirmed: true, proof_ref: 'PREUVE-1' };
  const request = (method, payload) => ({ method: () => method, postDataJSON: () => payload });
  expect(acceptHandoverPost(request('POST', { ...body }), body, false)).toBe(true);
  expect(acceptHandoverPost(request('POST', body), body, true)).toBe(false);
  expect(acceptHandoverPost(request('POST', { ...body, qr_code: 'WRONG' }), body, false)).toBe(false);
  expect(acceptHandoverPost(request('POST', { ...body, extra: true }), body, false)).toBe(false);
  expect(acceptHandoverPost(request('GET', body), body, false)).toBe(false);
});

test('la relecture du scan exige la preuve et l’acteur attestés par PostgreSQL', () => {
  const scan = { actor_id: id(6), proof_ref: 'PREUVE-1' };
  const api = {
    shipment: { id: id(4), reference: 'INT-1', stage: 'hub_ready' },
    hub_units: [{ unit_id: id(1), reference: 'KB-1', state: 'DISPATCHED',
      contents: [{ order_ref: 'KZSJS56', purchase_order_id: checkpoint.po_id, quantity: 1 }] }],
    box_journey: { boxes: [{ unit_id: id(1), reference: 'KB-1', status: { key: 'hub_handed_over' },
      proofs: [{ event_type: 'HUB_HANDOVER', ...scan }] }] },
  };
  expect(() => qualifyApi(api, checkpoint, scan)).not.toThrow();
  expect(() => qualifyApi(api, checkpoint, { ...scan, actor_id: id(7) })).toThrow('API_SCAN_PROOF_DRIFT');
});

test('la transition réclame le scan du bon acteur et refuse un payload de transport différent', async () => {
  const prior = { actor_id: id(6), proof_ref: 'PREUVE-SCAN' };
  const db = { query: jest.fn().mockResolvedValue({ rows: [{ quantity: 1 }] }) };
  await qualifyPostgres(db, checkpoint, prior);
  expect(db.query.mock.calls[0][0]).toContain("c.event_type = 'HUB_HANDOVER' AND c.proof_ref = $10 AND c.actor_id = $11::uuid");
  expect(db.query.mock.calls[0][1].slice(9, 11)).toEqual([prior.proof_ref, prior.actor_id]);
  const body = { to_stage: 'handed_over', forwarder_name: 'Transitaire M01', transport_mode: 'air', proof_ref: 'PREUVE-REMISE' };
  const request = payload => ({ method: () => 'POST', postDataJSON: () => payload });
  expect(acceptHandoverPost(request({ ...body }), body, false)).toBe(true);
  expect(acceptHandoverPost(request({ ...body, transport_mode: 'sea' }), body, false)).toBe(false);
  expect(acceptHandoverPost(request(body), body, true)).toBe(false);
});

test('la prise en charge conserve la remise Hub et exige un acteur transitaire distinct', async () => {
  const handed = { ...checkpoint, stage: 'handed_over' };
  const scan = { actor_id: id(6), proof_ref: 'PREUVE-HUB' };
  const accepted = { actor_id: id(7), proof_ref: 'PREUVE-TRANSITAIRE' };
  const db = { query: jest.fn().mockResolvedValue({ rows: [{ quantity: 1 }] }) };
  await qualifyPostgres(db, handed, scan);
  expect(db.query.mock.calls[0][1].slice(-7)).toEqual([scan.proof_ref, scan.actor_id, 'handed_over', 'shipped', 1, 1, 1]);
  const api = {
    shipment: { id: id(4), reference: 'INT-1', stage: 'handed_over' },
    hub_units: [{ unit_id: id(1), reference: 'KB-1', state: 'DISPATCHED',
      contents: [{ order_ref: 'KZSJS56', purchase_order_id: checkpoint.po_id, quantity: 1 }] }],
    box_journey: { boxes: [{ unit_id: id(1), reference: 'KB-1', status: { key: 'carrier_accepted' },
      proofs: [{ event_type: 'HUB_HANDOVER', ...scan }, { event_type: 'CARRIER_ACCEPTED', ...accepted }] }] },
  };
  expect(() => qualifyApi(api, handed, scan, accepted)).not.toThrow();
  api.box_journey.boxes[0].proofs[1].actor_id = scan.actor_id;
  expect(() => qualifyApi(api, handed, scan, { ...accepted, actor_id: scan.actor_id })).toThrow('API_CARRIER_PROOF_DRIFT');
});


test('la remise M01 respecte le rail effectif canonique et non le choix nullable du client', async () => {
  const db = { query: jest.fn().mockResolvedValue({ rows: [{ quantity: 1, requested_transport_rail: null }] }) };
  await expect(qualifyPostgres(db, checkpoint, null, 'sea')).resolves.toBeUndefined();
  await expect(qualifyPostgres(db, checkpoint, null, 'air')).rejects.toThrow('V44_R4_EFFECTIVE_RAIL_DRIFT');
});

test('continuation maritime M01 : six étapes ordonnées et payloads bornés', () => {
  expect(TRANSPORT_STEPS.map(s => [s.key,s.from,s.to,s.scans])).toEqual([
    ['forwarder-received','handed_over','forwarder_received',2],
    ['tracking','forwarder_received','forwarder_received',2],
    ['carrier-loaded','forwarder_received','forwarder_received',2],
    ['carrier-departed','forwarder_received','forwarder_received',3],
    ['in-transit','forwarder_received','in_transit',4],
    ['arrived','in_transit','arrived',4],
  ]);
  expect(transportBody(TRANSPORT_STEPS[1])).toEqual({
    tracking_reference:'SIM-STAGING-TRK-KZSJS56',container_reference:'SIM-STAGING-CONT-KZSJS56',
    bill_of_lading_ref:'SIM-STAGING-BL-KZSJS56',proof_ref:'SIM-STAGING-R4-KZSJS56-tracking',
  });
  expect(transportBody(TRANSPORT_STEPS[3],'ABCD2345')).toEqual({
    event_type:'CARRIER_DEPARTED',qr_code:'ABCD2345',confirmed:true,container_sealed:true,
    proof_ref:'SIM-STAGING-R4-KZSJS56-carrier-departed',
  });
  expect(() => transportBody(TRANSPORT_STEPS[2],'WRONG')).toThrow('BOX_ALIAS_INVALID');
  expect(() => transportBody({...TRANSPORT_STEPS[3]},'ABCD2345')).toThrow('UNKNOWN_TRANSPORT_STEP');
});
test('le checkpoint aval garde la filiation, le paiement unique et le nombre exact de scans', async () => {
  const db = { query: jest.fn().mockResolvedValue({rows:[{quantity:1,requested_transport_rail:null}]}) };
  await qualifyPostgres(db,{...checkpoint,stage:'arrived'},{proof_ref:'P-HUB',actor_id:id(6)},'sea',4);
  expect(db.query.mock.calls[0][0]).toContain('= $15::int');
  expect(db.query.mock.calls[0][0]).toContain('cash_confirmation_controls');
  expect(db.query.mock.calls[0][1].slice(-5)).toEqual(['arrived','shipped',1,4,1]);
});

test('douane M01 : création sans colis historique, lien, zéro confirmé, mainlevée et transport local distincts', () => {
  expect(CUSTOMS_STEPS.map(s=>[s.key,s.from,s.to,s.role])).toEqual([
    ['customs-create','arrived','arrived','admin'],['customs-link','arrived','arrived','admin'],
    ['customs-amount','arrived','arrived','admin'],['customs-release','arrived','customs_released','admin'],
    ['local-delivery','customs_released','local_delivery','agent_hub'],
  ]);
  expect(customsBody(CUSTOMS_STEPS[0],'2026-12-05')).toEqual({reference:'SIM-STAGING-DOU-KZSJS56',
    shipment_date:'2026-12-05',cif_value_kmf:1000,parcel_refs:[]});
  expect(customsBody(CUSTOMS_STEPS[1])).toEqual({customs_reference:'SIM-STAGING-DOU-KZSJS56',
    proof_ref:'SIM-STAGING-R4-KZSJS56-customs-link'});
  expect(customsBody(CUSTOMS_STEPS[2])).toEqual({amount_kmf:'0',proof_ref:'SIM-STAGING-R4-KZSJS56-customs-amount'});
  expect(customsBody(CUSTOMS_STEPS[3])).toEqual({to_stage:'customs_released',proof_ref:'SIM-STAGING-R4-KZSJS56-customs-release'});
  expect(customsBody(CUSTOMS_STEPS[4])).toEqual({to_stage:'local_delivery',proof_ref:'SIM-STAGING-R4-KZSJS56-local-delivery'});
  expect(()=>customsBody(CUSTOMS_STEPS[0])).toThrow('CUSTOMS_DATE_REQUIRED');
  expect(()=>customsBody({...CUSTOMS_STEPS[4]})).toThrow('UNKNOWN_CUSTOMS_STEP');
});

test('R4 relay snapshot rejects a missing/foreign staff assignment before any API or mutation', async()=>{
  const {snapshot}=require('../../scripts/recette/v44-r4-relay-receipt');
  const db={query:jest.fn().mockResolvedValue({rows:[]})};
  const page={request:{get:jest.fn()}};
  await expect(snapshot(db,page,checkpoint,id(6),false)).rejects.toThrow('V44_R4_RELAY_ORDER_SCOPE_DRIFT');
  expect(page.request.get).not.toHaveBeenCalled();
  expect(db.query.mock.calls[0][0]).toContain("u.relais_id=o.relais_id");
  expect(db.query.mock.calls[0][0]).toContain("cash_confirmation_controls");
});

test('V35 pickup rejects any other order, extra unit or wrong scan count',()=>{
  const {exactOrders}=require('../../scripts/recette/v44-r4-pickup');
  const expected={id:checkpoint.order_id,reference:'KZSJS56',available:1,scanned:0};
  expect(exactOrders([expected],checkpoint,0)).toBe(true);
  expect(exactOrders([{...expected,scanned:1}],checkpoint,1)).toBe(true);
  expect(exactOrders([expected,{...expected,id:id(8)}],checkpoint,0)).toBe(false);
  expect(exactOrders([{...expected,available:2}],checkpoint,0)).toBe(false);
  expect(exactOrders([{...expected,id:id(8)}],checkpoint,0)).toBe(false);
  expect(exactOrders([expected],checkpoint,1)).toBe(false);
});
test('V35 pickup session writes cannot contain additional fields or duplicate requests',async()=>{
  const {exactSessionPost}=require('../../scripts/recette/v44-r4-pickup');
  let handler;
  const blocked=[];
  const request=body=>({method:()=> 'POST',postDataJSON:()=>body,url:()=> 'https://komerce-backend-production.up.railway.app/api/pickup/client-session/open'});
  const route=body=>({request:()=>request(body),continue:jest.fn(),abort:jest.fn()});
  const first=route({credential:'TEST2345'}),duplicate=route({credential:'TEST2345'}),extra=route({credential:'TEST2345',order_id:'other'});
  const page={route:jest.fn(async(_,fn)=>{handler=fn}),unroute:jest.fn(),
    waitForResponse:jest.fn(async()=>({status:()=>200,json:async()=>({sessionId:id(7)})}))};
  await expect(exactSessionPost({page,tail:'/open',body:{credential:'TEST2345'},blocked,
    gesture:async()=>{await handler(first);await handler(duplicate);await handler(extra)}})).rejects.toThrow('HTTP_UNCONFIRMED');
  expect(first.continue).toHaveBeenCalledTimes(1);
  expect(duplicate.abort).toHaveBeenCalledTimes(1);
  expect(extra.abort).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(blocked)).not.toContain('TEST2345');
  expect(page.unroute).toHaveBeenCalledTimes(1);
});

test('R4 cash does not confirm the customer payment again: final declaration, receipt, control are separate',()=>{
 const {payload,STEPS}=require('../../scripts/recette/v44-r4-cash');
 const destination=id(7),fresh={...checkpoint,order_reference:'KNEWM01'};
 expect(STEPS.map(s=>[s.key,s.role,s.state])).toEqual([
  ['cash-declare','agent_relais','AWAITING_PROOF'],['cash-receive','finance','TO_CONTROL'],['cash-control','admin','CLOSED']]);
 expect(payload(STEPS[0],destination,500,fresh)).toEqual({destination_id:destination,declared_currency:'KMF',declared_amount:500,reference:'SIM-STAGING-R4-KNEWM01-CASH'});
 expect(payload(STEPS[1],destination,500,fresh)).toEqual({outcome:'received',received_amount:500,proof_ref:'SIM-STAGING-R4-KNEWM01-CASH-RECEIPT'});
 expect(payload(STEPS[2],destination,500,fresh)).toEqual({controlled_kmf:500});
 expect(()=>payload(STEPS[0],destination,0)).toThrow('PAYLOAD_INVALID');
 expect(()=>payload(STEPS[0],destination,12.345)).toThrow('PAYLOAD_INVALID');
 expect(()=>payload(STEPS[0],'wrong',500)).toThrow('PAYLOAD_INVALID');
});
test('R4 cash refuses a missing confirmed collection before custody reads',async()=>{
 const {cashSnapshot}=require('../../scripts/recette/v44-r4-cash');
 const db={query:jest.fn().mockResolvedValue({rows:[]})};
 await expect(cashSnapshot(db,{...checkpoint,order_reference:'KNEWM01'},id(7),0)).rejects.toThrow('CONFIRMED_CASH_COLLECTION_REQUIRED');
 expect(db.query).toHaveBeenCalledTimes(1);
});

test('R4 logistics and cash are independent, pickup remains a separate physical phase',()=>{
 const {plan,MODES}=require('../../scripts/recette/v44-r4-run-phase');
 const prefix='[staging-op] v44-r4-M01-KZSJS56 ';
 expect(plan(prefix+'logistics')).toEqual(MODES.slice(0,16));
 expect(plan(prefix+'prequalify-cash')).toEqual(['prequalify-cash']);
 expect(plan(prefix+'pickup')).toEqual(['pickup']);
 expect(plan(prefix+'cash')).toEqual(['prequalify-cash','cash-declare','cash-receive','cash-control']);
 expect(plan(prefix+'carrier-departed')).toEqual(['carrier-departed']);
 for(const bad of ['','full','logistics;echo x','pickup\n','scan-handover ','R1','../qualify'])expect(()=>plan(prefix+bad)).toThrow('MODE_INVALID');
 expect(()=>plan('[staging-op] v44-r4-M01-other qualify')).toThrow('TITLE_INVALID');
});
test('R4 workflow rejects wrong runtime, database, order or verdict before accepting a proof',()=>{
 const {validateProof,verdict}=require('../../scripts/recette/v44-r4-run-phase');
 const env={E2E_EXPECTED_DEPLOY_SHA:'a'.repeat(40)};
 const proof={verdict:verdict('tracking'),sha:env.E2E_EXPECTED_DEPLOY_SHA,db_fingerprint:'8acbf99fef010c23eac7d252',order_reference:'KZSJS56',step:'tracking'};
 expect(()=>validateProof(proof,'tracking',env)).not.toThrow();
 for(const wrong of [{sha:'b'.repeat(40)},{db_fingerprint:'other'},{order_reference:'other'},{step:'arrived'},{verdict:'PASS'}])
  expect(()=>validateProof({...proof,...wrong},'tracking',env)).toThrow('PROOF_DRIFT');
});

test('OTP fixture requires explicit owner pickup phase on pinned staging order',()=>{
 const {fixtureAllowed}=require('../../scripts/recette/v44-r4-pickup-credential');
 const env={GITHUB_REPOSITORY:'SamyrFateh/komerce-backend',GITHUB_EVENT_NAME:'issues',GITHUB_ACTOR:'owner',GITHUB_REPOSITORY_OWNER:'owner',GITHUB_RUN_ATTEMPT:'1',R4_ISSUE_TITLE:'[staging-op] v44-r4-M01-KZSJS56 pickup',NODE_ENV:'test',KOMERCE_ENV:'staging',KOMERCE_TARGET_ENV:'staging',EXPECTED_RAILWAY_ENVIRONMENT:'staging',STAGING_BASE_URL:'https://komerce-backend-production.up.railway.app',G6_CANONICAL_ORDER_ID:'7051eb1c-1949-497e-85df-ad5e00b5dbc4',G6_V44_R4_MODE:'pickup'};
 expect(fixtureAllowed(env)).toBe(true);
 for(const patch of [{KOMERCE_ENV:'production'},{GITHUB_ACTOR:'other'},{GITHUB_RUN_ATTEMPT:'2'},{R4_ISSUE_TITLE:'[staging-op] v44-r4-M01-KZSJS56 logistics'},{G6_CANONICAL_ORDER_ID:'other'},{G6_V44_R4_MODE:'qualify'}])expect(fixtureAllowed({...env,...patch})).toBe(false);
});

test('R4 cash qualification has no physical stage or pickup gate',async()=>{
 const {cashSnapshot}=require('../../scripts/recette/v44-r4-cash');
 const db={query:jest.fn().mockResolvedValue({rows:[]})};
 await expect(cashSnapshot(db,{...checkpoint,order_reference:'KNEWM01'},id(7),0)).rejects.toThrow('CONFIRMED_CASH_COLLECTION_REQUIRED');
 expect(db.query.mock.calls[0][0]).toContain("o.payment_status='paid'");
 expect(db.query.mock.calls[0][0]).toContain("q.state='CONFIRMED'");
 expect(db.query.mock.calls[0][0]).not.toMatch(/qty_collected|p\.status|pickup_client_session/);
 expect(db.query).toHaveBeenCalledTimes(1);
});

test('consolidation only accepts three distinct ordered phase run IDs, not shell input',()=>{
 const {parseRuns}=require('../../scripts/recette/v44-r4-consolidate');
 expect(parseRuns('logistics: 123\npickup: 456\ncash: 789')).toEqual({logistics:'123',pickup:'456',cash:'789'});
 for(const body of ['','logistics: 123\npickup: 123\ncash: 789','logistics: 123;ls\npickup: 456\ncash: 789','pickup: 456\nlogistics: 123\ncash: 789'])expect(()=>parseRuns(body)).toThrow('RUN_IDS_INVALID');
});
test('consolidation refuses partial or foreign manifests and mismatched pickup/cash chains',()=>{
 const {manifestProofs,chain}=require('../../scripts/recette/v44-r4-consolidate');
 const {verdict}=require('../../scripts/recette/v44-r4-run-phase');
 const sha='a'.repeat(40),db_fingerprint='8acbf99fef010c23eac7d252';
 const fresh={...checkpoint,order_reference:'KNEWM01'},scope={checkpoint:fresh,db_fingerprint,source_run_id:'123',evidence_sha256:'b'.repeat(64)};
 const p={verdict:verdict('pickup'),sha,db_fingerprint,order_reference:'KNEWM01',checkpoint:fresh};
 const m={schema:'komerce-v44-r4-phase/1',scenario:'M01',market:'KM',order_reference:'KNEWM01',sha,db_fingerprint,source_run_id:scope.source_run_id,evidence_sha256:scope.evidence_sha256,run_id:'456',verdict:'V44_R4_M01_PHASE_PASS_NOT_GLOBAL_CERTIFICATION',production_permitted:false,automatic_retry:false,requested:['pickup'],completed:[{mode:'pickup',verdict:p.verdict,file:'pickup.json'}]};
 const input={manifest:m,proofs:{pickup:p},phase:'pickup',runId:'456',sha,checkpoint:fresh,scope};
 expect(()=>manifestProofs({...input,manifest:{...m,completed:[]}})).toThrow('MANIFEST_DRIFT');
 expect(()=>manifestProofs({...input,manifest:{...m,run_id:'999'}})).toThrow('MANIFEST_DRIFT');
 expect(()=>manifestProofs({...input,proofs:{pickup:{...p,checkpoint:{...fresh,box_id:id(8)}}}})).toThrow('PROOF_DRIFT');
 const actors=[{id:id(6),role:'agent_relais'},{id:id(7),role:'finance'},{id:id(8),role:'admin'}];
 const pre={isolated_cash:true,db_write:false,business_write:false,actors,amount_kmf:500};
 const relay={stage:'relay_received',actor_id:id(6),relay_id:id(5),order_item_id:id(4),receipt:{expected_qty:1,received_qty:1,received_by:id(6),order_item_id:id(4)}};
 const hand={actor_id:id(6),relay_id:id(5),order_status:'collected',collected_units:1,credential_recorded:false,session_id:id(9),session:{status:'CONSUMED',items:[{order_item_id:id(4)}]}};
 const cash=Object.fromEntries(['cash-declare','cash-receive','cash-control'].map((k,i)=>[k,{actor_id:actors[i].id,amount_kmf:500,external_payment_executed:false,order_payment_repeated:false,deposit_ref:'KDP-77',state:['AWAITING_PROOF','TO_CONTROL','CLOSED'][i],balance_kmf:i===2?0:500}]));
 expect(chain({'relay-receipt':relay},{pickup:hand},{...cash,'prequalify-cash':pre}).balance_kmf).toBe(0);
 expect(()=>chain({'relay-receipt':relay},{pickup:{...hand,relay_id:id(1)}},{...cash,'prequalify-cash':pre})).toThrow('RELAY_PICKUP_DRIFT');
 expect(()=>chain({'relay-receipt':relay},{pickup:hand},{...cash,'prequalify-cash':pre,'cash-control':{...cash['cash-control'],balance_kmf:1}})).toThrow('CASH_CHAIN_DRIFT');
});

test('les preuves R4 utilisent la commande fraîche dans chaque contrat', () => {
  const reference = 'KNEWM01';
  const checkpoint = { order_id: id(1), order_reference: reference };
  const tracked = transportBody(TRANSPORT_STEPS.find(step => step.key === 'tracking'), null, reference);
  expect(tracked).toEqual({
    tracking_reference: 'SIM-STAGING-TRK-KNEWM01', container_reference: 'SIM-STAGING-CONT-KNEWM01',
    bill_of_lading_ref: 'SIM-STAGING-BL-KNEWM01', proof_ref: 'SIM-STAGING-R4-KNEWM01-tracking',
  });
  const linked = customsBody(CUSTOMS_STEPS.find(step => step.key === 'customs-link'), '2026-12-06', reference);
  expect(linked).toEqual({
    customs_reference: 'SIM-STAGING-DOU-KNEWM01', proof_ref: 'SIM-STAGING-R4-KNEWM01-customs-link',
  });
  const { exactOrders } = require('../../scripts/recette/v44-r4-pickup');
  expect(exactOrders([{ id: id(1), reference, available: 1, scanned: 0 }], checkpoint, 0)).toBe(true);
  expect(exactOrders([{ id: id(1), reference: 'KZSJS56', available: 1, scanned: 0 }], checkpoint, 0)).toBe(false);
  const { payload, STEPS } = require('../../scripts/recette/v44-r4-cash');
  expect(payload(STEPS[0], id(2), 500, checkpoint).reference).toBe('SIM-STAGING-R4-KNEWM01-CASH');
  expect(payload(STEPS[1], id(2), 500, checkpoint).proof_ref).toBe('SIM-STAGING-R4-KNEWM01-CASH-RECEIPT');
});

test('l’import frais exige le workflow, le propriétaire, le SHA et la tentative exacts', () => {
  const { verifySource } = require('../../scripts/recette/v44-r4-import-fresh-hub');
  const id = '12345', sha = 'a'.repeat(40), owner = 'SamyrFateh';
  const run = { id: 12345, path: '.github/workflows/staging-g6-dynamic-fresh-buyer-cash.yml',
    head_sha: sha, event: 'issues', status: 'completed', conclusion: 'success', run_attempt: 1,
    actor: { login: owner }, repository: { full_name: 'SamyrFateh/komerce-backend' } };
  const art = { id: 42, name: 'g6-dynamic-fresh-buyer-cash-' + id, expired: false,
    digest: 'sha256:' + 'b'.repeat(64), workflow_run: { id: 12345, head_sha: sha } };
  const expected = { id, sha, owner };
  expect(verifySource(run, { artifacts: [art] }, expected)).toBe(art);
  expect(() => verifySource({ ...run, run_attempt: 2 }, { artifacts: [art] }, expected)).toThrow('RUN_DRIFT');
  expect(() => verifySource({ ...run, actor: { login: 'other' } }, { artifacts: [art] }, expected)).toThrow('RUN_DRIFT');
  expect(() => verifySource(run, { artifacts: [art, art] }, expected)).toThrow('ARTIFACT_DRIFT');
  expect(() => verifySource(run, { artifacts: [{ ...art, workflow_run: { id: 12344, head_sha: sha } }] }, expected)).toThrow('ARTIFACT_DRIFT');
});

test('le runner frais interdit la substitution d’un checkpoint ou d’une base',()=>{
 const {plan,validateProof,verdict,FRESH_PREFIX}=require('../../scripts/recette/v44-r4-run-phase');
 const c={...checkpoint,order_id:id(9),order_reference:'KNEWM01'};
 const scope={checkpoint:c,db_fingerprint:'b'.repeat(24)};
 const env={E2E_EXPECTED_DEPLOY_SHA:'a'.repeat(40)};
 const p={verdict:verdict('tracking'),sha:env.E2E_EXPECTED_DEPLOY_SHA,db_fingerprint:scope.db_fingerprint,order_reference:c.order_reference,step:'tracking',checkpoint:c};
 expect(plan(FRESH_PREFIX+'pickup')).toEqual(['pickup']);
 expect(plan(FRESH_PREFIX+'logistics')).toContain('relay-receipt');
 expect(()=>validateProof(p,'tracking',env,scope)).not.toThrow();
 for(const wrong of [{order_reference:'KZSJS56'},{db_fingerprint:'8acbf99fef010c23eac7d252'},{checkpoint:{...c,box_id:id(8)}}])
  expect(()=>validateProof({...p,...wrong},'tracking',env,scope)).toThrow('PROOF_DRIFT');
});
test('la garde OTP fraîche exige l’identité importée exacte',()=>{
 const {fixtureAllowed}=require('../../scripts/recette/v44-r4-pickup-credential');
 const c={...checkpoint,order_id:id(9),po_id:id(8),order_reference:'KNEWM01'};
 const env={GITHUB_REPOSITORY:'SamyrFateh/komerce-backend',GITHUB_EVENT_NAME:'issues',GITHUB_ACTOR:'owner',GITHUB_REPOSITORY_OWNER:'owner',GITHUB_RUN_ATTEMPT:'1',R4_ISSUE_TITLE:'[staging-op] v44-r4-fresh-M01-KM pickup',NODE_ENV:'test',KOMERCE_ENV:'staging',KOMERCE_TARGET_ENV:'staging',EXPECTED_RAILWAY_ENVIRONMENT:'staging',STAGING_BASE_URL:'https://komerce-backend-production.up.railway.app',G6_CANONICAL_ORDER_ID:c.order_id,G6_CANONICAL_PO_ID:c.po_id,G6_CANONICAL_ORDER_REFERENCE:c.order_reference,G6_V44_R4_MODE:'pickup',G6_V44_R4_FRESH_CHECKPOINT:'import.json',GITHUB_SHA:'a'.repeat(40),E2E_EXPECTED_DEPLOY_SHA:'a'.repeat(40)};
 expect(fixtureAllowed(env,c)).toBe(true);
 expect(fixtureAllowed(env,{...c,order_reference:'KZSJS56'})).toBe(false);
 expect(fixtureAllowed({...env,G6_CANONICAL_ORDER_ID:id(1)},c)).toBe(false);
 expect(fixtureAllowed({...env,GITHUB_RUN_ATTEMPT:'2'},c)).toBe(false);
});

test('C1: caisse et consolidation refusent référence absente ou historique',async()=>{
 const {payload,cashSnapshot,STEPS}=require('../../scripts/recette/v44-r4-cash');
 const {manifestProofs}=require('../../scripts/recette/v44-r4-consolidate');
 for(const c of [{...checkpoint,order_reference:undefined},{...checkpoint,order_reference:'KZSJS56'}]){
  const db={query:jest.fn()};
  for(const step of STEPS)expect(()=>payload(step,id(7),500,c)).toThrow('FRESH_REFERENCE_REQUIRED');
  await expect(cashSnapshot(db,c,id(7),0)).rejects.toThrow('FRESH_REFERENCE_REQUIRED');
  expect(db.query).not.toHaveBeenCalled();
  expect(()=>manifestProofs({checkpoint:c,scope:{checkpoint:c}})).toThrow('FRESH_REFERENCE_REQUIRED');
 }
});

test('la préqualification avant commande est propriétaire, staging, tentative unique et SHA exact',()=>{
 const {guard}=require('../../scripts/recette/v44-r4-fresh-prequalification');
 const env={GITHUB_REPOSITORY:'SamyrFateh/komerce-backend',GITHUB_EVENT_NAME:'issues',GITHUB_ACTOR:'owner',GITHUB_REPOSITORY_OWNER:'owner',GITHUB_RUN_ATTEMPT:'1',R4_ISSUE_TITLE:'[staging-op] v44-r4-fresh-M01-KM prequalify',NODE_ENV:'test',KOMERCE_ENV:'staging',KOMERCE_TARGET_ENV:'staging',EXPECTED_RAILWAY_ENVIRONMENT:'staging',STAGING_BASE_URL:'https://komerce-backend-production.up.railway.app',GITHUB_SHA:'a'.repeat(40),E2E_EXPECTED_DEPLOY_SHA:'a'.repeat(40)};
 expect(guard(env)).toBe(true);
 for(const patch of [{GITHUB_ACTOR:'other'},{GITHUB_RUN_ATTEMPT:'2'},{KOMERCE_ENV:'production'},{E2E_EXPECTED_DEPLOY_SHA:'b'.repeat(40)},{R4_ISSUE_TITLE:'[staging-op] v44-r4-fresh-M01-KM logistics'}])expect(guard({...env,...patch})).toBe(false);
});

test('R4 selects only an already authorized marked receipt actor and never grants rights', async ()=>{
 const {selectCashActor,STEPS}=require('../../scripts/recette/v44-r4-cash');
 const finance='00000000-0000-4000-8000-000000000001',operator='00000000-0000-4000-8000-000000000002';
 const env={E2E_FINANCE_EMAIL:'finance@test.invalid',E2E_FINANCE_PASSWORD:'test',
  E2E_MARKET_OPERATOR_EMAIL:'operator@test.invalid',E2E_MARKET_OPERATOR_PASSWORD:'test'};
 const db={query:jest.fn(async(sql,[email])=>{
  expect(sql).toMatch(/JOIN e2e_test_accounts/);
  return {rows:[{id:email===env.E2E_FINANCE_EMAIL?finance:operator}]};
 })};
 const authorize=jest.fn(async(_db,{userId,marketCode,requiredCapability})=>{
  expect(marketCode).toBe('KM');expect(requiredCapability).toBe('cash.custody.receive');
  if(userId===finance)throw Object.assign(Error('no grant'),{code:'MARKET_CAPABILITY_REQUIRED'});
  return {market_id:'KM'};
 });
 expect(await selectCashActor(db,STEPS[1],env,authorize)).toEqual({prefix:'E2E_MARKET_OPERATOR_',role:'market_operator',id:operator});
 expect(authorize).toHaveBeenCalledTimes(2);
 await expect(selectCashActor(db,STEPS[1],env,async()=>{throw Object.assign(Error('no grant'),{code:'MARKET_CAPABILITY_REQUIRED'});})).rejects.toThrow('NO_AUTHORIZED_RECIPE_RECEIVER');
});

test('R4 consolidation accepts cash before or after pickup but never pickup before logistics',()=>{
 const {checkPhaseOrder}=require('../../scripts/recette/v44-r4-consolidate');
 const span=(start,end)=>({created_at:'2026-12-06T'+start+':00Z',updated_at:'2026-12-06T'+end+':00Z'});
 const logistics=span('10:00','10:10'),pickup=span('10:20','10:25');
 for(const cash of [span('09:00','09:05'),span('10:11','10:19'),span('11:00','11:05')])
  expect(()=>checkPhaseOrder([logistics,pickup,cash])).not.toThrow();
 expect(()=>checkPhaseOrder([pickup,logistics,span('11:00','11:05')])).toThrow('RUN_ORDER_DRIFT');
});

test('R4 attests the actual native document after same-document hash navigation',async()=>{
 const {navigateNative}=require('../../scripts/recette/v44-r4-m01-checkpoint');
 const href='https://komerce-backend-production.up.railway.app/admin#shippingMarket=KM&shipment=SIM-STAGING-EXP-KNEWM01';
 const response={status:()=>200,headers:()=>({'x-admin-generation':'v44-r0'})};
 const page={url:()=>href,goto:jest.fn().mockResolvedValue(null),reload:jest.fn().mockResolvedValue(response)};
 expect(await navigateNative(page,href,'V44_R4_NATIVE_TRANSPORT_UNAVAILABLE')).toBe(response);
 expect(page.reload).toHaveBeenCalledTimes(1);
 page.goto.mockResolvedValue(response);
 await navigateNative(page,href,'V44_R4_NATIVE_TRANSPORT_UNAVAILABLE');
 expect(page.reload).toHaveBeenCalledTimes(1);
 page.goto.mockResolvedValue({status:()=>200,headers:()=>({'x-admin-generation':'v43'})});
 await expect(navigateNative(page,href,'V44_R4_NATIVE_TRANSPORT_UNAVAILABLE')).rejects.toThrow('V44_R4_NATIVE_TRANSPORT_UNAVAILABLE');
 page.url=()=>href.replace('/admin','/login.html');
 await expect(navigateNative(page,href,'V44_R4_NATIVE_TRANSPORT_UNAVAILABLE')).rejects.toThrow('URL_DRIFT');
});

test('R4 resume imports only the exact ten-step prefix before customs, never a partial or foreign archive',()=>{
 const {validateResume,MODES,verdict}=require('../../scripts/recette/v44-r4-run-phase');
 const sha='a'.repeat(40),db_fingerprint='8acbf99fef010c23eac7d252';
 const fresh={...checkpoint,order_reference:'KNEWM01'},scope={checkpoint:fresh,db_fingerprint,source_run_id:'47665642481',evidence_sha256:'b'.repeat(64)};
 const modes=MODES.slice(0,10);
 const proofs=Object.fromEntries(modes.map(mode=>[mode,{verdict:verdict(mode),sha,db_fingerprint,order_reference:fresh.order_reference,checkpoint:fresh}]));
 const manifest={schema:'komerce-v44-r4-phase/1',scenario:'M01',market:'KM',order_reference:fresh.order_reference,sha,db_fingerprint,source_run_id:scope.source_run_id,evidence_sha256:scope.evidence_sha256,run_id:'47678281582',verdict:'BLOCKED',production_permitted:false,automatic_retry:false,requested:MODES.slice(0,16),in_progress:'customs-create',failure:{mode:'customs-create',code:'V44_R4_CUSTOMS_NAV_AMBIGUOUS'},completed:modes.map(mode=>({mode,verdict:verdict(mode),file:mode+'.json'}))};
 const env={E2E_EXPECTED_DEPLOY_SHA:sha};
 expect(validateResume(manifest,proofs,env,scope)).toHaveLength(10);
 expect(()=>validateResume({...manifest,completed:manifest.completed.slice(0,9)},proofs,env,scope)).toThrow('RESUME_MANIFEST_DRIFT');
 expect(()=>validateResume({...manifest,failure:{mode:'customs-create',code:'OTHER'}},proofs,env,scope)).toThrow('RESUME_MANIFEST_DRIFT');
 expect(()=>validateResume(manifest,{...proofs,arrived:{...proofs.arrived,order_reference:'OTHER'}},env,scope)).toThrow('PROOF_DRIFT');
});

test('R4 cash resume preserves the declaration and only resumes receipt and control',()=>{
 const {validateResume,verdict}=require('../../scripts/recette/v44-r4-run-phase');
 const sha='a'.repeat(40),db_fingerprint='8acbf99fef010c23eac7d252';
 const fresh={...checkpoint,order_reference:'KNEWM01'},scope={checkpoint:fresh,db_fingerprint,source_run_id:'47665642481',evidence_sha256:'b'.repeat(64)};
 const modes=['prequalify-cash','cash-declare'];
 const proofs=Object.fromEntries(modes.map(mode=>[mode,{verdict:verdict(mode),sha,db_fingerprint,order_reference:fresh.order_reference,checkpoint:fresh}]));
 const manifest={schema:'komerce-v44-r4-phase/1',scenario:'M01',market:'KM',order_reference:fresh.order_reference,sha,db_fingerprint,source_run_id:scope.source_run_id,evidence_sha256:scope.evidence_sha256,run_id:'47680557564',verdict:'BLOCKED',production_permitted:false,automatic_retry:false,requested:[...modes,'cash-receive','cash-control'],in_progress:'cash-receive',failure:{mode:'cash-receive',code:'V44_R4_CASH_DEPOSIT_ROW_AMBIGUOUS'},completed:modes.map(mode=>({mode,verdict:verdict(mode),file:mode+'.json'}))};
 expect(validateResume(manifest,proofs,{E2E_EXPECTED_DEPLOY_SHA:sha},scope)).toHaveLength(2);
 expect(()=>validateResume({...manifest,run_id:'47678281582'},proofs,{E2E_EXPECTED_DEPLOY_SHA:sha},scope)).toThrow('RESUME_MANIFEST_DRIFT');
});

test('pickup reconciliation distinguishes an untouched parcel, an active session and a consumed pickup',()=>{
 const {classifyPickupState}=require('../../scripts/recette/v44-r4-m01-checkpoint');
 const row={order_status:'available',parcel_status:'available',qty_collected:0,collected_scans:0,consumed_items:0,session_items:0,issued_sessions:0,open_sessions:0};
 expect(classifyPickupState(row)).toBe('AVAILABLE_NO_SESSION');
 expect(classifyPickupState({...row,issued_sessions:1})).toBe('AVAILABLE_WITH_SESSION_RECONCILE');
 expect(classifyPickupState({...row,open_sessions:1,session_items:1})).toBe('AVAILABLE_WITH_SESSION_RECONCILE');
 expect(classifyPickupState({...row,order_status:'collected',parcel_status:'collected',qty_collected:1,collected_scans:1,consumed_items:1})).toBe('COLLECTED_DO_NOT_REPLAY');
 expect(classifyPickupState({...row,qty_collected:1})).toBe('INCONSISTENT_DO_NOT_REPLAY');
});

test('R4 selects an independent authorized reviewer, even when the first receiver is the only reviewer',async()=>{
 const {selectCashPair}=require('../../scripts/recette/v44-r4-cash');
 const a=id(1),b=id(2);
 const env={E2E_MARKET_OPERATOR_KM_EMAIL:'a@test.invalid',E2E_MARKET_OPERATOR_KM_PASSWORD:'test',E2E_MARKET_OPERATOR_EMAIL:'b@test.invalid',E2E_MARKET_OPERATOR_PASSWORD:'test'};
 const db={query:jest.fn(async(_sql,[email])=>({rows:[{id:email==='a@test.invalid'?a:b}]}))};
 const authorize=async(_db,{userId,marketCode,requiredCapability})=>{
  expect(marketCode).toBe('KM');
  if(requiredCapability==='finance.act'&&userId!==a)throw Object.assign(Error('no grant'),{code:'MARKET_CAPABILITY_REQUIRED'});
 };
 const pair=await selectCashPair(db,env,authorize);
 expect(pair.receive.id).toBe(b);
 expect(pair.review.id).toBe(a);
 await expect(selectCashPair(db,{E2E_MARKET_OPERATOR_KM_EMAIL:'a@test.invalid',E2E_MARKET_OPERATOR_KM_PASSWORD:'test'},authorize)).rejects.toThrow('NO_INDEPENDENT_AUTHORIZED_PAIR');
});

test('pickup failure diagnostics never include raw credential or browser error',()=>{
 const {safePickupError}=require('../../scripts/recette/v44-r4-m01-checkpoint');
 expect(safePickupError('timeout with secret ABCD2345',false)).toBe('V44_R4_PICKUP_BEFORE_CREDENTIAL_RECONCILE');
 expect(safePickupError('timeout with secret ABCD2345',true)).toBe('V44_R4_PICKUP_AFTER_CREDENTIAL_RECONCILE');
 expect(safePickupError('V44_R4_PICKUP_CREDENTIAL_STAGE_OTP_VERIFY',false)).toBe('V44_R4_PICKUP_CREDENTIAL_STAGE_OTP_VERIFY');
 expect(safePickupError('V44_R4_RELAY_ORDER_SCOPE_DRIFT',false)).toBe('V44_R4_PICKUP_RELAY_SNAPSHOT_ORDER_SCOPE_DRIFT');
});

test('R4 buyer reaches the exact withdrawal card through the real desktop navigation without reload',async()=>{
 const {openWithdrawalScreen}=require('../../scripts/recette/v44-r4-pickup-credential');
 const nav={count:jest.fn().mockResolvedValue(1),waitFor:jest.fn().mockResolvedValue(undefined)};
 const card={count:jest.fn().mockResolvedValue(1),waitFor:jest.fn().mockResolvedValue(undefined)};
 const page={locator:jest.fn().mockReturnValueOnce(nav).mockReturnValueOnce(card),goto:jest.fn()};
 const click=jest.fn().mockResolvedValue(undefined);
 await openWithdrawalScreen(page,id(1),click);
 expect(page.locator.mock.calls).toEqual([
  ['.k-header-actions .k-header-nav-btn[data-tab="track"]'],
  ['#k-track-view [data-withdrawal-relay="'+id(1)+'"]']
 ]);
 expect(click).toHaveBeenCalledWith(null,nav);
 expect(card.waitFor).toHaveBeenCalledWith({state:'visible',timeout:25000});
 expect(page.goto).not.toHaveBeenCalled();
 nav.count.mockResolvedValue(2);page.locator.mockReturnValueOnce(nav);
 await expect(openWithdrawalScreen(page,id(1),click)).rejects.toThrow('WITHDRAWAL_NAV_AMBIGUOUS');
 expect(click).toHaveBeenCalledTimes(1);
});

test('R4 first withdrawal does not wait for a nonexistent old code and clicks exactly once',async()=>{
 const {firstWithdrawalCredential}=require('../../scripts/recette/v44-r4-pickup-credential');
 const response={status:()=>201};
 const codeEl={count:jest.fn().mockResolvedValue(0),waitFor:jest.fn().mockResolvedValue(undefined),getAttribute:jest.fn().mockResolvedValue('ABCDEFGH')};
 const button={count:jest.fn().mockResolvedValue(1),waitFor:jest.fn().mockResolvedValue(undefined),isEnabled:jest.fn().mockResolvedValue(true),click:jest.fn().mockResolvedValue(undefined)};
 const qr={waitFor:jest.fn().mockResolvedValue(undefined)};
 const card={count:jest.fn().mockResolvedValue(1),locator:jest.fn(s=>({'[data-withdrawal-code]':codeEl,'button.k-withdrawal-action':button,'img.k-withdrawal-qr':qr})[s])};
 const page={locator:jest.fn().mockReturnValue(card),waitForResponse:jest.fn().mockResolvedValue(response)};
 await expect(firstWithdrawalCredential(page,id(1))).resolves.toEqual({response,code:'ABCDEFGH'});
 expect(button.click).toHaveBeenCalledTimes(1);
 expect(codeEl.getAttribute).toHaveBeenCalledTimes(1);
 expect(button.click.mock.invocationCallOrder[0]).toBeLessThan(codeEl.getAttribute.mock.invocationCallOrder[0]);
 codeEl.count.mockResolvedValue(1);
 await expect(firstWithdrawalCredential(page,id(1))).rejects.toThrow('WITHDRAWAL_FIRST_ISSUE_REQUIRED');
 expect(button.click).toHaveBeenCalledTimes(1);
 codeEl.count.mockResolvedValue(0);page.waitForResponse.mockRejectedValueOnce(Error('timeout'));
 await expect(firstWithdrawalCredential(page,id(1))).rejects.toThrow('WITHDRAWAL_POST_NOT_OBSERVED_RECONCILE');
 expect(button.click).toHaveBeenCalledTimes(2);
 page.waitForResponse.mockResolvedValueOnce({status:()=>200});
 await expect(firstWithdrawalCredential(page,id(1))).rejects.toThrow('WITHDRAWAL_POST_REJECTED_RECONCILE');
 expect(button.click).toHaveBeenCalledTimes(3);
});

test('R4 recovery is owner-selected, pinned to the failed M01 and refuses any opened or scanned session',()=>{
 const {recoveryAllowed,recoverableSession,recoverablePhysical}=require('../../scripts/recette/v44-r4-pickup-credential');
 const env={R4_ISSUE_TITLE:'[staging-op] v44-r4-fresh-M01-KM pickup-recover',G6_V44_R4_FRESH_SOURCE_RUN:'47665642481'};
 expect(recoveryAllowed(env,{order_reference:'KYJGM48'})).toBe(true);
 expect(recoveryAllowed(env,{order_reference:'KOTHER1'})).toBe(false);
 expect(recoveryAllowed({...env,G6_V44_R4_FRESH_SOURCE_RUN:'12345'},{order_reference:'KYJGM48'})).toBe(false);
 expect(require('../../scripts/recette/v44-r4-run-phase').plan(env.R4_ISSUE_TITLE)).toEqual(['pickup']);
 const session={status:'ISSUED',never_opened:true,never_closed:true,attempts:0,items:0,from_failed_run:true};
 expect(recoverableSession([session])).toBe(true);
 for(const patch of [{status:'OPEN'},{never_opened:false},{never_closed:false},{attempts:1},{items:1},{from_failed_run:false}])expect(recoverableSession([{...session,...patch}])).toBe(false);
 expect(recoverableSession([])).toBe(false);
 expect(recoverableSession([session,session])).toBe(false);
 const physical={order_status:'available',parcel_status:'available',qty_collected:0,collected_scans:0,consumed_items:0,session_items:0,issued_sessions:1,open_sessions:0};
 expect(recoverablePhysical(physical)).toBe(true);
 for(const patch of [{qty_collected:1},{collected_scans:1},{session_items:1},{open_sessions:1},{issued_sessions:2}])expect(recoverablePhysical({...physical,...patch})).toBe(false);
});

test('R4 multi-SHA consolidation accepts only the three pinned successful archive identities for M01 KYJGM48',()=>{
 const {archiveSpec}=require('../../scripts/recette/v44-r4-consolidate');
 const sha='1df3fa28d3a581d1619a1e23e2f8f5a3aec09887',scope={source_run_id:'47665642481',checkpoint:{order_reference:'KYJGM48'}};
 expect(archiveSpec('logistics','47679229397',sha,scope)).toMatchObject({head:'cbfcece28df791baa0ad0a16be9a4b6a535344ee',artifact:16000660844});
 expect(archiveSpec('pickup','47686281602',sha,scope)).toMatchObject({head:'760bdb5198901561d7459d1b4de9be82b5a62e03',artifact:16002658393});
 expect(archiveSpec('cash','47681972160',sha,scope)).toMatchObject({head:'f3c6063ca13be831e32ed1115b6d5e9069f7aa93',artifact:16001196745});
 expect(()=>archiveSpec('pickup','47684706533',sha,scope)).toThrow('ARCHIVED_SCOPE_DRIFT');
 expect(()=>archiveSpec('cash','47681972160','b'.repeat(40),scope)).toThrow('ARCHIVED_SCOPE_DRIFT');
 expect(()=>archiveSpec('cash','47681972160',sha,{...scope,checkpoint:{order_reference:'KOTHER1'}})).toThrow('ARCHIVED_SCOPE_DRIFT');
 expect(archiveSpec('pickup','47686281602',sha,{source_run_id:'other'})).toBeNull();
});

 test('R4 restores only the authenticated missing staging envelope for K2O7M8Q',()=>{
 const {normalizeNewHubArchive}=require('../../scripts/recette/v44-r4-import-fresh-hub');
 const sha='9dfe8ef9fc12162592caa8dd19fdcbe334b62f74', run_id='47688294388', db_fingerprint='8acbf99fef010c23eac7d252', evidence_sha256='83402cef70b679d2d6a54302e3c70c24f42a4cd20a181d25f203d1447fb4abe5';
 const fresh={...checkpoint,order_id:'0ba599e8-a28e-4b25-a314-7c474a443b59',po_id:'42195748-82a1-4d1f-a859-18ee926af13d',order_reference:'K2O7M8Q'};
 const record={scenario_id:'M01',market:'KM',stage_id:'HUB_SHIPMENT',verdict:'PASS',production_permitted:false,attestation_origin:'INDEPENDENT_CHROMIUM_POSTGRESQL',staging_sha:sha,source_run_id:run_id,db_fingerprint,evidence_sha256,order_id:fresh.order_id,order_reference:fresh.order_reference,r4_checkpoint:{...fresh,po_id:undefined}};
 const original={sha,db_fingerprint,order_id:fresh.order_id,reference:fresh.order_reference,po_id:fresh.po_id,provenance:'SIMULATED / STAGING ONLY',external_supplier_calls:0,external_payment_executed:false,ui_generation:'v44-r0',verdict:'G6_V44_R1_HUB_DEPARTURE_CHROMIUM_PG_PASS_NOT_HANDED_OVER'};
 const params={id:run_id,sha,artifact:{id:16003947557,digest:'sha256:77e881039a118128ba063fe8147d3d7dacfa6cebff33d22c7d726f19146ecf01'},departureHash:evidence_sha256};
 expect(()=>checkpointFromFreshHub(record,{sha,run_id,db_fingerprint,evidence_sha256})).toThrow('FRESH_HUB_CHECKPOINT_INVALID');
 const repaired=normalizeNewHubArchive(record,original,params);
 expect(record.environment).toBeUndefined();
 expect(checkpointFromFreshHub(repaired,{sha,run_id,db_fingerprint,evidence_sha256})).toEqual(fresh);
 expect(record.r4_checkpoint.po_id).toBeUndefined();
 expect(()=>normalizeNewHubArchive({...record,r4_checkpoint:{...record.r4_checkpoint,po_id:id(6)}},original,params)).toThrow('NEW_HUB_ENVELOPE_DRIFT');
 expect(()=>normalizeNewHubArchive({...record,environment:'production'},original,params)).toThrow('NEW_HUB_ENVELOPE_DRIFT');
 expect(()=>normalizeNewHubArchive(record,{...original,po_id:id(6)},params)).toThrow('NEW_HUB_ENVELOPE_DRIFT');
 expect(()=>normalizeNewHubArchive(record,original,{...params,artifact:{...params.artifact,digest:'sha256:'+'d'.repeat(64)}})).toThrow('NEW_HUB_ENVELOPE_DRIFT');
 expect(normalizeNewHubArchive(record,original,{...params,id:'99999'})).toBe(record);
 });

 test('cash reconciliation preserves previous movements and only closes the exact M01 amount',()=>{
 const {reconcileMovements,verifyHolding}=require('../../scripts/recette/v44-r4-cash');
 const collection={id:id(1),amount_kmf:'500.00',collected_by:id(5)},deposit={id:id(2)},receipts=[{id:id(3)},{id:id(4)}];
 const history=[{source:'COLLECTION',ref_id:id(6),deposit_id:null,delta_kmf:'900.00'},{source:'FINAL_CLOSURE',ref_id:id(7),deposit_id:id(8),delta_kmf:'-300.00'}];
 const own={source:'COLLECTION',ref_id:collection.id,deposit_id:null,delta_kmf:'500.00'},close={source:'FINAL_CLOSURE',ref_id:receipts[1].id,deposit_id:deposit.id,delta_kmf:'-500.00'};
 const pre=reconcileMovements([...history,own],collection,null,[],0),post=reconcileMovements([...history,own,close],collection,deposit,receipts,3);
 expect(pre).toMatchObject({baseline_kmf:600,balance_kmf:1100,history_count:2,own_balance_kmf:500});
 expect(post).toMatchObject({baseline_kmf:600,balance_kmf:600,history_count:2,own_balance_kmf:0,history_sha256:pre.history_sha256});
 expect(()=>reconcileMovements([...history,own,own],collection,null,[],0)).toThrow('DUPLICATE_MOVEMENT');
 expect(()=>reconcileMovements([...history,own,{...close,delta_kmf:'-499.00'}],collection,deposit,receipts,3)).toThrow('OWN_CASH_MOVEMENT_DRIFT');
 expect(()=>reconcileMovements([...history,own,close,{...close,ref_id:id(9)}],collection,deposit,receipts,3)).toThrow('OWN_CASH_MOVEMENT_DRIFT');
 const workspace={scope:{relay_scoped:true},summary:{held_kmf:1100},custody:{holders:[{holder_id:collection.collected_by,balance_kmf:1100}]}};
 expect(()=>verifyHolding(workspace,{collection,balance:1100})).not.toThrow();
 expect(()=>verifyHolding(workspace,{collection,balance:500})).toThrow('HOLDING_API_PG_DRIFT');
 });
 test('K2O7M8Q consolidation pins only authenticated prior logistics and pickup runs',()=>{
 const {archiveSpec}=require('../../scripts/recette/v44-r4-consolidate');
 const sha='9dfe8ef9fc12162592caa8dd19fdcbe334b62f74',scope={source_run_id:'47688294388',checkpoint:{order_reference:'K2O7M8Q'}};
 expect(archiveSpec('logistics','47694456014',sha,scope)).toMatchObject({artifact:16006865740});
 expect(archiveSpec('pickup','47695837891',sha,scope)).toMatchObject({artifact:16007116243});
 expect(()=>archiveSpec('pickup','47686281602',sha,scope)).toThrow('ARCHIVED_SCOPE_DRIFT');
 });

test('Golden M06: exact three unit transport and pickup, never a partial or foreign population',async()=>{
 const {goldenQuantity}=require('../../scripts/recette/v44-r1-browser-controls');
 const {exactOrders}=require('../../scripts/recette/v44-r4-pickup');
 const {classifyPickupState}=require('../../scripts/recette/v44-r4-m01-checkpoint');
 const c={...checkpoint,scenario_id:'M06',quantity:3,order_reference:'KTEST06'};
 expect(goldenQuantity(c)).toBe(3);
 expect(()=>goldenQuantity({...c,quantity:1})).toThrow('GOLDEN_QUANTITY_SCOPE');
 expect(()=>goldenQuantity({...c,scenario_id:'N01'})).toThrow('GOLDEN_QUANTITY_SCOPE');
 const row={quantity:1,requested_transport_rail:null};
 const db={query:jest.fn().mockResolvedValueOnce({rows:[row,row,row]}).mockResolvedValueOnce({rows:[row,row]})};
 await expect(qualifyPostgres(db,c)).resolves.toBeUndefined();
 expect(db.query.mock.calls[0][1].at(-1)).toBe(3);
 await expect(qualifyPostgres(db,c)).rejects.toThrow('PG_CHECKPOINT_DRIFT');
 const order={id:c.order_id,reference:c.order_reference,available:3,scanned:2};
 expect(exactOrders([order],c,2)).toBe(true);
 expect(exactOrders([order],c,3)).toBe(false);
 const state={order_status:'collected',parcel_status:'collected',qty_collected:3,collected_scans:1,consumed_items:3};
 expect(classifyPickupState(state,3)).toBe('COLLECTED_DO_NOT_REPLAY');
 expect(classifyPickupState({...state,consumed_items:2},3)).toBe('INCONSISTENT_DO_NOT_REPLAY');
});

test('M06 native departure checkpoint binds scenario and quantity to immutable proof',()=>{
 const fresh={...checkpoint,order_id:id(5),po_id:id(6),order_reference:'KTEST06',scenario_id:'M06',quantity:3};
 const expected={scenario_id:'M06',sha:'a'.repeat(40),db_fingerprint:'b'.repeat(24),run_id:'12345',evidence_sha256:'c'.repeat(64)};
 const record={scenario_id:'M06',market:'KM',environment:'staging',stage_id:'HUB_SHIPMENT',verdict:'PASS',
 production_permitted:false,attestation_origin:'INDEPENDENT_CHROMIUM_POSTGRESQL',staging_sha:expected.sha,
 db_fingerprint:expected.db_fingerprint,source_run_id:expected.run_id,evidence_sha256:expected.evidence_sha256,
 order_id:fresh.order_id,order_reference:fresh.order_reference,r4_checkpoint:fresh};
 expect(checkpointFromFreshHub(record,expected)).toBe(fresh);
 expect(()=>checkpointFromFreshHub({...record,r4_checkpoint:{...fresh,quantity:1}},expected)).toThrow('FRESH_HUB_CHECKPOINT_INVALID');
 expect(()=>checkpointFromFreshHub(record,{...expected,scenario_id:'M01'})).toThrow('FRESH_HUB_CHECKPOINT_INVALID');
});
