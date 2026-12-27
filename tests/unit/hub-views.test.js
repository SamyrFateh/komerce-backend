/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Manifeste imprimable Hub : projection après fermeture et relecture, échappement, aucune donnée inventée.
 * @komerce-arch v43-front
 */
'use strict';
const {boxManifest}=require('../../public/dashboards/v43/hub/hub-views');
const box={market:'KM',reference:'BOX-1',state:'PACKED',gross_weight_kg:4.5,id:'private-unit',contents:[{order:'K000001',po:'PO-1',product:'Lampe <script>alert(1)</script>',relay:'AJ01',rail:'SEA',quantity:2,allocation_id:'private-allocation'}]};
test('le document contient uniquement les références et faits relus, échappés',()=>{
 const html=boxManifest(box);
 expect(html).toContain('Manifeste · BOX-1');
 expect(html).toContain('4.5 kg');
 expect(html).toContain('K000001');
 expect(html).toContain('PO-1');
 expect(html).toContain('Lampe &lt;script&gt;alert(1)&lt;/script&gt;');
 expect(html).toContain('AJ01');
 expect(html).toContain('<td>2</td>');
 expect(html).not.toMatch(/<script>|private-unit|private-allocation|Manifeste V0/);
 expect(boxManifest({...box,contents:[{order:'K000001',quantity:1}]})).toContain('Non disponible');
});
test('refus de document pour un état ouvert, contenu incomplet ou poids non disponible',()=>{
 for(const bad of [{state:'OPEN'},{gross_weight_kg:null},{gross_weight_kg:0},{contents:[]},{contents:[{quantity:1}]},{contents:[{order:'K000001',quantity:0}]}])expect(boxManifest({...box,...bad})).toBeNull();
});

describe('réception V3 : observations physiques par variante',()=>{
 const V=require('../../public/dashboards/v43/hub/hub-views');
 const sku='11111111-1111-4111-8111-111111111111',sku2='22222222-2222-4222-8222-222222222222';
 const po={id:'P',market:'KM'};
 const supply={market:{code:'KM'},supplier_quality_v3_enabled:true,purchase_orders:[{id:'P',lines:[{product_sku_id:sku,product:'Lampe',missing:2},{product_sku_id:sku,product:'Lampe',missing:1},{product_sku_id:sku2,product:'Lampe',missing:1}]}]};
 test('agrégation SKU exact, jamais par libellé, refus de marché ou activation',()=>{
  expect(V.receiptRows(supply,po)).toEqual([{sku,product:'Lampe',quantity:3},{sku:sku2,product:'Lampe',quantity:1}]);
  expect(()=>V.receiptRows(supply,{...po,market:'CM'})).toThrow(/non disponible/);
  expect(()=>V.receiptRows({...supply,supplier_quality_v3_enabled:false},po)).toThrow(/non disponible/);
  expect(()=>V.receiptRows({...supply,purchase_orders:[{id:'P',lines:[{product:'Lampe',missing:1}]}]},po)).toThrow(/Variante/);
 });
 test('quantités entières, preuve réelle, défaut distinct du reliquat',()=>{
  const rows=V.receiptRows(supply,po),good={good:'1',bad:'1',confirmed:true,mode:'SCAN',proof:'CODE'},missing={choice:'missing'};
  expect(V.receiptPayload(rows,[good,missing],'SCAN-1',true)).toEqual({reference:'SCAN-1',physical_confirmed:true,observations:[{product_sku_id:sku,received_quantity:2,rejected_quantity:1,quantity_confirmed:true,evidence_method:'SCAN',evidence_code:'CODE'},{product_sku_id:sku2,received_quantity:0,rejected_quantity:0,quantity_confirmed:true}]});
  for(const x of [{...good,good:''},{...good,good:'-1'},{...good,good:'4'},{...good,good:'1.5'},{...good,confirmed:false},{...good,proof:''}])expect(()=>V.receiptPayload(rows,[x,missing],'SCAN-1',true)).toThrow();
  expect(()=>V.receiptPayload(rows,[good,missing],'SCAN-1',false)).toThrow();
  expect(()=>V.receiptPayload(rows,[good,{}],'SCAN-1',true)).toThrow();
  expect(V.receiptPanel(rows)).toContain('data-quality-submit disabled');
 });
});

