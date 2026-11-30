/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {graphFor,scenarioProfile,STAGE_IDS}=require('../../scripts/recette/canonical/stage-registry');
const {buyerParams,basketLines}=require('../../scripts/recette/canonical/scenario-profile');
const N=require('../../scripts/recette/canonical/negative-scenarios');
const {humanDoubleClickOnce}=require('../../scripts/recette/canonical/actors/human-gestures');
const {validateStageModuleSources,validateChromiumScriptSources}=require('../../scripts/recette/canonical/chromium-policy');
const ROOT=path.resolve(__dirname,'../..');
const read=p=>fs.readFileSync(path.join(ROOT,p),'utf8');
const U1='11111111-1111-4111-8111-111111111111',U2='22222222-2222-4222-8222-222222222222';
describe('G6-G4A scénarios négatifs N07, N09, N04, N33',()=>{
 it('séquences enregistrées dans stage-registry, M01 inchangé',()=>{
  expect(graphFor('N07').order).toEqual(['BUYER','N07_NO_DOUBLE_EFFECT']);
  expect(graphFor('N09').order).toEqual(['BUYER','N09_REMISE_REFUSED','N09_NOT_COLLECTED_ORACLE']);
  expect(graphFor('N04').order).toEqual(['N04_QTY_OVER_STOCK','N04_NO_EFFECT_ORACLE']);
  expect(graphFor('N33').order).toEqual(['BUYER','N33_SKU_ORACLE']);
  expect(graphFor('N09').order).not.toContain('RELAY_CASH');
  expect(graphFor('M01').order).toEqual(STAGE_IDS);
  expect(()=>scenarioProfile('N99')).toThrow('G6_UNSUPPORTED_SCENARIO');
 });
 it('paramètres : N07 = produit Golden, N33 = 2 SKU liés, M01 intact',()=>{
  expect(buyerParams({G6_CANONICAL_SCENARIO:'N07',G6_TARGET_MARKET:'CM'})).toMatchObject({scenario:'N07',product_ref:'KPR-000165',expected_price:7987,fulfillment:null});
  expect(buyerParams({G6_CANONICAL_SCENARIO:'M01',G6_TARGET_MARKET:'CM'}).scenario).toBe('M01');
  expect(()=>buyerParams({G6_CANONICAL_SCENARIO:'N33'})).toThrow('G6_N33_VARIANTS_NOT_BOUND');
  const v={product_ref:'KPR-000777',price:1000,skus:[{sku_id:U1,variant_combo:{couleur:'Noir'}},{sku_id:U2,variant_combo:{couleur:'Blanc'}}]};
  const p=buyerParams({G6_CANONICAL_SCENARIO:'N33',G6_TARGET_MARKET:'KM',G6_N33_VARIANTS:JSON.stringify(v)});
  expect(p.expected_price).toBe(2000);
  expect(basketLines(p).map(l=>l.sku_id)).toEqual([U1,U2]);
  v.skus[1].sku_id=U1;
  expect(()=>buyerParams({G6_CANONICAL_SCENARIO:'N33',G6_N33_VARIANTS:JSON.stringify(v)})).toThrow('G6_N33_VARIANTS_NOT_BOUND');
  expect(buyerParams({G6_CANONICAL_SCENARIO:'N04',G6_TARGET_MARKET:'KM',G6_BUYER_PRODUCT_REF:'KPR-000321',G6_BUYER_EXPECTED_PRICE:'5990'}).fulfillment).toBe('LOCAL_STOCK');
 });
 it('pickTwoSkus : deux combinaisons distinctes sinon null',()=>{
  expect(N.pickTwoSkus([{sku_id:U1,variant_combo:{a:1,b:2}},{sku_id:U2,variant_combo:{b:2,a:1}}])).toBeNull();
  expect(N.pickTwoSkus([{sku_id:U1,variant_combo:{a:1}},{sku_id:U2,variant_combo:{a:2}}])).toHaveLength(2);
  expect(N.pickTwoSkus([{sku_id:U1,variant_combo:null},{sku_id:U2,variant_combo:{}}])).toBeNull();
  expect(N.pickTwoSkus(null)).toBeNull();
 });
 it('sonde multi-SKU : lecture seule, verdict PREREQ_MISSING_MULTI_SKU sans produit',async()=>{
  expect(N.MULTI_SKU_SQL).not.toMatch(/\b(INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP)\b/i);
  await expect(N.resolveMultiSku({query:async()=>({rows:[]})},'KM')).rejects.toThrow('PREREQ_MISSING_MULTI_SKU_KM');
  const r=await N.resolveMultiSku({query:async()=>({rows:[{id:'p',product_ref:'KPR-000777',amount:'1000',skus:[{sku_id:U1,variant_combo:{c:'A'}},{sku_id:U2,variant_combo:{c:'B'}}]}]})},'KM');
  expect(r).toMatchObject({product_ref:'KPR-000777',price:1000});
  expect(read('scripts/recette/g6-prereq-probe.js')).toMatch(/PREREQ_MISSING_MULTI_SKU/);
 });
 it('verdicts SCREEN_MISSING / PRODUCT_GAP explicites',()=>{
  expect(N.classifyNegative('N07','x G6_N07_PRODUCT_GAP_DOUBLE_ORDER_2')).toBe('PRODUCT_GAP');
  expect(N.classifyNegative('N09','G6_N09_SCREEN_MISSING_NO_REFUSAL_OBSERVED')).toBe('SCREEN_MISSING');
  expect(N.classifyNegative('N33','PREREQ_MISSING_MULTI_SKU_KM')).toBe('PREREQ_MISSING_MULTI_SKU');
  expect(N.classifyNegative('N04','autre erreur')).toBeNull();
 });
 it("l'exception du double clic est réservée à N07",async()=>{
  await expect(humanDoubleClickOnce(null,{},{allowedFor:'N07',scenario:'M01'})).rejects.toThrow('G6_DOUBLE_CLICK_EXCEPTION_N07_ONLY');
  await expect(humanDoubleClickOnce(null,{},{scenario:'N07'})).rejects.toThrow('G6_DOUBLE_CLICK_EXCEPTION_N07_ONLY');
  expect(read('scripts/recette/g6-p2-buyer-order-real-chromium.js')).toMatch(/humanDoubleClickOnce\(null,confirm,\{allowedFor:'N07'\}\)/);
 });
 it('politique Chromium globale inchangée et valide pour les nouveaux fichiers',()=>{
  expect(validateStageModuleSources()).toBe(STAGE_IDS.length);
  expect(validateChromiumScriptSources()).toBeGreaterThan(0);
  expect(read('scripts/recette/canonical/chromium-policy.js')).toMatch(/RAW_GESTURE=/);
 });
 it('oracle N09 refuse un collected, une consommation de stock ou un cash',async()=>{
  const row=o=>({query:async sql=>/parcel_items/.test(sql)?{rows:[{n:0}]}:{rows:[{id:'o',user_id:'u',status:'pending',payment_status:'pending',display_total_amount:1,lines:1,qty:1,cash_count:0,control_count:0,allocations:1,consumed_allocations:0,purchase_lines:0,collected_scans:0,parcels:0,...o}]}});
  await expect(N.oracleN09(row({}),{orderId:'o'})).resolves.toMatchObject({collected_scans:0});
  await expect(N.oracleN09(row({status:'collected'}),{orderId:'o'})).rejects.toThrow('G6_N09_PRODUCT_GAP_COLLECTED');
  await expect(N.oracleN09(row({consumed_allocations:1}),{orderId:'o'})).rejects.toThrow('G6_N09_PRODUCT_GAP_STOCK_CONSUMED');
  await expect(N.oracleN09(row({cash_count:1}),{orderId:'o'})).rejects.toThrow('G6_N09_PRODUCT_GAP_CASH_EFFECT');
 });
 it('N04 : clics répétés sur Ajouter (fiche sans champ quantité, stepper recouvert) ; N09 : session de retrait V35 refusée pour la commande impayée',()=>{
  const b=read('scripts/recette/g6-p2-buyer-order-real-chromium.js'),n=read('scripts/recette/g6-negative-n09-remise-chromium.js');
  expect(b).toMatch(/PDP_ADD_CAPPED/);expect(b).toMatch(/CHECKOUT_PREVIEW_REFUSED/);expect(b).toMatch(/G6_N04_SCREEN_MISSING_CHECKOUT_/);expect(b).not.toMatch(/humanClick\(null,page\.locator\('#k-qty-plus'\)\)/);
  expect(n).toMatch(/ORDER_REFERENCE/);expect(n).toMatch(/CLIENT_CREDENTIAL_REFUSED_/);expect(n).toMatch(/RELAY_SESSION_REFUSED_/);expect(n).toMatch(/G6_N09_PRODUCT_GAP_SESSION_OPENED_FOR_UNPAID_ORDER/);expect(n).not.toMatch(/api\/scans\/collect/);
 });
 it('workflow : titres N07/N09/N04/N33 pour KM, CM et CG',()=>{
  const wf=read('.github/workflows/staging-g6-dynamic-fresh-buyer-cash.yml');
  for(const id of ['N07','N09','N04','N33'])for(const m of ['KM','CM','CG'])
   expect(wf).toContain("'[staging-op] g6-dynamic-fresh-full-"+id+'-'+m+"'");
 });
});
describe('G6-G4B N23 (tentatives de retrait) et N24 (deux remises simultanées)',()=>{
 const chain=['BUYER','RELAY_CASH','LOCAL_RELAY_AVAILABLE'];
 it('séquences : parcours M02 jusqu\'à disponible puis geste et oracle ; M02 inchangé',()=>{
  expect(graphFor('N23').order).toEqual([...chain,'N23_WITHDRAWAL_ATTEMPTS','N23_SECURITY_ORACLE']);
  expect(graphFor('N24').order).toEqual([...chain,'N24_PARALLEL_HANDOFF','N24_SINGLE_HANDOFF_ORACLE']);
  expect(graphFor('M02').order).toEqual([...chain,'LOCAL_CLIENT_PICKUP']);
  expect(validateStageModuleSources()).toBeGreaterThan(0);
 });
 it('paramètres acheteur : produit LOCAL_STOCK lié comme M02',()=>{
  const e={G6_CANONICAL_SCENARIO:'N23',G6_TARGET_MARKET:'KM',G6_BUYER_PRODUCT_REF:'KPR-000321',G6_BUYER_EXPECTED_PRICE:'1500'};
  expect(buyerParams(e)).toMatchObject({scenario:'N23',fulfillment:'LOCAL_STOCK',expected_price:1500});
  expect(buyerParams({...e,G6_CANONICAL_SCENARIO:'N24'}).scenario).toBe('N24');
  expect(N.isNegative('N23')&&N.isNegative('N24')).toBe(true);
 });
 const mk=rows=>{let i=0;return {query:async()=>({rows:[rows[i++]]})}};
 const order={id:'o',user_id:'u',status:'available',payment_status:'paid',display_total_amount:1,lines:1,qty:1,cash_count:1,control_count:1,allocations:1,consumed_allocations:0,purchase_lines:0,collected_scans:0,parcels:1};
 it('oracle N23 : aucune remise, code vivant, compteur de sécurité >= seuil',async()=>{
  const ok=()=>mk([order,{n:0},{code_alive:true,attempts:0},{n:7}]);
  await expect(N.oracleN23(ok(),{orderId:'o',agentId:'a',minFailures:5})).resolves.toMatchObject({collected_scans:0,security_failures_15min:7});
  await expect(N.oracleN23(mk([{...order,status:'collected'},{n:0}]),{orderId:'o',agentId:'a',minFailures:5})).rejects.toThrow('G6_N23_PRODUCT_GAP_HANDOFF_DESPITE_BAD_CODES');
  await expect(N.oracleN23(mk([order,{n:0},{code_alive:false}]),{orderId:'o',agentId:'a',minFailures:5})).rejects.toThrow('G6_N23_PRODUCT_GAP_CODE_CONSUMED');
  await expect(N.oracleN23(mk([order,{n:0},{code_alive:true},{n:2}]),{orderId:'o',agentId:'a',minFailures:5})).rejects.toThrow('G6_N23_PRODUCT_GAP_SECURITY_COUNTER_BELOW_2');
 });
 it('oracle N24 : une seule attestation de remise',async()=>{
  const done={...order,status:'collected'};
  await expect(N.oracleN24(mk([done,{scans:1,code_scans:1},{got:1,want:1}]),{orderId:'o'})).resolves.toMatchObject({collected_scans:1});
  await expect(N.oracleN24(mk([done,{scans:2,code_scans:2}]),{orderId:'o'})).rejects.toThrow('G6_N24_PRODUCT_GAP_HANDOFF_ATTESTATIONS_2');
  await expect(N.oracleN24(mk([done,{scans:1,code_scans:1},{got:2,want:1}]),{orderId:'o'})).rejects.toThrow('G6_N24_PRODUCT_GAP_QTY_COLLECTED');
 });
 it('script : garde de corps normalisé, 4 chiffres, force brute au-delà du seuil, deux onglets, verdict par statuts HTTP',()=>{
  const s=read('scripts/recette/g6-negative-n23-n24-chromium.js');
  // V35 : N23/N24 jouent la session de retrait (QR/code client x relais) ; plus de comptoir /api/scans/collect dans ces scénarios.
  expect(s).toMatch(/WRONG_ARTICLE_SCAN/);expect(s).toMatch(/G6_N23_PRODUCT_GAP_WRONG_ARTICLE_CANCELLED_SESSION/);
  expect(s).toMatch(/OLD_CREDENTIAL/);expect(s).toMatch(/LAST4_ONLY/);expect(s).toMatch(/BRUTE_FORCE_/);expect(s).toMatch(/RIGHT_CREDENTIAL_WHILE_LOCKED/);
  expect(s).toMatch(/ctx\.newPage\(\)/);expect(s).not.toMatch(/screenshot/);
  expect(s).toMatch(/G6_N24_PRODUCT_GAP_HTTP_/);expect(s).toMatch(/silent_refusals/);expect(s).toMatch(/steps_reached/);
  expect(s).toMatch(/SINGLE_CONFIRMED/);expect(s).toMatch(/client-session\\\/open/);
 });
 it('workflow : titres N23/N24 pour KM, CM et CG',()=>{
  const wf=read('.github/workflows/staging-g6-dynamic-fresh-buyer-cash.yml');
  for(const id of ['N23','N24'])for(const m of ['KM','CM','CG'])
   expect(wf).toContain("'[staging-op] g6-dynamic-fresh-full-"+id+'-'+m+"'");
 });
});
describe('G6-G4B N21 (agent d\'un autre relais) et N22 (relais A/B)',()=>{
 const chain=['BUYER','RELAY_CASH','LOCAL_RELAY_AVAILABLE'];
 it('séquences et classification des prérequis',()=>{
  expect(graphFor('N21').order).toEqual([...chain,'N21_CROSS_RELAY_ATTEMPTS','N21_CROSS_RELAY_ORACLE']);
  expect(graphFor('N22').order).toEqual([...chain,'N22_TWO_RELAYS_ATTEMPTS','N22_TWO_RELAYS_ORACLE']);
  expect(N.classifyNegative('N21','PREREQ_MISSING_SECOND_RELAY_KM')).toBe('PREREQ_MISSING_SECOND_RELAY');
  expect(N.classifyNegative('N22','G6_N22_PREREQ_MISSING_ORDER_AT_RELAY_B')).toBe('PREREQ_MISSING_ORDER_AT_RELAY_B');
  expect(N.classifyNegative('N22','G6_N22_PRODUCT_GAP_READ_order_by_ref')).toBe('PRODUCT_GAP');
  expect(N.classifyNegative('N32','G6_N32_PREREQ_MISSING_RESTRICTED_HUB_DELEGATION_OR_FOREIGN_PO')).toBe('PREREQ_MISSING_RESTRICTED_HUB_DELEGATION_OR_FOREIGN_PO');
  expect(read('scripts/recette/g6-negative-n28-n32-chromium.js')).toContain("throw Error('G6_N32_PREREQ_MISSING_FOREIGN_MARKET_ORDER_WITH_PO')");
  const orchestrator=read('scripts/recette/canonical/negative-runner.js');
  expect(orchestrator).toContain('G6_N22_PREREQ_MISSING_ORDER_AT_RELAY_B');
  expect(orchestrator).toContain('G6_N32_PREREQ_MISSING_RESTRICTED_HUB_DELEGATION_OR_FOREIGN_PO');
  expect(validateStageModuleSources()).toBeGreaterThan(0);
 });
 it('oracle : aucune remise par l\'agent étranger, code vivant',async()=>{
  const order={id:'o',user_id:'u',status:'available',lines:1,qty:1,collected_scans:0,parcels:1};
  const mk=rows=>{let i=0;return {query:async()=>({rows:[rows[i++]]})}};
  await expect(N.oracleCrossRelay(mk([order,{n:0},{code_alive:true,attempts:1}]),{orderId:'o',scenario:'N21'})).resolves.toMatchObject({collected_scans:0,order_attempts:1});
  await expect(N.oracleCrossRelay(mk([{...order,status:'collected'},{n:0}]),{orderId:'o',scenario:'N21'})).rejects.toThrow('G6_N21_PRODUCT_GAP_FOREIGN_AGENT_HANDOFF');
 });
 it('script : rattachement par l\'écran Réseau, lectures sans divulgation, sens inverse, verdict PRODUCT_GAP sans contournement',()=>{
  const s=read('scripts/recette/g6-negative-n21-n22-cross-relay-chromium.js');
  expect(s).toMatch(/attachDedicatedRelayByUI/);expect(s).toMatch(/PREREQ_MISSING_SECOND_RELAY_/);
  expect(s).toMatch(/agent_at_A_vs_order_at_B/);expect(s).toMatch(/contains_order/);expect(s).toMatch(/G6_N22_PREREQ_MISSING_ORDER_AT_RELAY_B/);expect(s).toMatch(/steps_reached/);expect(s).not.toMatch(/screenshot/);
  expect(read('scripts/recette/g6-prereq-probe.js')).toMatch(/PREREQ_MISSING_SECOND_RELAY/);
 });
 it('N22 fail-closed : deux commandes fraîches, picker Chromium, refus dans les deux sens',()=>{
   const runner=read('scripts/recette/canonical/negative-runner.js');
   const buyer=read('scripts/recette/g6-p2-buyer-order-real-chromium.js');
   const cross=read('scripts/recette/g6-negative-n21-n22-cross-relay-chromium.js');
   expect(runner).toContain('G6_N22_EXCLUDE_RELAY_ID:first.relais_id');
    expect(runner).toContain("const second=await bootstrapFreshScenario({scenario,toStage:scenario==='N15'?(L.to||'HUB_RECEIVING_READBACK'):'LOCAL_RELAY_AVAILABLE',adapters:bAdapters})");
   expect(runner).toContain('G6_N22_REVERSE_ORDER_ID:n22Second.id');
   expect(runner).toContain('orderId:n22Second.id,scenario,assertNoHubOrTransport');
   expect(runner).toContain('g6-n22-a');
   expect(runner).toContain('g6-n22-b');
   expect(buyer).toContain('G6_N22_EXCLUDE_RELAY_ID');
   expect(buyer).toContain('G6_N22_PREREQ_MISSING_BROWSER_SELECTABLE_SECOND_RELAY');
   expect(buyer).toContain('G6_N22_SECOND_ORDER_RELAY_PG_MISMATCH');
   const pickup=read('scripts/recette/g6-canonical-client-pickup-chromium.js');
   expect(cross).toContain('second=await customer(browser,buyerB,{orderId:bid,orderReference:bref})');
   expect(pickup).toContain('const targetOrderId=hasOrderOverride?opts.orderId:ID');
   expect(pickup).toContain('const targetReference=hasOrderOverride?opts.orderReference:');
   expect(pickup).toContain("const revealPath='/api/pickup/customer-regenerate/'+targetOrderId");
   expect(pickup).toContain("const card=page.locator('.k-myorder-card[data-ref=");
   expect(pickup).toContain("'+targetReference+'");
   expect(pickup).toContain('G6_N22_PICKUP_SECOND_ORDER_OWNER_SCOPE_INVALID');
   expect(pickup).toContain('user_id=$3::uuid');
   expect(cross).toContain('G6_N22_REVERSE_ORDER_ID');
   expect(cross).toContain('G6_N22_REVERSE_ORDER_REFERENCE');
   expect(cross).toContain('G6_N22_REVERSE_RELAY_ID');
   expect(runner).toContain('G6_N22_REVERSE_RELAY_ID:n22Second.relay_id');
   expect(cross).toContain('G6_N22_SCREEN_MISSING_A_TO_B_COUNTER');
   expect(cross).toContain('G6_N22_SCREEN_MISSING_BIDIRECTIONAL_COUNTER');
   expect(cross).toContain('G6_N22_PRODUCT_GAP_OWNER_A_CANNOT_READ');
   expect(cross).toContain('G6_N22_PRODUCT_GAP_OWNER_B_CANNOT_READ');
   expect(cross).toContain("const {markE2eTestAccount,ensureRelayAgentMembership}");
   expect(cross).toContain("agentId=await provisionRelayB()");
   expect(cross).toContain("report.control.agent_id!==agentId");
   expect(cross).toContain("G6_N22_RELAY_B_");
   expect(cross).toContain("G6_N22_PRODUCT_GAP_SAME_AGENT_A_B");
   expect(cross).toContain("via:'NETWORK_UI'");
   expect(cross).toContain('N22_REVERSE_WRITE_ACCEPTED');
   expect(cross).toContain('N22_REVERSE_READ_NOT_404_');
   expect(cross).toContain('N22_FORWARD_READ_NOT_404_');
   expect(cross).toContain('N22_REVERSE_WRITE_NOT_403_');
   expect(cross).toContain('N22_FORWARD_WRITE_NOT_403_');
   expect(cross).not.toContain('ORDER BY created_at DESC LIMIT 1');
   expect(N.classifyNegative('N22','G6_N22_PREREQ_MISSING_BROWSER_SELECTABLE_SECOND_RELAY'))
    .toBe('PREREQ_MISSING_BROWSER_SELECTABLE_SECOND_RELAY');
   expect(N.classifyNegative('N22','G6_N22_PREREQ_MISSING_FRESH_ORDER_B'))
    .toBe('PREREQ_MISSING_FRESH_ORDER_B');
  });
  it('workflow : titres N21/N22 pour KM, CM et CG',()=>{
  const wf=read('.github/workflows/staging-g6-dynamic-fresh-buyer-cash.yml');
  for(const id of ['N21','N22'])for(const m of ['KM','CM','CG'])
   expect(wf).toContain("'[staging-op] g6-dynamic-fresh-full-"+id+'-'+m+"'");
 });
});
describe('G6-G4B N20 (écart de réception relais) et N29 (session 401, rôle 403)',()=>{
 it('séquences : N20 = chaîne import jusqu\'à la douane, N29 = parcours M02 ; M01 inchangé',()=>{
  expect(graphFor('N20').order).toEqual([...STAGE_IDS.slice(0,STAGE_IDS.indexOf('CUSTOMS')+1),'N20_RELAY_DISCREPANCY','N20_DISCREPANCY_ORACLE']);
  expect(graphFor('N20').order).not.toContain('RELAY_RECEIPT');
  expect(graphFor('N29').order).toEqual(['BUYER','RELAY_CASH','LOCAL_RELAY_AVAILABLE','N29_SESSION_ROLE_ATTEMPTS','N29_NO_MUTATION_ORACLE']);
  expect(graphFor('M01').order).toEqual(STAGE_IDS);
  expect(validateStageModuleSources()).toBeGreaterThan(0);
 });
 it('oracle N20 : quantité constatée, incident, aucune remise du manquant',async()=>{
  const mk=rows=>{let i=0;return {query:async()=>({rows:rows[i++]})}};
  const order={id:'o',status:'preparation',lines:1,qty:1,collected_scans:0,parcels:1};
  const rec=[{expected_qty:1,received_qty:0,incident_id:'i',incident:'i'}];
  await expect(N.oracleN20(mk([[order],rec,[{collected:0,received:0}]]),{orderId:'o'})).resolves.toMatchObject({received_qty:0,expected_qty:1});
  await expect(N.oracleN20(mk([[order],[{...rec[0],incident:null}]]),{orderId:'o'})).rejects.toThrow('G6_N20_PRODUCT_GAP_NO_INCIDENT');
  await expect(N.oracleN20(mk([[order],[{...rec[0],received_qty:1}]]),{orderId:'o'})).rejects.toThrow('G6_N20_PRODUCT_GAP_RECEIVED_QTY_NOT_SHORT');
  await expect(N.oracleN20(mk([[order],rec,[{collected:1,received:0}]]),{orderId:'o'})).rejects.toThrow('G6_N20_PRODUCT_GAP_MISSING_QTY_HANDED_OVER');
 });
 it('scripts : écart saisi à l\'écran, SCREEN_MISSING_RELAY_DISCREPANCY, session expirée et rôle interdit',()=>{
  const a=read('scripts/recette/g6-negative-n20-relay-discrepancy-chromium.js'),b=read('scripts/recette/g6-negative-n29-authz-chromium.js');
  expect(a).toMatch(/G6_N20_SCREEN_MISSING_RELAY_DISCREPANCY/);expect(a).toMatch(/data-relay-received/);expect(a).not.toMatch(/screenshot/);
  expect(b).toMatch(/clearCookies/);expect(b).toMatch(/SESSION_EXPIREE_SANS_REDIRECTION_NI_MESSAGE/);expect(b).toMatch(/CLIENT_FORBIDDEN_TRIED/);expect(b).not.toMatch(/screenshot/);
  expect(read('scripts/recette/canonical/real-buyer-cash-adapters.js')).toMatch(/G6_CANONICAL_SCENARIO:'M01'/);
 });
 it('workflow : titres N20/N29 pour KM, CM et CG',()=>{
  const wf=read('.github/workflows/staging-g6-dynamic-fresh-buyer-cash.yml');
  for(const id of ['N20','N29'])for(const m of ['KM','CM','CG'])
   expect(wf).toContain("'[staging-op] g6-dynamic-fresh-full-"+id+'-'+m+"'");
 });
});

describe('G6-G4B-FIX runner N23, N29, N20',()=>{
 it('N23 : aucune tentative acceptée ne lève pas de TypeError ; une acceptée donne le verdict produit',()=>{
  const {assertNoneAccepted}=require('../../scripts/recette/g6-negative-n23-n24-chromium');
  expect(()=>assertNoneAccepted([{kind:'WRONG_1',http:401},{kind:'BRUTE_FORCE_1',http:429}])).not.toThrow();
  expect(()=>assertNoneAccepted([])).not.toThrow();
  expect(()=>assertNoneAccepted([{kind:'WRONG_1',http:200}])).toThrow('G6_N23_PRODUCT_GAP_ACCEPTED_WRONG_1');
 });
 it('N29 : la garde de LOCAL_RELAY_AVAILABLE accepte N29 sans autre assouplissement',()=>{
  const a=read('scripts/recette/g6-local-relay-available-chromium.js');
  expect(a).toMatch(/\['M02','M03','N23','N24','N21','N22','N29'(?:,'N[\da-z]+')*\]\.includes\(env\.G6_CANONICAL_SCENARIO\)/);
  expect(a).toMatch(/env\.G6_CANONICAL_PHASE==='LOCAL_RELAY_AVAILABLE'/);expect(a).toMatch(/G6_LOCAL_RELAY_OWNER_STAGING_GUARD/);
 });
 it('N20 : expédition retrouvée via le lien Hub quand parcels.shipment_id est vide',async()=>{
  const {shipmentForOrder}=require('../../scripts/recette/g6-negative-n20-relay-discrepancy-chromium');
  const seen=[];const db={query:async q=>{seen.push(q);return {rows:[{id:'s',reference:'SIM-STAGING-EXP-X',stage:'local_delivery'}]}}};
  await expect(shipmentForOrder(db,'o')).resolves.toMatchObject({reference:'SIM-STAGING-EXP-X'});
  expect(seen[0]).toMatch(/international_shipment_hub_units/);expect(seen[0]).toMatch(/hub_box_effective_placements/);expect(seen[0]).not.toMatch(/hub_box_bags/);
  await expect(shipmentForOrder({query:async()=>({rows:[]})},'o')).resolves.toBeNull();
 });
});