test('C14 : ne pas inventer de flux, de remise ou de données dans un dossier vide',()=>{
 const {departurePanel}=require('../../public/dashboards/v43/hub/hub-views');
 const h={canWrite:true,shipments:[{market:'KM',reference:'<EXP>',boxCount:0},{market:'CM',reference:'HORS'}],boxes:[]};
 const p=departurePanel(h,'KM','<EXP>');
 expect(p.nav).toContain('&lt;EXP&gt;');expect(p.nav).not.toContain('HORS');expect(p.nav).toContain('from=hub&amp;market=KM');
 expect(p.current).toContain('aucune remise physique attestée');expect(p.current).toContain('/dashboards/v43/shipping/index.html?from=hub&amp;market=KM&amp;reference=%3CEXP%3E');
 const readOnly=departurePanel({...h,canWrite:false},'KM','<EXP>');
 expect(readOnly.create).toBe('');expect(readOnly.nav).not.toContain('from=hub');expect(readOnly.current).not.toContain('data-do="handover"');
});

test('C10 : agrégation des placements, compte émis unique, aucun identifiant synthétique ni preuve de collage',()=>{
 const {articleLabelRows,articleLabelPanel}=require('../../public/dashboards/v43/hub/hub-views');
 const po={market:'KM',id:'P'},x={market:'KM',purchase_order_id:'P',allocation_id:'AL',quantity:1,issuedLabelCount:3,product:'<Lampe>'};
 const h={fillable:[x,{...x,quantity:2},{...x,market:'CM'},{...x,purchase_order_id:'OTHER'}]};
 expect(articleLabelRows(h,po)).toEqual([expect.objectContaining({allocation:'AL',quantity:3,issued:3})]);
 const html=articleLabelPanel(h,po,true);
 expect(html).toContain('&lt;Lampe&gt;');expect(html).toContain('Imprimer / réimprimer');expect(html).toContain('preuve de collage non enregistrée');expect(html).not.toContain('ART-');
 expect(articleLabelPanel(h,po,false)).not.toContain('data-c10="article-issue"');
 expect(articleLabelRows({fillable:[x,{...x,issuedLabelCount:2}]},po)[0].issued).toBeNull();
});

test('retours V3 : lignes exactes, quantités et remise physique obligatoire',()=>{
 const {supplierReturnRows,supplierReturnPanel,supplierReturnPayload}=require('../../public/dashboards/v43/hub/hub-views');
 const x={line_id:'L',reference:'<REC>',product_sku_id:'S',rejected_quantity:3,returned_quantity:1,to_return_quantity:2};
 const rows=supplierReturnRows({eligible:true,checks:[x,{...x,line_id:'L2',returned_quantity:3,to_return_quantity:0}]});
 expect(rows[0]).toMatchObject({line:'L',rejected:3,returned:1,remaining:2});
 expect(supplierReturnPanel(rows)).toContain('&lt;REC&gt;');expect(supplierReturnPanel(rows)).toContain('Retour physique soldé');
 expect(()=>supplierReturnRows({eligible:true,checks:[x,x]})).toThrow(/ambiguë/);
 expect(()=>supplierReturnRows({eligible:true,checks:[{...x,to_return_quantity:3}]})).toThrow(/incohérentes/);
 expect(()=>supplierReturnPayload(rows[0],'RET-1',3,true)).toThrow(/Quantité/);
 expect(()=>supplierReturnPayload(rows[0],'RET-1',1,false)).toThrow(/physique/);
 expect(supplierReturnPayload(rows[0],'RET-1',1,true)).toEqual({reference:'RET-1',quantity:1,physical_confirmed:true});
});

test('retours V3 : données de contrôle manquantes ne valent pas zéro',()=>{const {supplierReturnRows}=require('../../public/dashboards/v43/hub/hub-views');expect(()=>supplierReturnRows({eligible:true})).toThrow(/non disponible/);});