describe('G6-G4C N11 (PO sans engagement) et N12 (paiement sans deuxième autorisation)',()=>{
 const up=id=>STAGE_IDS.slice(0,STAGE_IDS.indexOf(id)+1);
 it('séquences : chaîne M01 coupée au bon point, M01 inchangé',()=>{
  expect(graphFor('N11').order).toEqual([...up('HUB_PO'),'N11_PO_NO_COMMITMENT_ATTEMPT','N11_NO_ENGAGEMENT_ORACLE']);
  expect(graphFor('N12').order).toEqual([...up('HUB_VENDOR_SIMULATION'),'N12_PAYMENT_SINGLE_VALIDATOR','N12_NO_PAYMENT_ORACLE']);
  expect(graphFor('N11').order).not.toContain('HUB_COMMITMENT');
  expect(graphFor('N12').order).not.toContain('HUB_RECEIVING');
  expect(graphFor('M01').order).toEqual(STAGE_IDS);
  expect(validateStageModuleSources()).toBeGreaterThan(0);
 });
 const mk=rows=>{let i=0;return {query:async()=>({rows:rows[i++]})}};
 const po={id:'p',status:'draft',sent_at:null,sent_channel:null,supplier_order_id:null};
 const fx={commitments:0,payment_authorizations:0,supplier_payments:0,manual_executions:0,confirmed_lines:0,hub_allocations:0,hub_units:0,payment_status:'paid'};
 it('oracle N11 : brouillon, aucun engagement, aucun effet fournisseur ni Hub',async()=>{
  await expect(N.oracleN11(mk([[po],[fx]]),{orderId:'o',poId:'p'})).resolves.toMatchObject({po_status:'draft',commitments:0});
  await expect(N.oracleN11(mk([[{...po,status:'notified'}],[fx]]),{orderId:'o',poId:'p'})).rejects.toThrow('G6_N11_PRODUCT_GAP_PO_ADVANCED_notified');
  await expect(N.oracleN11(mk([[po],[{...fx,commitments:1}]]),{orderId:'o',poId:'p'})).rejects.toThrow('G6_N11_PRODUCT_GAP_ENGAGEMENT_RECORDED');
  await expect(N.oracleN11(mk([[po],[{...fx,hub_units:1}]]),{orderId:'o',poId:'p'})).rejects.toThrow('G6_N11_PRODUCT_GAP_HUB_EFFECT');
  await expect(N.oracleN11(mk([[po,{...po,id:'q'}]]),{orderId:'o',poId:'p'})).rejects.toThrow('G6_NEG_PO_NOT_UNIQUE_2');
 });
 it('oracle N12 : engagement unique intact, aucune autorisation de paiement, aucun paiement',async()=>{
  const c={...po,status:'confirmed'},f={...fx,commitments:1},row=[{proof_ref:'E-1',decided_by:'u'}];
  await expect(N.oracleN12(mk([[c],[f],row]),{orderId:'o',poId:'p',commitmentProof:'E-1'})).resolves.toMatchObject({commitments:1,payment_authorizations:0});
  await expect(N.oracleN12(mk([[c],[{...f,payment_authorizations:1}]]),{orderId:'o',poId:'p',commitmentProof:'E-1'})).rejects.toThrow('G6_N12_PRODUCT_GAP_PAYMENT_AUTHORIZED_BY_SINGLE_VALIDATOR');
  await expect(N.oracleN12(mk([[c],[{...f,supplier_payments:1}]]),{orderId:'o',poId:'p',commitmentProof:'E-1'})).rejects.toThrow('G6_N12_PRODUCT_GAP_SUPPLIER_PAYMENT_EXECUTED');
  await expect(N.oracleN12(mk([[c],[f],row]),{orderId:'o',poId:'p',commitmentProof:'AUTRE'})).rejects.toThrow('G6_N12_PRODUCT_GAP_COMMITMENT_PROOF_CHANGED');
 });
 it('script : écran puis sondes signalées, verdicts PRODUCT_GAP et SCREEN_MISSING, aucune capture',()=>{
  const a=read('scripts/recette/g6-negative-n11-n12-chromium.js');
  expect(a).toMatch(/API_PROBE_NO_SCREEN_GESTURE/);expect(a).toMatch(/SOUMISSION_ABSENTE_SANS_MOTIF_AFFICHE/);
  expect(a).toMatch(/G6_'\+SCEN\+'_PRODUCT_GAP_/);expect(a).toMatch(/SCREEN_MISSING/);expect(a).not.toMatch(/screenshot/);
  expect(a).toMatch(/authorize-payment/);expect(a).toMatch(/DIRECTOR_HOLDS_BOTH_GRANTS/);
  expect(read('scripts/recette/canonical/negative-runner.js')).toMatch(/G6_CANONICAL_PO_ID:poId|G6_CANONICAL_PO_ID/);
  expect(validateChromiumScriptSources()).toBeGreaterThan(0);
 });
 it('classification des verdicts et workflow : titres N11/N12 pour KM, CM et CG',()=>{
  expect(N.classifyNegative('N11','G6_N11_PRODUCT_GAP_PO_ADVANCED_notified')).toBe('PRODUCT_GAP');
  expect(N.classifyNegative('N12','G6_N12_SCREEN_MISSING_PROBE_csrf_origin_required')).toBe('SCREEN_MISSING');
  expect(N.isNegative('N11')&&N.isNegative('N12')).toBe(true);
  const wf=read('.github/workflows/staging-g6-dynamic-fresh-buyer-cash.yml');
  for(const id of ['N11','N12'])for(const m of ['KM','CM','CG'])
   expect(wf).toContain("'[staging-op] g6-dynamic-fresh-full-"+id+'-'+m+"'");
 });
});

describe('G6-G4C N13 (rupture fournisseur, reliquat) et N14 (réception partielle, excès, négatif)',()=>{
 const up=id=>STAGE_IDS.slice(0,STAGE_IDS.indexOf(id)+1);
 const mk=rows=>{let i=0;return {query:async()=>({rows:rows[i++]})}};
 it('séquences : chaîne M01 coupée au bon point, M01 inchangé',()=>{
  expect(graphFor('N13').order).toEqual([...up('HUB_VENDOR_READINESS'),'N13_SUPPLIER_BACKORDER','N13_BACKORDER_ORACLE']);
  expect(graphFor('N14').order).toEqual([...up('HUB_VENDOR_SIMULATION'),'N14_RECEIVING_QTY_ATTEMPTS','N14_RECEIVING_ORACLE']);
  expect(graphFor('N13').order).not.toContain('HUB_VENDOR_SIMULATION');
  expect(graphFor('M01').order).toEqual(STAGE_IDS);
  expect(validateStageModuleSources()).toBeGreaterThan(0);
 });
 const fx={commitments:1,payment_authorizations:0,supplier_payments:0,manual_executions:0,confirmed_lines:1,hub_allocations:0,hub_units:0,payment_status:'paid'};
 it('oracle N13 : reliquat égal au manque, rien reçu ni payé',async()=>{
  const po=[{id:'p',status:'cancelled'}],l=[{id:'l',quantity:1,confirmed_quantity:0,received:0}];
  await expect(N.oracleN13(mk([po,l,[{quantity:1,purchase_order_id:null,cancelled_at:null}],[fx],[{n:0}]]),{orderId:'o',poId:'p',ordered:1,typed:0})).resolves.toMatchObject({remnant_quantity:1,received:0});
  await expect(N.oracleN13(mk([po,l,[],[fx],[{n:0}]]),{orderId:'o',poId:'p',ordered:1,typed:0})).rejects.toThrow('G6_N13_PRODUCT_GAP_REMNANT_0');
  await expect(N.oracleN13(mk([po,[{...l[0],received:1}],[{quantity:1,purchase_order_id:null,cancelled_at:null}],[fx],[{n:0}]]),{orderId:'o',poId:'p',ordered:1,typed:0})).rejects.toThrow('G6_N13_PRODUCT_GAP_FICTIVE_RECEIPT');
  await expect(N.oracleN13(mk([[{id:'p',status:'confirmed'}],l]),{orderId:'o',poId:'p',ordered:1,typed:0})).rejects.toThrow('G6_N13_PRODUCT_GAP_PO_STATE_confirmed');
  const part=[{...l[0],quantity:3,confirmed_quantity:2}];
  await expect(N.oracleN13(mk([[{id:'p',status:'confirmed'}],part,[{quantity:1,purchase_order_id:null,cancelled_at:null}],[fx],[{n:2}]]),{orderId:'o',poId:'p',ordered:3,typed:2})).resolves.toMatchObject({remnant_quantity:1,confirmed:2});
 });
 it('oracle N14 : une réception exacte, jamais en excès ni négative',async()=>{
  const ok=[[{quantity:1,received:1}],[{quantity:1}],[fx]];
  await expect(N.oracleN14(mk(ok),{orderId:'o',poId:'p',ordered:1})).resolves.toMatchObject({received:1,placements:1});
  await expect(N.oracleN14(mk([[{quantity:1,received:2}]]),{orderId:'o',poId:'p',ordered:1})).rejects.toThrow('G6_N14_PRODUCT_GAP_EXCESS_RECEIVED_2');
  await expect(N.oracleN14(mk([[{quantity:1,received:-1}]]),{orderId:'o',poId:'p',ordered:1})).rejects.toThrow('G6_N14_PRODUCT_GAP_NEGATIVE_RECEIVED');
  await expect(N.oracleN14(mk([[{quantity:1,received:0}]]),{orderId:'o',poId:'p',ordered:1})).rejects.toThrow('G6_N14_PRODUCT_GAP_RECEIVED_NOT_EXACT_0');
  await expect(N.oracleN14(mk([[{quantity:1,received:1}],[{quantity:-1}]]),{orderId:'o',poId:'p',ordered:1})).rejects.toThrow('G6_N14_PRODUCT_GAP_PLACEMENTS_1');
 });
 it('script : confirmation en rupture et quantités invalides par l\'écran, sondes signalées, aucune capture',()=>{
  const a=read('scripts/recette/g6-negative-n13-n14-chromium.js');
  expect(a).toMatch(/PARTIAL_CONFIRMATION_/);expect(a).toMatch(/RELIQUAT_NON_VISIBLE_APRES_CONFIRMATION/);
  expect(a).toMatch(/data-receive-line/);expect(a).toMatch(/QUANTITE_INVALIDE_SANS_MESSAGE/);expect(a).toMatch(/API_PROBE_NO_SCREEN_GESTURE/);
  expect(a).toMatch(/EXCESS/);expect(a).toMatch(/NEGATIVE/);expect(a).not.toMatch(/screenshot/);
  expect(validateChromiumScriptSources()).toBeGreaterThan(0);
 });
 it('workflow : titres N13/N14 pour KM, CM et CG',()=>{
  const wf=read('.github/workflows/staging-g6-dynamic-fresh-buyer-cash.yml');
  for(const id of ['N13','N14'])for(const m of ['KM','CM','CG'])
   expect(wf).toContain("'[staging-op] g6-dynamic-fresh-full-"+id+'-'+m+"'");
  expect(N.isNegative('N13')&&N.isNegative('N14')).toBe(true);
 });
});

describe('G6-G4C N15 (KOMBOX incomplète) et N16 (carton non DISPATCHED, composition figée)',()=>{
 const up=id=>STAGE_IDS.slice(0,STAGE_IDS.indexOf(id)+1);
 const mk=rows=>{let i=0;return {query:async()=>({rows:rows[i++]})}};
 it('séquences : chaîne M01 coupée au bon point, M01 inchangé',()=>{
  expect(graphFor('N15').order).toEqual([...up('HUB_RECEIVING_READBACK'),'N15_KOMBOX_INCOMPLETE','N15_NO_CLOSURE_ORACLE']);
  expect(graphFor('N16').order).toEqual([...up('HUB_KOMBOX_DIRECT'),'N16_BOX_NOT_DISPATCHED_FROZEN','N16_BOX_FROZEN_ORACLE']);
  expect(graphFor('N15').order).not.toContain('HUB_KOMBOX_DIRECT');
  expect(graphFor('N16').order).not.toContain('HUB_SHIPMENT');
  expect(graphFor('M01').order).toEqual(STAGE_IDS);
  expect(validateStageModuleSources()).toBeGreaterThan(0);
 });
 const clean=[[{id:'b',state:'RECEIVED',gross_weight_kg:null}],[{quantity:1,order_id:'o'}],[{own:1,other:0}],[{n:1}],[{n:0}],[],[{links:0,departed:0}]];
 const args={orderId:'o',otherOrderId:'o2',boxRef:'B',shipmentRef:'S'};
 it('oracle N15 : KOMBOX à 1 placement exact, non fermée, sans poids, brouillon vide autorisé sans effet physique',async()=>{
  await expect(N.oracleN15(mk(clean),args))
    .resolves.toMatchObject({box_state:'RECEIVED',box_placements:1,label_scans:1,gross_weight_kg:null,combox_labels:1,shipments:0,draft_only:false});
  const draft=[{id:'draft-1',stage:'hub_ready',hub_draft:true,links:0,handovers:0}];
  await expect(N.oracleN15(mk([...clean.slice(0,5),draft,clean[6]]),args))
    .resolves.toMatchObject({shipments:1,draft_only:true,departed_parcels:0});
  const bad=(i,row)=>mk(clean.map((r,k)=>k===i?row:r));
  await expect(N.oracleN15(bad(0,[{id:'b',state:'PACKED',gross_weight_kg:null}]),args)).rejects.toThrow('G6_N15_PRODUCT_GAP_INCOMPLETE_BOX_CLOSED');
  await expect(N.oracleN15(bad(0,[{id:'b',state:'RECEIVED',gross_weight_kg:'0'}]),args)).rejects.toThrow('G6_N15_PRODUCT_GAP_WEIGHT_RECORDED_ON_INCOMPLETE_BOX');
  await expect(N.oracleN15(bad(0,[]),args)).rejects.toThrow('G6_N15_PRODUCT_GAP_BOX_COUNT_0');
  await expect(N.oracleN15(bad(1,[]),args)).rejects.toThrow('G6_N15_PRODUCT_GAP_BOX_CONTENT_NOT_EXACTLY_ONE_PLACEMENT_0');
  await expect(N.oracleN15(bad(1,[{quantity:1,order_id:'o'},{quantity:1,order_id:'o2'}]),args)).rejects.toThrow('G6_N15_PRODUCT_GAP_BOX_CONTENT_NOT_EXACTLY_ONE_PLACEMENT_2');
  await expect(N.oracleN15(bad(1,[{quantity:1,order_id:'o2'}]),args)).rejects.toThrow('G6_N15_PRODUCT_GAP_BOX_CONTENT_NOT_EXACTLY_ONE_PLACEMENT_1');
  await expect(N.oracleN15(bad(2,[{own:2,other:0}]),args)).rejects.toThrow('G6_N15_PRODUCT_GAP_LABEL_SCANS_2');
  await expect(N.oracleN15(bad(2,[{own:1,other:1}]),args)).rejects.toThrow('G6_N15_PRODUCT_GAP_OTHER_RELAY_LABEL_CONSUMED');
  await expect(N.oracleN15(bad(3,[{n:0}]),args)).rejects.toThrow('G6_N15_PRODUCT_GAP_COMBOX_QR_MISSING');
  await expect(N.oracleN15(bad(4,[{n:1}]),args)).rejects.toThrow('G6_N15_PRODUCT_GAP_RETIRED_BAG_APPEARED');
  for(const invalid of [
    [{...draft[0],stage:'handed_over'}],
    [{...draft[0],hub_draft:false}],
    [{...draft[0],links:1}],
    [{...draft[0],handovers:1}],
    [draft[0],draft[0]],
  ]){
    await expect(N.oracleN15(bad(5,invalid),args))
      .rejects.toThrow(/G6_N15_PRODUCT_GAP_(NON_CONFORMING_DEPARTURE|SHIPMENT_NOT_UNIQUE)/);
  }
  await expect(N.oracleN15(bad(6,[{links:0,departed:1}]),args)).rejects.toThrow('G6_N15_PRODUCT_GAP_NON_CONFORMING_DEPARTURE');
  await expect(N.oracleN15(bad(6,[{links:1,departed:0}]),args)).rejects.toThrow('G6_N15_PRODUCT_GAP_NON_CONFORMING_DEPARTURE');
 });
 const snap=(o={})=>[[{id:'x',state:'DISPATCHED'}],[{unit_scans:1,effective:1,qty:1,placements:2,removed:1,box_custody_events:7,shipment_links:1}],
  [{stage:'handed_over',forwarder_name:'F',transport_mode:'sea',...o}],[{statuses:'shipped',shipped:1}]];
 it('oracle N16 : carton remis, composition identique au point de référence',async()=>{
  const base=await N.snapN16(mk(snap()),{orderId:'o',boxRef:'B',shipmentRef:'S'});
  await expect(N.oracleN16(mk(snap()),{orderId:'o',boxRef:'B',shipmentRef:'S',baseline:base})).resolves.toMatchObject({box_state:'DISPATCHED',shipment_stage:'handed_over'});
  await expect(N.oracleN16(mk(snap()),{orderId:'o',boxRef:'B',shipmentRef:'S',baseline:{...base,unit_scans:0}})).rejects.toThrow('G6_N16_PRODUCT_GAP_COMPOSITION_CHANGED_AFTER_HANDOVER');
  await expect(N.oracleN16(mk(snap({stage:'hub_ready',forwarder_name:null})),{orderId:'o',boxRef:'B',shipmentRef:'S',baseline:base})).rejects.toThrow('G6_N16_PRODUCT_GAP_HANDOVER_STATE_DISPATCHED_hub_ready');
 });
 it('script : écran puis sondes signalées, refus de remise avant DISPATCHED, aucune capture',()=>{
  const a=read('scripts/recette/g6-negative-n15-n16-chromium.js');
  expect(a).toMatch(/API_PROBE_NO_SCREEN_GESTURE/);expect(a).toMatch(/HANDOVER_ACCEPTED_BOX_NOT_DISPATCHED/);expect(a).toMatch(/detach_after_handover/);expect(a).not.toMatch(/screenshot/);
  // N15 : vrais gestes d'écran (remplissage par scan, autre relais, doublon, fermeture sans poids puis poids 0) ; sonde API seulement pour l'avancement direct.
  expect(a).toMatch(/fill-box/);expect(a).toMatch(/close-box/);expect(a).toMatch(/evidence_method==='SCAN'/);
  expect(a).toMatch(/FILL_OTHER_RELAY_SCREEN/);expect(a).toMatch(/FILL_DUPLICATE_SCREEN/);expect(a).toMatch(/CLOSE_'\+label\+'_SCREEN/);
  expect(a).toMatch(/PREREQ_MISSING_OTHER_RELAY/);expect(a).toMatch(/kombox_advance_packed/);
  expect(a).not.toMatch(/customer-bag|\/bags/);
  expect(read('scripts/recette/canonical/negative-runner.js')).toMatch(/G6_N15_OTHER_ORDER_ID/);
  expect(validateChromiumScriptSources()).toBeGreaterThan(0);
 });
 it('workflow : titres N15/N16 pour KM, CM et CG',()=>{
  const wf=read('.github/workflows/staging-g6-dynamic-fresh-buyer-cash.yml');
  for(const id of ['N15','N16'])for(const m of ['KM','CM','CG'])
   expect(wf).toContain("'[staging-op] g6-dynamic-fresh-full-"+id+'-'+m+"'");
  expect(N.isNegative('N15')&&N.isNegative('N16')).toBe(true);
 });
});