test('Exceptions : cinq états, historique serveur et clôture remplacement distincte',()=>{
 const {anomalyRows,anomalyBoard,anomalyDetail}=require('../../public/dashboards/v43/hub/hub-views');
 const po={market:'KM',id:'P',reference:'PO'},data={can_resolve:true,anomalies:[{id:'I',status:'investigating',workflow_stage:'reintegrate',purchase_line_id:'L',description:'<Défaut>',workflow_history:[{stage:'reintegrate',reference:'REF'}]}]};
 const rows=anomalyRows(data,po,[{market:'KM',poId:'P',line:'L',product:'Lampe'}]);
 expect(rows[0]).toMatchObject({stage:'reintegrate',product:'Lampe',canResolve:true});
 expect(anomalyBoard(rows)).toContain('&lt;Défaut&gt;');expect(anomalyBoard(rows).match(/class="lane"/g)).toHaveLength(5);
 expect(anomalyDetail(rows[0],true)).toContain('data-anomaly-action="close_replacement"');
 expect(anomalyDetail(rows[0],true)).not.toContain('data-anomaly-action="resolve"');
 expect(anomalyDetail(rows[0],false)).not.toContain('data-anomaly-action');
 expect(anomalyRows({anomalies:[{id:'I',status:'resolved',workflow_stage:'reintegrate'}]},po,[])[0].stage).toBe('closed');
 expect(()=>anomalyRows({},po,[])).toThrow(/non disponible/);
});

test('Exceptions : décision confirmée par état ET référence de preuve',()=>{const {anomalyDecisionConfirmed}=require('../../public/dashboards/v43/hub/hub-views');const x={stage:'working',history:[{stage:'working',reference:'R'}]};expect(anomalyDecisionConfirmed(x,'take_charge','R')).toBe(true);expect(anomalyDecisionConfirmed(x,'take_charge','AUTRE')).toBe(false);expect(anomalyDecisionConfirmed({stage:'closed',resolution:'RECEP'},'close_replacement','RECEP')).toBe(true);});

test('le dossier WhatsApp réutilise la confirmation manuelle avec preuve et vendeur obligatoires', () => {
  const {purchaseActions} = require('../../scripts/v43-front/hub-views');
  const pos = [{reference:'P1',status:'notified',mode:'whatsapp',ordered:2}];
  const H = {pos,rights:{po:true}};
  expect(purchaseActions(H,'P1')).toContain('value="whatsapp" selected');
  pos[0].sentAt = '2026-12-03T10:00:00Z';
  const confirmation = purchaseActions(H,'P1');
  expect(confirmation).toContain('Référence du justificatif d’achat (obligatoire)');
  expect(confirmation).toContain('Vendeur réel (obligatoire)');
  expect(confirmation).toContain('2 articles commandés');
  expect(confirmation).not.toContain('data-do="po-sent"');
});

test('le tableau de consultation filtre des commandes Hub sur leur marché serveur',()=>{
 const {boardConsultation}=require('../../public/dashboards/v43/hub/hub-views');
 const html=boardConsultation({markets:['KM','CG'],rows:[
  {reference:'K000001',market:'KM',phase:'Réception Hub'},
  {reference:'K000002',market:'CG',phase:'Fournisseur'},
 ]},'KM');
 expect(html).toContain('Réception Hub');
 expect(html).toContain('K000001');
 expect(html).not.toContain('K000002');
});

test('engagement indicatif uniquement pour une PO manuelle sans devis et un acteur autorisé',()=>{
 const {purchaseActions}=require('../../public/dashboards/v43/hub/hub-views');
 const po={id:'P1',reference:'PO-1',status:'draft',mode:'manual',amount:null,currency:null};
 const render=(p,commitment=true)=>purchaseActions({pos:[p],rights:{po:true,commitment}},p.reference);
 expect(render(po)).toContain('id="commitmentAmount"');
 expect(render(po)).toContain('id="commitmentCurrency"');
 expect(render(po)).toContain('pas un prix fournisseur');
 expect(render({...po,amount:30,currency:'EUR'})).not.toContain('id="commitmentAmount"');
 expect(render({...po,mode:'auto'})).not.toContain('id="commitmentAmount"');
 expect(render(po,false)).not.toContain('data-do="engage"');
 expect(render({...po,commitment:true})).toContain('data-do="v4-launch"');
});