describe('G6-G5B N17 (transitaire hors rôle ou marché), N18 (douane retenue puis mainlevée), N19 (retard puis perte du transport local)',()=>{
 const up=id=>STAGE_IDS.slice(0,STAGE_IDS.indexOf(id)+1);
 const mk=rows=>{let i=0;return {query:async()=>({rows:rows[i++]})}};
 it('séquences : chaîne M01 coupée au bon point, M01 inchangé',()=>{
  expect(graphFor('N17').order).toEqual([...up('HUB_SHIPMENT'),'N17_FORWARDER_ROLE_MARKET_ATTEMPTS','N17_NO_TRANSITION_ORACLE']);
  expect(graphFor('N18').order).toEqual([...up('FORWARDER'),'N18_CUSTOMS_HOLD_ATTEMPTS','N18_HOLD_RELEASE_ORACLE']);
  expect(graphFor('N19').order).toEqual([...up('CUSTOMS'),'N19_LOCAL_TRANSPORT_DELAY_LOSS','N19_LOSS_INCIDENT_ORACLE']);
  expect(graphFor('N17').order).not.toContain('FORWARDER');
  expect(graphFor('N18').order).not.toContain('CUSTOMS');
  expect(graphFor('M01').order).toEqual(STAGE_IDS);
  expect(validateStageModuleSources()).toBeGreaterThan(0);
 });
 const snap=(o={})=>({stage:'handed_over',customs_shipment_id:null,tracking_reference:null,forwarder_name:'F',events:3,charges:0,receipts:0,...o});
 it('oracle N17 : expédition identique, aucun frais, lien douane ni suivi',async()=>{
  const row=o=>[[snap(o)]],ord=[[{id:'o',status:'shipped',collected_scans:0}]];
  await expect(N.oracleN17(mk([...row(),...ord]),{orderId:'o',shipmentRef:'S',baseline:snap()})).resolves.toMatchObject({stage:'handed_over',charges:0});
  await expect(N.oracleN17(mk(row({stage:'forwarder_received'})),{orderId:'o',shipmentRef:'S',baseline:snap()})).rejects.toThrow('G6_N17_PRODUCT_GAP_STAGE_MOVED_forwarder_received');
  await expect(N.oracleN17(mk(row({events:4})),{orderId:'o',shipmentRef:'S',baseline:snap()})).rejects.toThrow('G6_N17_PRODUCT_GAP_JOURNEY_CHANGED_BY_REFUSED_ACTOR');
 });
 const t=s=>new Date('2026-11-21T10:0'+s+':00Z');
 const j=(o={})=>[[snap({stage:'customs_released',customs_shipment_id:'c',...o})],[{id:'c',status:'declared',customs_paid_kmf:'0'}],
  [{status:'released',held_at:t(1),released_at:t(3),held_by:'u',released_by:'a',held_by_role:'admin',reason:'motif'}],
  [{event_type:'customs_linked',to_stage:null,occurred_at:t(0)},{event_type:'customs_amount_confirmed',to_stage:null,occurred_at:t(4)},{event_type:'stage_changed',to_stage:'customs_released',occurred_at:t(5)}],
  [{id:'o',status:'shipped',collected_scans:0}]];
 it('oracle N18 : aucun transit entre retenue et mainlevée, étapes autorisées après',async()=>{
  await expect(N.oracleN18(mk(j()),{orderId:'o',shipmentRef:'S',customsRef:'C'})).resolves.toMatchObject({held_by_role:'admin',stage:'customs_released'});
  const bad=j();bad[3]=[{event_type:'customs_amount_confirmed',to_stage:null,occurred_at:t(2)},{event_type:'stage_changed',to_stage:'customs_released',occurred_at:t(5)}];
  await expect(N.oracleN18(mk(bad),{orderId:'o',shipmentRef:'S',customsRef:'C'})).rejects.toThrow('G6_N18_PRODUCT_GAP_TRANSIT_WHILE_HELD_1');
  const open=j();open[2]=[{status:'held',held_at:t(1),released_at:null,held_by:'u',released_by:null,held_by_role:'admin',reason:'motif'}];
  await expect(N.oracleN18(mk(open),{orderId:'o',shipmentRef:'S',customsRef:'C'})).rejects.toThrow('G6_N18_PRODUCT_GAP_HOLD_NOT_RELEASED_BY_ACTOR');
 });
 it('oracle N19 : quantité nulle, incident haute gravité, ni disponible ni code de retrait',async()=>{
  const good=[[{id:'o',status:'in_transit',collected_scans:0}],[{expected_qty:1,received_qty:0,incident:'i',incident_type:'missing_item',severity:'high'}],[{collected:0,received:0}]];
  await expect(N.oracleN19(mk(good),{orderId:'o'})).resolves.toMatchObject({received_qty:0,severity:'high'});
  const avail=[[{id:'o',status:'available',collected_scans:0}],good[1],good[2]];
  await expect(N.oracleN19(mk(avail),{orderId:'o'})).rejects.toThrow('G6_N19_PRODUCT_GAP_AVAILABLE_OR_COLLECTED_AFTER_TOTAL_LOSS_available');
  await expect(N.oracleN19(mk([good[0],[{expected_qty:2,received_qty:1,incident:'i',incident_type:'quantity_mismatch',severity:'medium'}]]),{orderId:'o'})).rejects.toThrow('G6_N19_PRODUCT_GAP_RECEIVED_QTY_NOT_ZERO');
 });
 it('scripts : sondes signalées, hors marché 403/404, retenue par écran, aucune capture',()=>{
  const a=read('scripts/recette/g6-negative-n17-n18-chromium.js'),b=read('scripts/recette/g6-negative-n19-chromium.js');
  expect(a).toMatch(/API_PROBE_NO_SCREEN_GESTURE/);expect(a).toMatch(/forwarder_other_market/);expect(a).toMatch(/hold-customs/);expect(a).toMatch(/release-customs/);
  expect(a).toMatch(/AUCUNE_REQUETE_ENVOYEE/);expect(b).toMatch(/declare_unreceived:true/);expect(b).toMatch(/PERTE_ATTESTEE_SANS_MESSAGE_INCIDENT/);
  expect(a+b).not.toMatch(/screenshot/);
  expect(validateChromiumScriptSources()).toBeGreaterThan(0);
 });
 it('effective params : N17 à N19 partent de la chaîne M01, M01 et N20 inchangés',()=>{
  const r=read('scripts/recette/canonical/negative-runner.js');
  expect(r).toMatch(/N17:\{script:N1718_SCRIPT[^}]*to:'HUB_SHIPMENT'/);expect(r).toMatch(/N18:\{script:N1718_SCRIPT[^}]*to:'FORWARDER'/);expect(r).toMatch(/N19:\{script:N19_SCRIPT[^}]*to:'CUSTOMS'/);
  expect(r).toMatch(/N20:\{script:N20_SCRIPT[^}]*to:'CUSTOMS'/);
  expect(read('scripts/recette/canonical/real-buyer-cash-adapters.js')).toMatch(/'N17','N18','N19'(?:,'N\d+[A-Za-z0-9]*')*\]\.includes\(SCENARIO\)/);
 });
 it('workflow : titres N17 à N19 pour KM, CM et CG',()=>{
  const wf=read('.github/workflows/staging-g6-dynamic-fresh-buyer-cash.yml');
  for(const id of ['N17','N18','N19'])for(const m of ['KM','CM','CG'])
   expect(wf).toContain("'[staging-op] g6-dynamic-fresh-full-"+id+'-'+m+"'");
  expect(['N17','N18','N19'].every(N.isNegative)).toBe(true);
 });
});

describe('G6-G5C N28 (échec réseau puis réessai) et N32 (marché et rôles croisés)',()=>{
 const mk=rows=>{let i=0;return {query:async()=>({rows:rows[i++]})}};
 const ord=(o={})=>({id:'o',user_id:'u',status:'collected',payment_status:'paid',display_total_amount:1,lines:1,qty:1,cash_count:1,control_count:1,allocations:1,consumed_allocations:1,purchase_lines:0,collected_scans:1,parcels:1,...o});
 it('séquences : parcours M02 coupé, M01 et M02 inchangés',()=>{
  expect(graphFor('N28').order).toEqual(['BUYER','RELAY_CASH','LOCAL_RELAY_AVAILABLE','N28_NETWORK_FAILURE_RETRY','N28_SINGLE_EFFECT_ORACLE']);
  expect(graphFor('N32').order).toEqual(['BUYER','RELAY_CASH','LOCAL_RELAY_AVAILABLE','N32_CROSS_MARKET_ROLES','N32_NO_MUTATION_ORACLE']);
  expect(graphFor('M01').order).toEqual(STAGE_IDS);
  expect(graphFor('M02').order).toEqual(['BUYER','RELAY_CASH','LOCAL_RELAY_AVAILABLE','LOCAL_CLIENT_PICKUP']);
  expect(validateStageModuleSources()).toBeGreaterThan(0);
 });
 it('oracle N28 : une seule remise, quantités exactes ; double effet = PRODUCT_GAP',async()=>{
  await expect(N.oracleN28(mk([[ord()],[{scans:1}],[{got:1,want:1}]]),{orderId:'o',committedBeforeRetry:true})).resolves.toMatchObject({collected_scans:1,committed_before_retry:true});
  await expect(N.oracleN28(mk([[ord()],[{scans:2}]]),{orderId:'o'})).rejects.toThrow('G6_N28_PRODUCT_GAP_HANDOFF_ATTESTATIONS_2');
  await expect(N.oracleN28(mk([[ord()],[{scans:0}]]),{orderId:'o'})).rejects.toThrow('G6_N28_PRODUCT_GAP_HANDOFF_ATTESTATIONS_0');
 });
 it('oracle N32 : aucune mutation et aucune remise par un rôle étranger',async()=>{
  const snap={unchanged:true,before:{codes:3},after:{codes:3}};
  await expect(N.oracleN32(mk([[ord({status:'available',collected_scans:0})],[{n:0}]]),{orderId:'o',snapshot:snap})).resolves.toMatchObject({status:'available',codes_after:3});
  await expect(N.oracleN32(mk([[ord({status:'available',collected_scans:0})]]),{orderId:'o',snapshot:{...snap,unchanged:false}})).rejects.toThrow('G6_N32_PRODUCT_GAP_MUTATION');
  await expect(N.oracleN32(mk([[ord()],[{n:1}]]),{orderId:'o',snapshot:snap})).rejects.toThrow('G6_N32_PRODUCT_GAP_HANDOFF_BY_FOREIGN_ROLE');
 });
 it('script : sondes API signalées, réponse perdue après commit, aucune capture ; prérequis classés',()=>{
  const a=read('scripts/recette/g6-negative-n28-n32-chromium.js');
  expect(a).toMatch(/API_PROBE_NO_SCREEN_GESTURE/);expect(a).toMatch(/connectionreset/);expect(a).toMatch(/FALSE_SUCCESS_SHOWN_ON_HTTP500/);
  expect(a).toMatch(/PREREQ_MISSING_FOREIGN_MARKET_ORDER/);expect(a).not.toMatch(/screenshot/);expect(validateChromiumScriptSources()).toBeGreaterThan(0);
  expect(N.classifyNegative('N32','x PREREQ_MISSING_FOREIGN_MARKET_ORDER')).toBe('PREREQ_MISSING_FOREIGN_MARKET_ORDER');
 });
 it('N32 : Hub reel restreint et vraie PO etrangere, HTTP 403 metier, refus sans faux PASS',()=>{
  const src=read('scripts/recette/g6-negative-n28-n32-chromium.js');
  expect(src).toContain("async function provisionRestrictedHub(marketId,foreignMarketId)");
  expect(src).toContain("role:'agent_hub'");
  expect(src).toContain("await markE2eTestAccount(c");
  expect(src).toContain("await delegation.addMembership(c");
  expect(src).toContain("capabilities:['operations.read'],actorIsCentral:true");
  expect(src).toContain("grants.length===1");
  expect(src).toContain("G6_N32_RESTRICTED_HUB_");
  expect(src).toContain("me.id===hubId&&me.role==='agent_hub'");
  expect(src).toContain("JOIN purchase_lines pl");
  expect(src).toContain("JOIN purchase_orders po");
  expect(src).toContain("po.status NOT IN ('draft','cancelled')");
  expect(src).toContain("G6_N32_PREREQ_MISSING_FOREIGN_MARKET_ORDER_WITH_PO");
  expect(src).toContain("purchase_order_id:f.po_id,product_sku_id:f.sku_id");
  expect(src).toContain("expected_error_code:'HUB_PHYSICAL_MARKET_SCOPE_MISMATCH'");
  expect(src).toContain("w?.status()===403");
  expect(src).toContain("G6_N32_PREREQ_RESTRICTED_HUB_DELEGATION_INVALID");
  expect(src).toContain("role_denial_attested:wj.your_role===r.role");
  expect(src).toContain("WRONG_ROLE_DENIAL_REASON_");
  expect(src).toContain("WRONG_AUTHORITY_REASON_");
  expect(src).toContain("WRONG_REFUSAL_HTTP_");
  expect(src).toContain("report.snapshot={before,after,unchanged:");
  expect(src).toContain("foreign_sku_codes_hash");
  expect(src).toContain("GET own_order_by_ref");
  expect(src).toContain("G6_N32_PRODUCT_GAP_OWNER_READ_CONTROL_");
  expect(src).toContain("G6_N32_SCREEN_MISSING_RESTRICTED_HUB_EXECUTION");
  expect(src).toContain("report.hub_actor.workspace_visible=true");
  expect(src).toContain("HUB_FOREIGN_PO_DENIAL_NOT_PROVEN");
  expect(src).not.toContain("hub=await login(browser,'E2E_AGENT_HUB_'");
  expect(src).not.toContain("const {rows:[po]}=await db.query('SELECT DISTINCT purchase_order_id FROM v_purchase_line_market");
 });
 it('workflow : titres N28/N32 pour KM, CM et CG et alias de scénario',()=>{
  const wf=read('.github/workflows/staging-g6-dynamic-fresh-buyer-cash.yml');
  for(const id of ['N28','N32'])for(const m of ['KM','CM','CG'])expect(wf).toContain("'[staging-op] g6-dynamic-fresh-full-"+id+'-'+m+"'");
  expect(wf).toContain("'-full-N28-') && 'N28'");expect(wf).toContain("'-full-N32-') && 'N32'");
  expect(N.isNegative('N28')&&N.isNegative('N32')).toBe(true);
 });
});

describe('G6-G5C N35 à N38 : modalités de M01 et oracles O-ECO, O-DOC, O-NOTIF',()=>{
 const mk=rows=>{let i=0;return {query:async()=>({rows:rows[i++]||[]})}};
 const ord=(o={})=>({id:'o',user_id:'u',status:'collected',payment_status:'paid',display_total_amount:1,lines:1,qty:1,cash_count:1,control_count:1,allocations:1,consumed_allocations:1,purchase_lines:0,collected_scans:1,parcels:1,...o});
 it('séquences : M01 + un oracle, M01 inchangé et non dupliqué',()=>{
  expect(graphFor('N35').order).toEqual([...STAGE_IDS,'N35_ECO_ORACLE']);
  expect(graphFor('N36').order).toEqual([...STAGE_IDS,'N36_MANUAL_PROVENANCE_ORACLE']);
  expect(graphFor('N37').order).toEqual([...STAGE_IDS,'N37_DOCUMENT_ACCESS','N37_DOCUMENTS_ORACLE']);
  expect(graphFor('N38').order).toEqual([...STAGE_IDS,'N38_RESUME_DRY_RUN','N38_POSTCOMMIT_ORACLE']);
  expect(graphFor('M01').order).toEqual(STAGE_IDS);
  expect(validateStageModuleSources()).toBeGreaterThan(0);
 });
 it('contrôles O-ECO : instructions SELECT du fichier SQL, jamais d\'écriture',()=>{
  const q=N.ecoControls();expect(q.length).toBe(4);expect(q.every(x=>/^SELECT/i.test(x)&&!/\b(INSERT|UPDATE|DELETE)\b/i.test(x))).toBe(true);
 });
 const al=[{order_item_id:'i',cost_type:'freight',shipment_id:'s',is_actual:true,amount_kmf:'10',causal:true}];
 it('oracle N35 : fret non doublé et allocations causales',async()=>{
  const ok=[[ord()],al,[],[],[],[],[]];
  await expect(N.oracleN35(mk(ok),{orderId:'o'})).resolves.toMatchObject({allocations:1,freight_doubled:0,floor_total_equals_detail:'NOT_PROVEN_NO_PERSISTED_FLOOR_ON_ORDER_OBJECTS'});
  await expect(N.oracleN35(mk([[ord()],[]]),{orderId:'o'})).rejects.toThrow('G6_N35_PRODUCT_GAP_NO_REAL_COST_ALLOCATIONS');
  await expect(N.oracleN35(mk([[ord()],[{...al[0],causal:false}]]),{orderId:'o'})).rejects.toThrow('G6_N35_PRODUCT_GAP_ALLOCATION_NOT_CAUSAL');
  await expect(N.oracleN35(mk([[ord()],al,[{cost_type:'freight',n:2}]]),{orderId:'o'})).rejects.toThrow('G6_N35_PRODUCT_GAP_COST_COMPONENT_DOUBLED_freight');
 });
 it('oracle N36 (V35) : toute preuve physique en MANUAL avec référence, remplissage KOMBOX compris',async()=>{
  const good=[[{evidence_method:'MANUAL',ref_ok:true}],[{id:'f1',label_scans:1}],[{n:3}],[{n:1}]];
  await expect(N.oracleN36(mk(good),{orderId:'o'})).resolves.toMatchObject({placements_manual:1,kombox_fills_labelled:1,collected_scans:1});
  await expect(N.oracleN36(mk([[{evidence_method:'SCAN',ref_ok:false}]]),{orderId:'o'})).rejects.toThrow('G6_N36_PRODUCT_GAP_PLACEMENT_NOT_MANUAL_SCAN');
  await expect(N.oracleN36(mk([good[0],[]]),{orderId:'o'})).rejects.toThrow('G6_N36_PRODUCT_GAP_NO_KOMBOX_FILL');
  await expect(N.oracleN36(mk([good[0],[{id:'f1',label_scans:0}]]),{orderId:'o'})).rejects.toThrow('G6_N36_PRODUCT_GAP_KOMBOX_FILL_WITHOUT_LABEL_SCAN');
 });
 const docs=(o={})=>[[{n:1,pdf:1}],[{id:'s1'}],[{subject_id:'s1',n:1}],[],...[]];
 it('oracle N37 : un document par événement, aucun envoi réel',async()=>{
  const base=[[ord()],...docs(),[{n:1}],[{channel:'in_app',event:'available',status:'skipped'}]];
  await expect(N.oracleN37(mk(base),{orderId:'o',reference:'R',poId:'p'})).resolves.toMatchObject({invoices:1,pickup_proofs:1,real_sends:0});
  const sent=[[ord()],...docs(),[{n:1}],[{channel:'whatsapp',event:'collected',status:'sent'}]];
  await expect(N.oracleN37(mk(sent),{orderId:'o',reference:'R',poId:'p'})).rejects.toThrow('G6_N37_PRODUCT_GAP_REAL_SEND_ON_STAGING');
  await expect(N.oracleN37(mk([[ord()],[{n:2,pdf:2}]]),{orderId:'o',reference:'R'})).rejects.toThrow('G6_N37_PRODUCT_GAP_INVOICE_COUNT_2');
 });
 it('oracle N38 : événement conservé, reprise sans angle mort, sans doublon',async()=>{
  const dry=(inv,pp)=>({dry_run:true,issued:0,families:{invoice:{missing:inv},pickup_proof:{missing:pp},refund_receipt:{missing:0}}});
  const full=[[ord()],...docs(),[]];
  await expect(N.oracleN38(mk(full),{orderId:'o',reference:'R',dryRun:dry(0,0)})).resolves.toMatchObject({resume_detects_missing:false,failure_leg:'NOT_PROVEN_NO_FAULT_INJECTION_ON_STAGING'});
  const gone=[[ord()],[{n:1,pdf:1}],[{id:'s1'}],[],[],[]];
  await expect(N.oracleN38(mk(gone),{orderId:'o',reference:'R',dryRun:dry(0,1)})).resolves.toMatchObject({resume_detects_missing:true});
  await expect(N.oracleN38(mk(gone),{orderId:'o',reference:'R',dryRun:dry(0,0)})).rejects.toThrow('G6_N38_PRODUCT_GAP_RESUME_BLIND_SPOT_PICKUP_PROOF');
  await expect(N.oracleN38(mk(full),{orderId:'o',reference:'R',dryRun:null})).rejects.toThrow('G6_N38_SCREEN_MISSING_RESUME_DRY_RUN_NOT_PROVEN');
 });
 it('scripts : accès propriétaire seul, dry run, aucune capture ; workflow et alias M01',()=>{
  const a=read('scripts/recette/g6-negative-n37-n38-chromium.js');
  expect(a).toMatch(/FOREIGN_DOWNLOAD_ACCEPTED/);expect(a).toMatch(/API_PROBE_NO_SCREEN_GESTURE/);expect(a).toMatch(/dry_run:true/);expect(a).not.toMatch(/screenshot/);
  expect(validateChromiumScriptSources()).toBeGreaterThan(0);
  const wf=read('.github/workflows/staging-g6-dynamic-fresh-buyer-cash.yml');
  for(const id of ['N35','N36','N37','N38']){for(const m of ['KM','CM','CG'])expect(wf).toContain("'[staging-op] g6-dynamic-fresh-full-"+id+'-'+m+"'");expect(wf).toContain("'-full-"+id+"-') && '"+id+"'");expect(N.isNegative(id)).toBe(true)}
  expect(read('scripts/recette/canonical/real-buyer-cash-adapters.js')).toMatch(/'N19','N35','N36','N37','N38'(?:,'N[0-9A-Za-z]+')*\]\.includes\(SCENARIO\)/);
  });
});

describe('G6-G5B N39 (annulation client aux paliers F1, F2, F3)',()=>{
 const up=id=>STAGE_IDS.slice(0,STAGE_IDS.indexOf(id)+1);
 const mk=rows=>{let i=0;return {query:async()=>({rows:rows[i++]})}};
 it('séquences : chaîne M01 coupée à RELAY_CASH, HUB_COMMITMENT, HUB_SHIPMENT ; M01 inchangé',()=>{
  expect(graphFor('N39F1').order).toEqual([...up('RELAY_CASH'),'N39F1_CLIENT_CANCEL_ATTEMPT','N39F1_CANCEL_EFFECTS_ORACLE']);
  expect(graphFor('N39F2').order).toEqual([...up('HUB_COMMITMENT'),'N39F2_CLIENT_CANCEL_ATTEMPT','N39F2_CANCEL_EFFECTS_ORACLE']);
  expect(graphFor('N39F3').order).toEqual([...up('HUB_SHIPMENT'),'N39F3_CLIENT_CANCEL_ATTEMPT','N39F3_CANCEL_EFFECTS_ORACLE']);
  expect(graphFor('M01').order).toEqual(STAGE_IDS);
  expect(validateStageModuleSources()).toBeGreaterThan(0);
 });
 const fx=(o={})=>[[{status:'cancelled',display_total_amount:'9990',market_currency:'XAF',credits:1,credit_amount:9990,credit_currency:'XAF',refunds:1,psp_intents:0,commitments:0,active_lines:0,...o}]];
 it('oracle F1 : annulée, wallet 100 % en devise du marché une fois, sans PSP',async()=>{
  const ok200={http:200};
  await expect(N.oracleN39F1(mk(fx()),{orderId:'o',cancel:ok200})).resolves.toMatchObject({wallet_credits:1,currency:'XAF'});
  await expect(N.oracleN39F1(mk(fx()),{orderId:'o',cancel:{http:422}})).rejects.toThrow('G6_N39F1_PRODUCT_GAP_CANCEL_REFUSED_HTTP_422');
  await expect(N.oracleN39F1(mk(fx({credit_amount:7992})),{orderId:'o',cancel:ok200})).rejects.toThrow('G6_N39F1_PRODUCT_GAP_REFUND_NOT_100_PCT_7992_OF_9990');
  await expect(N.oracleN39F1(mk(fx({credit_currency:'KMF'})),{orderId:'o',cancel:ok200})).rejects.toThrow('G6_N39F1_PRODUCT_GAP_WALLET_CURRENCY_KMF_VS_XAF');
  await expect(N.oracleN39F1(mk(fx({psp_intents:1})),{orderId:'o',cancel:ok200})).rejects.toThrow('G6_N39F1_PRODUCT_GAP_PSP_INTENT');
 });
 it('oracle F2 : ni annulation ni remboursement silencieux, engagement conservé',async()=>{
  const open=o=>fx({status:'confirmed',credits:0,credit_amount:0,credit_currency:null,refunds:0,commitments:1,active_lines:1,...o});
  await expect(N.oracleN39F2(mk(open()),{orderId:'o',cancel:{http:422}})).resolves.toMatchObject({status:'confirmed',commitments:1});
  await expect(N.oracleN39F2(mk(fx({commitments:1,active_lines:0})),{orderId:'o',cancel:{http:200}})).rejects.toThrow('G6_N39F2_PRODUCT_GAP_SILENT_CANCEL_AFTER_COMMITMENT_cancelled');
  await expect(N.oracleN39F2(mk(open({credits:1,refunds:1})),{orderId:'o',cancel:{http:422}})).rejects.toThrow('G6_N39F2_PRODUCT_GAP_SILENT_REFUND_1_1');
 });
 it('oracle F3 : embarquée, annulation fermée, aucun remboursement',async()=>{
  const shipped=o=>fx({status:'shipped',credits:0,credit_amount:0,refunds:0,...o});
  await expect(N.oracleN39F3(mk(shipped()),{orderId:'o',cancel:{http:422}})).resolves.toMatchObject({status:'shipped'});
  await expect(N.oracleN39F3(mk(fx()),{orderId:'o',cancel:{http:200}})).rejects.toThrow('G6_N39F3_PRODUCT_GAP_CANCELLED_WHEN_SHIPPED_cancelled');
 });
 it('script et workflow : bouton client, F1 écran manquant, titres des trois paliers',()=>{
  const a=read('scripts/recette/g6-negative-n39-cancel-chromium.js');
  expect(a).toMatch(/k-order-cancel-btn/);expect(a).toMatch(/G6_N39F1_SCREEN_MISSING_CANCEL_BUTTON/);expect(a).toMatch(/ANNULATION_SANS_MESSAGE_AFFICHE/);expect(a).not.toMatch(/screenshot/);
  const wf=read('.github/workflows/staging-g6-dynamic-fresh-buyer-cash.yml');
  for(const id of ['N39F1','N39F2','N39F3'])for(const m of ['KM','CM','CG'])
   expect(wf).toContain("'[staging-op] g6-dynamic-fresh-full-"+id+'-'+m+"'");
  expect(['N39F1','N39F2','N39F3'].every(N.isNegative)).toBe(true);
  expect(validateChromiumScriptSources()).toBeGreaterThan(0);
 });
});

describe('G6-G5C N30 (Order 360 et dashboards vs PG) et N31 (snapshot monétaire)',()=>{
 const mk=rows=>{let i=0;return {query:async()=>({rows:rows[i++]||[]})}};
 const ord=(o={})=>({id:'o',user_id:'u',status:'available',payment_status:'paid',display_total_amount:1,lines:1,qty:1,cash_count:1,control_count:1,allocations:1,consumed_allocations:0,purchase_lines:0,collected_scans:0,parcels:1,...o});
 const t0='2026-11-20T00:00:00Z',t1='2026-11-21T12:00:00Z';
 const reads={order360:{status:'available',payment_status:'paid',total_kmf:100,items:1,quantity:1,parcels:1},commerce:{ca_value:500,from:t0,to:t1}};
 const x=(o={})=>({total_kmf:'100',simulation_scope:'RCT1',created_at:'2026-11-21T01:00:00Z',parcels:1,...o});
 it('séquences : parcours M02 coupé ; M02 inchangé',()=>{
  expect(graphFor('N30').order).toEqual(['BUYER','RELAY_CASH','LOCAL_RELAY_AVAILABLE','N30_TRUTH_COMPARE','N30_TRUTH_ORACLE']);
  expect(graphFor('N31').order).toEqual(['BUYER','RELAY_CASH','LOCAL_RELAY_AVAILABLE','N31_FX_SNAPSHOT_ORACLE']);
  expect(graphFor('M02').order).toEqual(['BUYER','RELAY_CASH','LOCAL_RELAY_AVAILABLE','LOCAL_CLIENT_PICKUP']);
  expect(validateStageModuleSources()).toBeGreaterThan(0);
 });
 it('oracle N30 : 360 = PG, KPI = PG, fixture non comptée',async()=>{
  await expect(N.oracleN30(mk([[ord()],[x()],[{v:'500'}],[{v:'40'}]]),{orderId:'o',...reads})).resolves.toMatchObject({order_360_matches_pg:true,kpi_ca_pg:500});
  await expect(N.oracleN30(mk([[ord({status:'collected'})],[x()]]),{orderId:'o',...reads})).rejects.toThrow('G6_N30_PRODUCT_GAP_ORDER_360_DIFFERS_FROM_PG_STATUS');
  await expect(N.oracleN30(mk([[ord()],[x()],[{v:'900'}],[{v:'0'}],[{n:0}]]),{orderId:'o',...reads})).rejects.toThrow('G6_N30_PRODUCT_GAP_COMMERCE_KPI_500_VS_PG_900');
  await expect(N.oracleN30(mk([[ord()],[x()],[{v:'900'}],[{v:'0'}],[{n:3}]]),{orderId:'o',...reads})).rejects.toThrow('G6_N30_PREREQ_MISSING_QUIET_WINDOW_3');
  await expect(N.oracleN30(mk([[ord()],[x({simulation_scope:null})],[{v:'500'}],[{v:'0'}]]),{orderId:'o',...reads})).rejects.toThrow('G6_N30_PRODUCT_GAP_FIXTURE_COUNTED_IN_COMMERCIAL_KPI');
 });
 it('oracle N31 : devise du marché, snapshot, parité fixe, aucun remboursement',async()=>{
  const row={total_kmf:'655',shown:'1000',display_currency:'XAF',display_parity_snapshot:{eur:1}};
  const par=[{currency:'KMF',r:'491.96775'},{currency:'XAF',r:'655.957'}];
  await expect(N.oracleN31(mk([[{...row,total_kmf:'750'}],par,[{n:0}]]),{orderId:'o',market:'CM'})).resolves.toMatchObject({display_currency:'XAF',refunds:0});
  await expect(N.oracleN31(mk([[row]]),{orderId:'o',market:'KM'})).rejects.toThrow('G6_N31_PRODUCT_GAP_DISPLAY_CURRENCY_XAF_FOR_KM');
  await expect(N.oracleN31(mk([[{...row,display_parity_snapshot:null}]]),{orderId:'o',market:'CM'})).rejects.toThrow('G6_N31_PRODUCT_GAP_DISPLAY_SNAPSHOT_MISSING');
  await expect(N.oracleN31(mk([[{...row,total_kmf:'100'}],par]),{orderId:'o',market:'CM'})).rejects.toThrow('G6_N31_PRODUCT_GAP_SNAPSHOT_DIFFERS_FROM_FIXED_PARITY');
 });
 it('script et workflow : lectures GET seules, aucune capture, titres N30/N31',()=>{
  const a=read('scripts/recette/g6-negative-n30-chromium.js');
  expect(a).toMatch(/ca_encaisse/);expect(a).not.toMatch(/\.post\(|screenshot/);expect(validateChromiumScriptSources()).toBeGreaterThan(0);
  const wf=read('.github/workflows/staging-g6-dynamic-fresh-buyer-cash.yml');
  for(const id of ['N30','N31']){for(const m of ['KM','CM','CG'])expect(wf).toContain("'[staging-op] g6-dynamic-fresh-full-"+id+'-'+m+"'");expect(wf).toContain("'-full-"+id+"-') && '"+id+"'");expect(N.isNegative(id)).toBe(true)}
 });
});

describe('G6-G5B N25 (SAV retour et double reprise) et N26b (compensation après retrait)',()=>{
 const mk=rows=>{let i=0;return {query:async()=>({rows:rows[i++]})}};
 it('séquences : parcours M02 jusqu\'à la remise, puis SAV ; M01 inchangé',()=>{
  expect(graphFor('N25').order).toEqual(['BUYER','RELAY_CASH','LOCAL_RELAY_AVAILABLE','LOCAL_CLIENT_PICKUP','N25_SAV_DOUBLE_INTAKE','N25_SINGLE_INTAKE_ORACLE']);
  expect(graphFor('N26b').order).toEqual(['BUYER','RELAY_CASH','LOCAL_RELAY_AVAILABLE','LOCAL_CLIENT_PICKUP','N26B_SAV_COMPENSATION_DECISION','N26B_SAV_COMPENSATION_ORACLE']);
  expect(graphFor('M01').order).toEqual(STAGE_IDS);
  expect(validateStageModuleSources()).toBeGreaterThan(0);
 });
 const good=(o={})=>[[{id:'o',status:'collected',collected_scans:1}],[{id:'d',status:'open',return_quantity:1}],[{quantity:1,relay_id:'r'}],
  [{compensations:0,wallet_credits:0,refunds:0,psp_intents:0,stock_after:5,...o}]];
 it('oracle N25 : un dossier, une reprise, aucune compensation, stock inchangé',async()=>{
  await expect(N.oracleN25(mk(good()),{orderId:'o',stockBefore:5})).resolves.toMatchObject({physical_receipts:1,stock_unchanged:true});
  await expect(N.oracleN25(mk(good({stock_after:6})),{orderId:'o',stockBefore:5})).rejects.toThrow('G6_N25_PRODUCT_GAP_RETURNED_UNIT_BACK_IN_SELLABLE_STOCK_5_TO_6');
  await expect(N.oracleN25(mk(good({wallet_credits:1})),{orderId:'o',stockBefore:5})).rejects.toThrow('G6_N25_PRODUCT_GAP_AUTOMATIC_COMPENSATION_ON_PHYSICAL_INTAKE');
  const two=good();two[1]=[{id:'d',status:'open',return_quantity:1},{id:'e',status:'open',return_quantity:1}];
  await expect(N.oracleN25(mk(two),{orderId:'o',stockBefore:5})).rejects.toThrow('G6_N25_PRODUCT_GAP_DOSSIER_COUNT_2');
 });
 it('oracle N26b : crédit unique au payeur, justificatif, sans PSP ni stock indu',async()=>{
  const base=[[{id:'o',status:'collected',collected_scans:1}],
   [{id:'d',status:'open',return_quantity:1}],[{quantity:1,relay_id:'r'}],
   [{movement:'wallet_credit',amount:'1200',currency:'KMF',reason:'Défaut constaté après reprise physique G6',
     payer_user_id:'u',order_payer:'u',wallet_transaction_id:'w',wallet_type:'credit',amount_kmf:'1200',
     wallet_reason:'sav_compensation',reference_id:'o',idempotency_key:'sav_comp_d',created_by:'admin',
     wallet_receipts:1,refunds:0,psp_intents:0,stock_after:5}]];
  await expect(N.oracleN26b(mk(base),{orderId:'o',stockBefore:5})).resolves.toMatchObject({
   movement:'wallet_credit',amount:1200,currency:'KMF',payer_matches_order:true,wallet_receipts:1,
   refunds:0,psp_intents:0,stock_unchanged:true});
  let stockOracleSql='';let queryIndex=0;
  const sqlDb={query:async(sql)=>{stockOracleSql=sql;return {rows:base[queryIndex++]};}};
  await N.oracleN26b(sqlDb,{orderId:'o',stockBefore:5});
  expect(stockOracleSql).toContain('ls.market_id=o.market_id');
  expect(stockOracleSql).toContain('oi.order_id=o.id AND oi.product_id=ls.product_id');
  expect(stockOracleSql).not.toMatch(/oi\.market_id/);
  const wrongPayer=base.map(rows=>rows.map(row=>({...row})));wrongPayer[3][0].payer_user_id='other';
  await expect(N.oracleN26b(mk(wrongPayer),{orderId:'o',stockBefore:5})).rejects.toThrow('G6_N26B_PRODUCT_GAP_WALLET_PAYER_OR_DECISION_MISMATCH');
  const noReceipt=base.map(rows=>rows.map(row=>({...row})));noReceipt[3][0].wallet_receipts=0;
  await expect(N.oracleN26b(mk(noReceipt),{orderId:'o',stockBefore:5})).rejects.toThrow('G6_N26B_PRODUCT_GAP_WALLET_RECEIPT_COUNT_0');
 });
 it('script et workflow',()=>{
  const a=read('scripts/recette/g6-negative-n25-sav-chromium.js');
  expect(a).toMatch(/API_PROBE_NO_SCREEN_GESTURE/);expect(a).toMatch(/executeCompensationDecision/);
  expect(a).toMatch(/G6_N26B_SAV_COMPENSATION_DECISION_CHROMIUM_PG_PASS/);
  expect(a).toMatch(/second_dossier_same_unit/);expect(a).not.toMatch(/G6_N26B_SCREEN_MISSING_ADMIN_COMPENSATION_DECISION/);expect(a).not.toMatch(/screenshot/);
  const wf=read('.github/workflows/staging-g6-dynamic-fresh-buyer-cash.yml');
  for(const id of ['N25','N26b'])for(const m of ['KM','CM','CG'])expect(wf).toContain("'[staging-op] g6-dynamic-fresh-full-"+id+'-'+m+"'");
  expect(['N25','N26b'].every(N.isNegative)).toBe(true);
  expect(validateChromiumScriptSources()).toBeGreaterThan(0);
 });
});

describe('G6-G5B N40, N26a PSP et N27 reliquat',()=>{
 const up=id=>STAGE_IDS.slice(0,STAGE_IDS.indexOf(id)+1);
 const mk=rows=>{let i=0;return {query:async()=>({rows:rows[i++]})}};
 it('séquences',()=>{
  expect(graphFor('N40').order).toEqual([...up('HUB_VENDOR_READINESS'),'N40_SUPPLIER_PRICE_GAP','N40_PRICE_GAP_ORACLE']);
  expect(graphFor('N26a').order).toEqual(['BUYER','N26A_LINE_REFUND_PSP_DECISION']);
  expect(graphFor('N27').order).toEqual([...up('HUB_VENDOR_READINESS'),'N27_REMNANT_CANCEL_SCREEN_PROBE']);
  expect(graphFor('M01').order).toEqual(STAGE_IDS);
  expect(validateStageModuleSources()).toBeGreaterThan(0);
 });
 const row=o=>[[{po_status:'notified',confirmed_quantity:null,confirmed_price:null,unit_price:'10',product_sku_id:'s',...o}],
  [{commitments:1,payment_authorizations:0,supplier_payments:0,manual_executions:0,confirmed_lines:0,hub_allocations:0,hub_units:0,payment_status:'paid'}]];
 it('oracle N40 : écart refusé ou en attente, jamais confirmé sans validation séparée ni payé',async()=>{
  await expect(N.oracleN40(mk(row()),{orderId:'o',poId:'p',confirm:{http:409},quoted:'10'})).resolves.toMatchObject({po_status:'notified',payments:0});
  await expect(N.oracleN40(mk(row({po_status:'confirmed',confirmed_price:'11.01'})),{orderId:'o',poId:'p',confirm:{http:200},quoted:'10'})).rejects.toThrow('G6_N40_PRODUCT_GAP_PRICE_GAP_ACCEPTED_WITHOUT_SEPARATE_VALIDATION_10_TO_11.01');
  const pay=row();pay[1]=[{...pay[1][0],supplier_payments:1}];
  await expect(N.oracleN40(mk(pay),{orderId:'o',poId:'p',confirm:{http:409},quoted:'10'})).rejects.toThrow('G6_N40_PRODUCT_GAP_SILENT_PAYMENT_OR_EXECUTION');
 });
 it('oracle N26a : capture du payeur d’origine, un seul refund PSP, quantité et reçu confirmés',async()=>{
  const gesture={order_id:'o',reference:'K1FOWL5',verdict:'G6_N26A_PSP_PARTIAL_LINE_REFUND_CHROMIUM_PASS',
   request:{operation_key:'key-1',incident_id:'incident-1',quantity:1,reason:'Manquant attesté — N26a'},
   candidate:{incident_id:'incident-1',order_item_id:'item-1',verified_missing:1},
   reservation_response:{reservationId:'reservation-1'},execution_response:{status:'confirmed'},
   before:{payer_user_id:'user-1',items:[{id:'item-1',qty_collected:0,qty_refunded:0}],
    effects:{reservations:0,refunds:0,intents:0,local_reservations:0,wallet_credits:0}},
   after:{effects:{reservations:1,refunds:1,intents:1,local_reservations:0,wallet_credits:0}}};
  const reserved={id:'reservation-1',order_item_id:'item-1',source_incident_id:'incident-1',status:'confirmed',
   quantity:1,provider:'stripe',provider_ref:'re_123',intent_status:'confirmed',user_id:'user-1',reference:'K1FOWL5',
   payment_status:'paid',payment_mode:'stripe_eur',original_capture_match:true,amount_kmf:'1000',amount_eur:'2.00',
   qty_collected:0,qty_refunded:1,ordered_quantity:3};
  const mk=effects=>{let i=0;return {query:async()=>({rows:i++===0?[reserved]:[effects]})};};
  const effects={reservations:1,confirmed_intents:1,item_refunds:1,legacy_refunds:0,receipts:1,local_reservations:0,wallet_credits:0};
  await expect(N.oracleN26a(mk(effects),{orderId:'o',gesture})).resolves.toMatchObject({
   provider:'stripe',original_capture_match:true,quantity_refunded:1,refunds:1,receipts:1});
  await expect(N.oracleN26a(mk({...effects,reservations:2}),{orderId:'o',gesture}))
   .rejects.toThrow('G6_N26A_PRODUCT_GAP_DUPLICATE_OR_MISSING_SETTLEMENT_EFFECT');
  await expect(N.oracleN26a(mk(effects),{orderId:'o',gesture:{...gesture,verdict:'BLOCKED',
   execution_response:{status:'unknown'}}})).rejects.toThrow('G6_N26A_PRODUCT_GAP_CHROMIUM_GESTURE_NOT_PROVEN');
 });
 it('scripts et workflow',()=>{
  const a=read('scripts/recette/g6-negative-n40-price-gap-chromium.js'),b=read('scripts/recette/g6-negative-n26a-psp-refund-chromium.js'),c=read('scripts/recette/g6-negative-n26a-n27-screen-probe-chromium.js');
  expect(a).toMatch(/data-confirmed-price/);expect(b).toMatch(/E7_N26A|item-refund-context/);
  expect(b).toMatch(/execute-item-refund/);expect(c).toMatch(/G6_N27_SCREEN_MISSING_REMNANT_CANCEL/);expect(a+b+c).not.toMatch(/screenshot/);
  const wf=read('.github/workflows/staging-g6-dynamic-fresh-buyer-cash.yml');
  for(const id of ['N40','N26a','N27'])for(const m of ['KM','CM','CG'])expect(wf).toContain("'[staging-op] g6-dynamic-fresh-full-"+id+'-'+m+"'");
  expect(['N40','N26a','N27'].every(N.isNegative)).toBe(true);
  expect(validateChromiumScriptSources()).toBeGreaterThan(0);
 });
});
