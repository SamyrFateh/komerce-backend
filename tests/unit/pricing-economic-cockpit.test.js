'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const fs = require('fs');
const path = require('path');

test('L5 : l’avis « politique de marché absente » est un bloc d’information stylé, sans variante bouton', () => {
  const css = fs.readFileSync(path.join(__dirname, '../../public/dashboards/canonical/css/pricing-economic-cockpit.css'), 'utf8');
  expect(css).toContain('.kmc-pricing-decision-overview .kmc-pricing-configuration-notice');
  expect(css).toContain('.kmc-pricing-configuration-title');
  expect(css).toContain('.kmc-pricing-configuration-copy');
  expect(css).not.toMatch(/kmc-pricing-configuration[^{]*\{[^}]*cursor:\s*pointer/);
});

const {v7Money,createV7CostCenters,createV6Activity,createV6Profitability,createV7V6Tabs,fetchV7V6Model,createV7V6Session,createV7BudgetForm,install}=require('../../public/dashboards/canonical/js/pricing-economic-cockpit');
test('les accès Hub distinguent exploitation et refacturation par marché', () => {
  const { createHubEconomyLinks } = require('../../public/dashboards/canonical/js/pricing-economic-cockpit');
  const group = createHubEconomyLinks(doc, {
    user: { role: 'admin' }, adminContext: { access: { allowedMarkets: ['KM', 'CM'] } },
  });
  expect(all(group).filter(x => x.tag === 'a').map(x => [x.textContent, x.href])).toEqual([
    ['Activité du Hub', '/admin/hub'],
    ['KM', '/admin/workspaces/pricing?market=KM#refacturation-marches'],
    ['CM', '/admin/workspaces/pricing?market=CM#refacturation-marches'],
  ]);
  const market = createHubEconomyLinks(doc, { user: { role: 'admin' }, requestedMarket: 'CM' });
  expect(all(market).find(x => x.textContent === 'Refacturation marchés').href).toBe('#refacturation-marches');
  const operator = createHubEconomyLinks(doc, { user: { role: 'market_operator' }, requestedMarket: 'CM' });
  expect(texts(operator)).not.toContain('Refacturation marchés');
});

function node(tag){
  return {tag,children:[],dataset:{},attrs:{},textContent:'',append(...xs){this.children.push(...xs);},appendChild(x){this.children.push(x);return x;},replaceChildren(...xs){this.children=[...xs];},addEventListener(e,fn){this[e]=fn;},setAttribute(k,v){this.attrs[k]=v;}};
}
const doc={createElement:node};
function all(n){return [n,...n.children.flatMap(all)];}
function find(n,label){return all(n).find(x=>x.tag==='button'&&x.textContent===label);}
function texts(n){return all(n).map(x=>x.textContent);}
test('V7 renders exact amount text, preserves zero and never treats null as zero',()=>{
  expect(v7Money('100000000000000.01')).toBe('100\u202f000\u202f000\u202f000\u202f000,01 EUR');
  expect(v7Money('0.00')).toBe('0,00 EUR');
  expect(v7Money(null)).toBe('Non disponible');
});
test('V7 scoped center -> family -> post drill-down uses server data; one family only',()=>{
  const model={scope:'MARKET',marketCode:'CM',periodStart:'2026-01-01',budgetSummary:{totalEur:null,recordedEur:'10.00',coveredPosts:1,totalPosts:2},
    commitmentSummary:{totalEur:'7.00'},structureEvidence:{amountKmf:'1000.00',amountEur:'2.03'},centers:[{id:'a',label:'Relais',budgetSummary:{totalEur:'10.00'},commitmentSummary:{totalEur:'7.00'}}],
    families:[{id:'f1',center_id:'a',label:'Personnel'},{id:'f2',center_id:'a',label:'Matériel'}],
    resources:[{id:'r',center_id:'a',label:'Équipe'}],
    posts:[{id:'p',center_id:'a',family_id:'f1',resource_id:'r',label:'Salaires',economic_nature:'FIXED',budget:{native:'6559',currency:'XAF'},commitments:[]},
    {id:'q',center_id:'a',family_id:'f2',label:'Équipement',budget:null,commitments:[]}]};
  const host=createV7CostCenters(doc,model);
  expect(texts(host)).toContain('Centres de coûts');
  expect(texts(host)).toContain('10,00 EUR · partiel (1/2)');
  expect(texts(host)).toContain('7,00 EUR');
  expect(texts(host)).toContain('2,03 EUR · structure partielle');
  find(host,'Ouvrir').click();
  expect(find(host,'Salaires')).toBeTruthy();expect(find(host,'Équipement')).toBeTruthy();
  find(host,'Salaires').click();expect(texts(host)).toContain('Équipe');
  find(host,'Équipement').click();expect(find(host,'Salaires')).toBeTruthy();expect(find(host,'Équipement')).toBeTruthy();
  expect(texts(host)).not.toContain('Équipe');find(host,'Tous les centres').click();
  expect(texts(host)).toContain('Centres de coûts');
});

test('V7 restores the center grid when a refresh clears the last budget overrun',()=>{
  const centerState={};
  const center={id:'a',label:'Relais',recordedBalance:{status:'RECORDED_OVER_BUDGET'}};
  const other={id:'b',label:'Hub'};
  const view=createV7CostCenters(doc,{centers:[center,other]},{centerState});
  find(view,'Centres en écart').click();
  expect(texts(view)).toContain('Relais');
  expect(texts(view)).not.toContain('Hub');

  const updated={...center,recordedBalance:{status:'RECORDED_BALANCE'}};
  const refreshed=createV7CostCenters(doc,{centers:[updated,other]},{centerState});
  expect(texts(refreshed)).toContain('Relais');
  expect(texts(refreshed)).toContain('Hub');
  expect(find(refreshed,'Centres en écart')).toBeUndefined();
});

const activityModel={scope:'MARKET',marketCode:'CM',periodStart:'2026-01-01',centers:[],activity:{physicalClosedCount:2,financialClosedCount:1,measuredWeightSubtotalKg:'10.000',measuredWeightCount:1,volumeM3:'0.50000',volumeCoveredCount:2,receivedArticles:'2',expectedArticles:'2',boxCount:'2',freightCustomsSubtotalKmf:'120.10',coverage:'PARTIAL',costPerKgKmf:'13.10',weightedShipmentCount:1,minCostPerKgKmf:'13.10',maxCostPerKgKmf:'13.10',shipments:[{reference:'S1',rail:'sea',weightKg:'10.000',purchaseKmf:'1000.00',freightCustomsKmf:'120.10',costPerKgKmf:'13.10',volumeM3:'0.25',receivedArticles:1,financialStatus:'DOCUMENTED_CLOSED'},{reference:'S2',rail:'air',financialStatus:'NOT_RECONCILED'}],purchaseTransportObservation:{purchaseKmf:'1000.00',freightCustomsKmf:'120.10',otherTransportKmf:'10.90',documentedSubtotalKmf:'1131.00',fullEconomicCostKmf:null,observations:1,coefficient:'1.1310',decisional:false}}};
test('V6 activity renders server amounts and missing totals explicitly',()=>{
  const view=createV6Activity(doc,activityModel);expect(texts(view)).toContain('S1 · Maritime');expect(texts(view)).toContain('Financier à rapprocher');expect(texts(view)).toContain('1\u202f131 KMF');expect(texts(view)).toContain('Coût complet de période');expect(texts(view)).toContain('Non disponible');expect(texts(view)).toContain('13,1 KMF');
});
test('V13 overview and existing tabs share a single payload, without making partial coefficient decisional',()=>{
  const view=createV7V6Tabs(doc,activityModel);expect(all(view).filter(x=>x.tag==='nav').flatMap(n=>n.children).map(x=>x.textContent)).toEqual(['Vue d’ensemble','Centres de coûts','Activité','Rentabilité','Refacturation marchés','Règles d’imputation']);find(view,'Activité').click();expect(texts(view)).toContain('S1 · Maritime');find(view,'Rentabilité').click();expect(texts(view)).toContain('Observation partielle achat + transport : 1,1310 · non décisionnelle');expect(texts(view)).not.toContain('S1 · Maritime');
});
test('API model request uses canonical scope and rejects stale/wrong scope',async()=>{
  const workspace={endpointFor:jest.fn(()=>'/api/admin/workspaces/pricing/market/CM'),jsonRequest:jest.fn().mockResolvedValue(activityModel)};const options={requestedMarket:'CM',fetch:jest.fn()};
  await expect(fetchV7V6Model(workspace,options,'2026-01-01')).resolves.toBe(activityModel);expect(workspace.jsonRequest).toHaveBeenCalledWith(options.fetch,'/api/admin/workspaces/pricing/market/CM/cost-centers?periodStart=2026-01-01');
  await expect(fetchV7V6Model(workspace,options,'2026-02-01')).rejects.toThrow('Périmètre économique incohérent');
});

test('V6 profitability windows display server coefficients, unavailable full result and gaps',()=>{
 const obs={periodStart:'2026-01-01',coefficient:'1.0655',observations:2,physicalClosedCount:3,purchaseKmf:'4000.00',transportKmf:'262.00',measuredWeightCount:3,measuredWeightKg:'40.000',coefficientWeightCount:1,coefficientWeightKg:'25.000',minCoefficient:'1.0437',maxCoefficient:'1.1310'};
 const feb={...obs,periodStart:'2026-02-01',coefficient:null,observations:0,physicalClosedCount:0,coefficientWeightCount:0,coefficientWeightKg:null,minCoefficient:null,maxCoefficient:null};
 const view=createV6Profitability(doc,{profitability:{points:[{periodStart:'2026-01-01',monthly:obs,cumulative:obs,rolling3:obs},{periodStart:'2026-02-01',monthly:feb,cumulative:obs,rolling3:obs}],ranges:{month:feb,quarter:obs,ytd:obs}}});
 expect(texts(view)).toContain('25,000 kg');expect(texts(view)).not.toContain('40,000 kg');
 expect(texts(view)).toContain('2 / 3 expéditions · min. 1,0437 · max. 1,1310');
 expect(texts(view)).toContain('1,0655');expect(texts(view)).toContain('2026-01');expect(texts(view)).toContain('Non disponible');
 find(view,'Mois').click();expect(texts(view)).not.toContain('2026-01');expect(texts(view)).toContain('2026-02');expect(texts(view)).toContain('0 / 0 expéditions');
 find(view,'Année à date').click();expect(texts(view)).toContain('2026-01');
});

test('profitability distinguishes commercial sales cohort from shipment observation and never calculates result',()=>{
 const obs={periodStart:'2026-01-01',coefficient:'1.1310',observations:1,physicalClosedCount:2,purchaseKmf:'1000.00',transportKmf:'131.00',measuredWeightCount:0};
 const view=createV6Profitability(doc,{profitability:{points:[],ranges:{month:obs,quarter:obs,ytd:obs},salesEvidence:{observedNetSalesKmf:'20000.00',paidOrderCount:2,coveredOrderCount:2,pendingRefundOrders:1,terminalExceptions:0,invalidOrderCount:0}}});
 expect(texts(view)).toContain('20\u202f000 KMF');expect(texts(view)).toContain('Ventes nettes observées');expect(texts(view).some(t=>t.includes('Cohorte distincte des expéditions'))).toBe(true);expect(texts(view)).toContain('Non disponible');
});

test('profitability displays handoffs and refunds observed in their own month',()=>{
 const period={periodStart:'2026-02-01',observations:0,physicalClosedCount:0};
 const view=createV6Profitability(doc,{profitability:{points:[],ranges:{month:period,quarter:period,ytd:period},
   recognitionEvidence:{handoffParcelCount:2,attestedUnits:4,confirmedRefundCount:1,confirmedRefundKmf:'500.00',pricedHandoffUnits:3,documentedHandoffSalesKmf:'8000.00',parcelCostEvidenceCount:1,documentedParcelVariableCostKmf:'315.25'}}});
 expect(texts(view)).toEqual(expect.arrayContaining(['Articles remis avec preuve','4','2 colis documentés ce mois',
   'Remboursements confirmés','500 KMF','Nombre ce mois · 1','3 / 4 articles remis avec prix rapproché','315,25 KMF','1 / 2 colis avec des coûts documentés','Non disponible']));
});

test('group profitability displays recognized structure evidence without inferring the economic result',()=>{
 const o={periodStart:'2026-01-01',observations:0,physicalClosedCount:0};
 const view=createV6Profitability(doc,{profitability:{points:[],ranges:{month:o,quarter:o,ytd:o},
   structureCoverage:{evidenceCount:2,groupSharedKmf:100,marketDirectKmf:50,recognizedKmf:150}}});
 expect(texts(view)).toEqual(expect.arrayContaining(['Charges de structure documentées','150 KMF','100 KMF','50 KMF','Non calculable']));
});

test('group result labels documented amounts provisional pending Direction closure',()=>{
 const period={periodStart:'2026-01-01',observations:0,physicalClosedCount:0};
 const view=createV6Profitability(doc,{profitability:{points:[],ranges:{month:period,quarter:period,ytd:period},
   groupPeriodResult:{status:'PROVISIONAL',netSalesKmf:'899.98',variableCostKmf:'365.26',
     actualRiskKmf:'50.01',contributionKmf:'534.72',structureKmf:'200.12',resultKmf:'334.60'}}});
 expect(texts(view)).toEqual(expect.arrayContaining([
   'Formation du résultat provisoire','334,6 KMF','50,01 KMF',
   'Résultat provisoire sur les faits documentés. Clôture Direction en attente.',
 ]));
});

test('canonical mature cohort result never replaces complete cockpit KPI',()=>{
 const o={periodStart:'2026-01-01',coefficient:'1.1310',observations:1,physicalClosedCount:2,purchaseKmf:'1000.00',transportKmf:'131.00',measuredWeightCount:0};
 const view=createV6Profitability(doc,{profitability:{points:[],ranges:{month:o,quarter:o,ytd:o},periodDecisionEvidence:{status:'AVAILABLE_ON_MATURE_COHORT',matureOrderCount:4,revenueBasisKmf:'2000.00',variableCostsKmf:'1200.00',actualRiskKmf:'80.00',contributionKmf:'720.00',structureKmf:'1000.00',resultKmf:'-280.00',remainingKmf:'280.00',coverageRatio:'0.72'}}});
 expect(texts(view)).toContain('Résultat de la cohorte mature');expect(texts(view)).toContain('Formation du résultat — cohorte mature');expect(texts(view)).toContain('Non disponible');expect(texts(view)).toContain('720 KMF');
});

test('shared economic session rejects stale period replies, preserves active tab, clears failures',async()=>{
  const pending=[];
  const workspace={endpointFor:jest.fn(()=>'/api/admin/workspaces/pricing/market/CM'),jsonRequest:jest.fn((fetcher,url)=>/\/eco-journey$/.test(url)?Promise.resolve({steps:[],progress:{done:0,total:12},availability:{}}):new Promise((resolve,reject)=>pending.push({resolve,reject})))};
  const session=createV7V6Session(doc,workspace,{requestedMarket:'CM',fetch:jest.fn()},'2026-01-01');
  const first=session.refresh();
  const second=session.refresh('2026-02-01');
  pending[1].resolve({...activityModel,periodStart:'2026-02-01'});
  await expect(second).resolves.toBe(true);
  find(session.element,'Activité').click();
  expect(texts(session.element)).toContain('S1 · Maritime');
  pending[0].resolve(activityModel);
  await expect(first).resolves.toBe(false);
  expect(texts(session.element)).toContain('S1 · Maritime');
  const third=session.refresh('2026-03-01');
  expect(texts(session.element)).not.toContain('S1 · Maritime');
  pending[2].resolve({...activityModel,periodStart:'2026-03-01'});
  await expect(third).resolves.toBe(true);
  expect(texts(session.element)).toContain('S1 · Maritime');
  const wrong=session.refresh('2026-04-01');
  pending[3].resolve({...activityModel,periodStart:'2026-04-01',marketCode:'CG'});
  await expect(wrong).resolves.toBe(false);
  expect(texts(session.element)).not.toContain('S1 · Maritime');
  expect(texts(session.element)).toContain('Données économiques indisponibles pour cette période.');
  const last=session.refresh('2026-05-01');
  session.dispose();
  pending[4].resolve({...activityModel,periodStart:'2026-05-01'});
  await expect(last).resolves.toBe(false);
  expect(find(session.element,'Activité')).toBeUndefined();
});

test('exclusive V7/V6 mount replaces legacy DOM without invoking old mount, for group and market',async()=>{
  const root=node('div');root.append(node('legacy'));
  const original=jest.fn();
  const workspace={mount:original,endpointFor:jest.fn(({requestedMarket})=>'/pricing'+(requestedMarket?'/market/'+requestedMarket:'')),jsonRequest:jest.fn(async(_fetch,url)=>{
    const periodStart=url.split('periodStart=')[1];const marketCode=url.includes('/market/CM')?'CM':null;
    return {...activityModel,scope:marketCode?'MARKET':'GROUP',marketCode,periodStart};
  })};
  expect(install({KomerceCanonicalPricingWorkspace:workspace})).toBe(true);
  for(const requestedMarket of ['CM',null]){
    await workspace.mount({root,document:doc,requestedMarket,fetch:jest.fn()});
    expect(root.children).toHaveLength(1);
    expect(root.children[0].dataset.pricingEconomicCockpit).toBe('');
    expect(all(root).filter(x=>x.tag==='nav').flatMap(n=>n.children).filter(x=>x.tag==='button').map(x=>x.textContent)).toEqual(['Vue d’ensemble','Centres de coûts','Activité','Rentabilité','Refacturation marchés','Règles d’imputation']);
    expect(all(root).some(x=>x.tag==='legacy')).toBe(false);
  }
  expect(original).not.toHaveBeenCalled();
  expect(workspace.__economicV7V6Installed).toBe(true);
});

test('budget form is contextual and hidden for non-central readers',()=>{
  const base={...activityModel,centers:[{id:'a',label:'Centre'}],families:[{id:'f',center_id:'a',label:'Famille'}],posts:[{id:'p',center_id:'a',family_id:'f',label:'Poste',budget:{native:'100.0000',currency:'EUR',revision:2}}]};
  for(const central of [false,true]){
    const view=createV7CostCenters(doc,{...base,central},{reviseBudget:jest.fn()});
    find(view,'Ouvrir').click();find(view,'Poste').click();
    expect(Boolean(find(view,'Valider le budget'))).toBe(central);
  }
  const form=createV7BudgetForm(doc,base,base.posts[0],{reviseBudget:jest.fn()});
  expect(all(form).find(x=>x.name==='amountNative').value).toBe('100');
});

test('commitment forms expose only scoped canonical charge candidates and authorized actions',()=>{
  const base={...activityModel,centers:[{id:'a',label:'Centre'}],families:[{id:'f',center_id:'a',label:'Famille'}],posts:[{id:'p',center_id:'a',family_id:'f',label:'Poste',commitments:[{id:'k',currency:'EUR',remaining_native:'10.0000',evidence_ref:'Contrat'}],eligibleStructureFacts:[{id:'fact',currency:'EUR',remainingNative:'5.00',evidenceRef:'Facture'},{id:'other',currency:'KMF',remainingNative:'10.00',evidenceRef:'Autre devise'}]}]};
  for(const central of [false,true]){
    const view=createV7CostCenters(doc,{...base,central},{openCommitment:jest.fn(),moveCommitment:jest.fn()});
    find(view,'Ouvrir').click();find(view,'Poste').click();
    expect(Boolean(find(view,'Enregistrer l’engagement'))).toBe(central);
    expect(Boolean(find(view,'Libérer'))).toBe(central);
    expect(Boolean(find(view,'Consommer l’engagement'))).toBe(central);
    expect(all(view).some(x=>x.value==='other')).toBe(false);
  }
});

test('actual entry is available only for linked structure posts and authorized actors',()=>{
  const base={...activityModel,centers:[{id:'a',label:'Centre'}],families:[{id:'f',center_id:'a',label:'Famille'}],posts:[{id:'p',center_id:'a',family_id:'f',label:'Poste',acceptsStructureActual:true},{id:'q',center_id:'a',family_id:'f',label:'Opération',acceptsStructureActual:false}]};
  for(const central of [false,true]){
    const view=createV7CostCenters(doc,{...base,central},{openCommitment:jest.fn(),moveCommitment:jest.fn(),recordActual:jest.fn()});
    find(view,'Ouvrir').click();find(view,'Poste').click();
    expect(Boolean(find(view,'Enregistrer la charge'))).toBe(central);
    find(view,'Opération').click();
    expect(find(view,'Enregistrer la charge')).toBeUndefined();
  }
});

test('post creation is inside the selected family and absent for read-only readers',()=>{
  const base={...activityModel,centers:[{id:'a',label:'Centre'}],families:[{id:'f',center_id:'a',label:'Famille'}],resources:[{id:'r',center_id:'a',label:'Ressource locale'},{id:'r2',center_id:'b',label:'Ressource étrangère'}],posts:[]};
  for(const central of [false,true]){
    const view=createV7CostCenters(doc,{...base,central},{createPost:jest.fn()});
    find(view,'Ouvrir').click();
    expect(Boolean(find(view,'Créer le poste'))).toBe(central);
    expect(all(view).some(x=>x.value==='r2')).toBe(false);
  }
});

test('group profitability displays the server EUR result and never falls back to KMF when FX is unavailable',()=>{
 const period={periodStart:'2026-01-01',observations:0,physicalClosedCount:0};
 const groupPeriodResult={status:'PROVISIONAL',netSalesKmf:'899.98',variableCostKmf:'365.26',actualRiskKmf:'50.01',contributionKmf:'534.72',structureKmf:'200.12',resultKmf:'334.60',
 display:{currency:'EUR',fxStatus:'GOVERNED_FIXED_PARITY_PROJECTION',netSales:'1.83',variableCost:'0.74',actualRisk:'0.10',contribution:'1.09',structure:'0.41',result:'0.68'}};
 const model={profitability:{points:[],ranges:{month:period,quarter:period,ytd:period},groupPeriodResult}};
 expect(texts(createV6Profitability(doc,model))).toContain('0,68 EUR');
 expect(texts(createV6Profitability(doc,model))).not.toContain('334,6 KMF');
 groupPeriodResult.display={currency:'EUR',fxStatus:'FX_UNAVAILABLE',result:null};
 expect(texts(createV6Profitability(doc,model))).not.toContain('334,6 KMF');
 expect(texts(createV6Profitability(doc,model))).toContain('Projection monétaire indisponible : aucune substitution par la devise source.');
});

test('activity projection is read-only, scope currency and no KMF fallback when FX absent',()=>{
 const model={...activityModel,activityCurrencyProjection:{currency:'XAF',fxStatus:'GOVERNED_KMF_PROJECTION',amounts:{}}};
 const sources=activityModel.activity;
 const source=sources.purchaseTransportObservation.purchaseKmf;
 expect(typeof source).toBe('string');
 model.activityCurrencyProjection.amounts[source]='12345';
 const rendered=texts(createV6Activity(doc,model));
 expect(rendered).toContain('12\u202f345 XAF');
 expect(rendered.some(x=>/montants en XAF/.test(x))).toBe(true);
 model.activityCurrencyProjection={currency:'XAF',fxStatus:'FX_UNAVAILABLE',amounts:{}};
 const unavailable=texts(createV6Activity(doc,model));
 expect(unavailable).not.toContain('12\u202f345 XAF');
 expect(unavailable).toContain('Non disponible');
 expect(unavailable.filter(x=>/ KMF$/.test(x))).toEqual([]);
});

test('numeric structure evidence uses its projected amount, including zero, without fabricating a result',()=>{
 const o={periodStart:'2026-01-01',observations:0,physicalClosedCount:0};
 const model={activityCurrencyProjection:{currency:'EUR',fxStatus:'GOVERNED_KMF_PROJECTION',amounts:{'150':'0.30','100':'0.20','50':'0.10','0':'0.00'}},
   profitability:{points:[],ranges:{month:o,quarter:o,ytd:o},structureCoverage:{evidenceCount:2,groupSharedKmf:100,marketDirectKmf:50,recognizedKmf:150}}};
 const rendered=texts(createV6Profitability(doc,model));
 expect(rendered).toEqual(expect.arrayContaining(['0,30 EUR','0,20 EUR','0,10 EUR','Non calculable']));
 expect(rendered).not.toContain('150 KMF');
 model.profitability.structureCoverage.recognizedKmf=0;
 expect(texts(createV6Profitability(doc,model))).toContain('0,00 EUR');
 model.activityCurrencyProjection={currency:'EUR',fxStatus:'FX_UNAVAILABLE',amounts:{}};
 expect(texts(createV6Profitability(doc,model))).not.toContain('0,00 EUR');
 expect(texts(createV6Profitability(doc,model))).not.toContain('100 KMF');
});

test('preparation exposes budgets only by explicit server capability, not by central role',()=>{
  const base={...activityModel,preparationOnly:true,central:true,centers:[{id:'a',label:'Centre'}],families:[{id:'f',center_id:'a',label:'Famille'}],posts:[{id:'p',center_id:'a',family_id:'f',label:'Poste',budget:null,commitments:[],acceptsStructureActual:true}]};
  for(const budget of [true,false]){
    const view=createV7CostCenters(doc,{...base,costCapabilities:{budget,reference:false,commitment:false,actual:false,consume:false}},{reviseBudget:jest.fn(),openCommitment:jest.fn(),moveCommitment:jest.fn(),recordActual:jest.fn()});
    find(view,'Ouvrir').click();find(view,'Poste').click();
    expect(Boolean(find(view,'Valider le budget'))).toBe(budget);
    expect(find(view,'Enregistrer l’engagement')).toBeUndefined();
    expect(find(view,'Enregistrer la charge')).toBeUndefined();
  }
});

test('reference configuration is secondary to the grid and uses shared canonical inputs',()=>{
  const model={scope:'GROUP',central:true,centers:[{id:'a',label:'Hub'},{id:'b',label:'Services'}],families:[],posts:[],resources:[]};
  const actions={initializeReferences:jest.fn(),configureReference:jest.fn()};
  const view=createV7CostCenters(doc,model,actions);
  const grid=view.children.find(n=>n.className==='kmc-eco-center-panel');
  const config=view.children.find(n=>n.tag==='details');
  expect(all(grid).find(n=>n.tag==='tbody').children).toHaveLength(2);
  expect(view.children.indexOf(grid)).toBeLessThan(view.children.indexOf(config));
  expect(config.children[0].textContent).toBe('Configurer les centres');
  expect(config.open).toBeFalsy();
  expect(find(config,'Initialiser les centres, familles et postes')).toBeTruthy();
  const fields=all(config).filter(n=>n.tag==='input');
  expect(fields.map(n=>n.name)).toEqual(['code','label','reason']);
  expect(fields.every(n=>n.className==='kmc-filter-control')).toBe(true);
  expect(all(config).filter(n=>n.tag==='label').every(n=>n.className==='kmc-filter-field')).toBe(true);
  const readOnly=createV7CostCenters(doc,{...model,central:false},actions);
  expect(find(readOnly,'Initialiser les centres, familles et postes')).toBeUndefined();
  find(view,'Ouvrir').click();
  const detailConfig=view.children.find(n=>n.tag==='details');
  expect(detailConfig.children[0].textContent).toBe('Configurer ce centre');
  expect(detailConfig.open).toBeFalsy();
});
test('economic input layout is bounded and reuses canonical tokens without KPI styling',()=>{
  const css=fs.readFileSync(path.join(__dirname,'../../public/dashboards/canonical/css/pricing-economic-cockpit.css'),'utf8');
  expect(css).toMatch(/\.kmc-v7-budget-form\s*\{[^}]*grid-template-columns:repeat\(auto-fit/);
  expect(css).toMatch(/\.kmc-v7-budget-form\s*\{[^}]*max-width:760px/);
  expect(css).toMatch(/\.kmc-v7-budget-form\s*\{[^}]*var\(--kmc-line\)/);
  expect(css).toMatch(/\.kmc-v7-budget-form \.kmc-filter-field\s*\{[^}]*min-width:0/);
});

 test('V13 overview uses only server monetary projection and preserves unknowns',()=>{
 const {createV13Overview}=require('../../public/dashboards/canonical/js/pricing-economic-cockpit');
 const navigate=jest.fn();
 const model={...activityModel,profitability:{marketPeriodResult:{status:'PROVISIONAL',netSalesKmf:'999.99',display:{currency:'XAF',netSales:'1200',contribution:'0',structure:null,result:'-100'}}}};
 const view=createV13Overview(doc,model,navigate);
 expect(texts(view)).toContain('1\u202f200 XAF');expect(texts(view)).toContain('0 XAF');expect(texts(view)).toContain('-100 XAF');expect(texts(view)).toContain('Non disponible');expect(texts(view)).not.toContain('999,99 KMF');
 find(view,'Comprendre le résultat').click();expect(navigate).toHaveBeenCalledWith('profit');
 const missing=createV13Overview(doc,{...model,profitability:{marketPeriodResult:{status:'NOT_RECONCILED',netSalesKmf:'999.99'}}});
 expect(texts(missing)).toContain('Non disponible');expect(texts(missing)).not.toContain('999,99 KMF');
 });

 test('V13 exposes only six canonical center cards, never a legacy center drill-down',()=>{
 const analyticalCenters=[['PUR','Achats'],['LOG','Logistique'],['MKT','Marketing'],['SAL','Commercialisation'],['SAV','SAV'],['STR','Structure']].map(([code,label])=>({code,label}));
 const model={scope:'GROUP',referenceScope:'CENTRAL_ONLY',analyticalCenters,centers:[{id:'a',code:'LOG',label:'Logistique'},{id:'old',code:'HUB_CENTRAL',label:'Hub central'}]};
 const host=createV7CostCenters(doc,model);
 const grids=all(host).filter(n=>n.className==='kmc-eco-center-panel');
 expect(grids).toHaveLength(1);expect(all(grids[0]).find(n=>n.tag==='tbody').children).toHaveLength(6);
 expect(texts(host)).not.toContain('À qualifier · anciennes références (1)');
 expect(texts(host)).not.toContain('Hub central');
 expect(texts(host).filter(t=>t==='À configurer')).toHaveLength(5);
 expect(texts(host).some(t=>t.includes('consolidation des centres à rapprocher'))).toBe(true);
 expect(all(grids[0]).filter(n=>n.tag==='button')).toHaveLength(1);

 });

test("V13 separates audited complementary centers from canonical and legacy references",()=>{
 const analyticalCenters=["PUR","LOG","MKT","SAL","SAV","STR"].map(code=>({code,label:code}));
 for(const scope of ["GROUP","MARKET"]){
 const model={scope,marketCode:scope==="MARKET"?"KM":null,analyticalCenters,centers:[{id:"canonical",code:"LOG",label:"Logistique"},{id:"custom",code:"CUSTOM",label:"Centre complementaire",manuallyConfigured:true,is_active:false},{id:"legacy",code:"HUB_CENTRAL",label:"Ancien Hub",manuallyConfigured:false},{id:"unknown",code:"UNKNOWN",label:"Centre non audite"}],families:[{id:"f",center_id:"custom",label:"Famille complementaire"}],posts:[]};
 const host=createV7CostCenters(doc,model);
 const grids=all(host).filter(n=>n.className==="kmc-eco-center-panel");
 expect(grids.map(g=>all(g).find(n=>n.tag==='tbody').children.length)).toEqual([6,1]);
 expect(texts(host)).toContain("Centre complementaire");
 expect(texts(host)).not.toContain("Ancien Hub");
 expect(texts(host)).not.toContain("Centre non audite");
 find(grids[1],"Ouvrir").click();
 expect(texts(host)).toContain("Famille complementaire");
 }
});

test('V13 invoices reuse the canonical consumer with the selected scope and month',async()=>{
  const mountRefacturation=jest.fn(async(root)=>root.append(node('statement')));
  const scoped=createV7V6Tabs(doc,activityModel,'invoices',null,{mountRefacturation});
  await Promise.resolve();
  expect(mountRefacturation).toHaveBeenCalledTimes(1);
  expect(mountRefacturation).toHaveBeenCalledWith(expect.anything(),'CM','2026-01-01');
  expect(texts(scoped)).not.toContain('S1 · Maritime');
  mountRefacturation.mockClear();
  const group=createV7V6Tabs(doc,{...activityModel,scope:'GROUP',marketCode:null},'invoices',null,{mountRefacturation,allowedMarkets:['KM','CM']});
  expect(mountRefacturation).not.toHaveBeenCalled();
  const select=all(group).find(n=>n.tag==='select');
  expect(select.children.map(n=>n.value)).toEqual(['','KM','CM']);
  select.value='KM';select.change();
  await Promise.resolve();
  expect(mountRefacturation).toHaveBeenCalledWith(expect.anything(),'KM','2026-01-01');
});

test('central V13 rules are a scoped read-only reference, never active allocation claims',()=>{
  const model={...activityModel,analyticalCenters:[{code:'LOG',label:'Logistique'}],allocationReference:{version:'V13',status:'REFERENCE_ONLY',rules:[{centerCode:'LOG',family:'Hub',post:'Personnel Hub',mode:'CAPACITY',target:'Hub / période',basis:'Capacité normale',source:'Mesure'}]}};
  const view=createV7V6Tabs(doc,model,'rules');
  expect(texts(view)).toContain('Personnel Hub');
  expect(texts(view)).toContain('Charge intégrale de période ; sous-activité non isolée tant que la capacité est inconnue');
  expect(texts(view).some(s=>s.includes('ne vaut pas preuve de politique active'))).toBe(true);
  expect(find(view,'Valider')).toBeUndefined();
  find(view,'← Centres de coûts').click();expect(texts(view)).toContain('Centres de coûts');
});

test('Hub activity subview uses server evidence and is absent on a market scope',()=>{
 const data={status:'PARTIAL_REFERENCE_EVIDENCE',structureEvidence:{amountEur:'30.00'},posts:[{id:'hub',label:'Personnel Hub',centerCode:'LOG',structureEvidence:{amountEur:'30.00'}}]};
 const group=createV7V6Tabs(doc,{...activityModel,scope:'GROUP',hubActivity:data},'activity');
 find(group,'Activité du Hub').click();
 expect(texts(group)).toContain('Personnel Hub');expect(texts(group)).toContain('30,00 EUR');
 find(group,'Expéditions').click();expect(texts(group)).not.toContain('Personnel Hub');
 const market=createV7V6Tabs(doc,{...activityModel,scope:'MARKET',hubActivity:data},'activity');
 expect(find(market,'Activité du Hub')).toBeUndefined();expect(texts(market)).not.toContain('Personnel Hub');
});

test('Hub projection component exported for reuse by the V42 Gestion host',()=>{
 const {createV13HubActivity,createV13Refacturation}=require('../../public/dashboards/canonical/js/pricing-economic-cockpit');
 expect(typeof createV13Refacturation).toBe('function');
 const view=createV13HubActivity(doc,{scope:'MARKET',hubActivity:{posts:[{label:'Foreign Hub'}]}});
 expect(texts(view)).not.toContain('Foreign Hub');
 expect(texts(view)).toContain('Données Hub non disponibles.');
});

test('Gestion Hub adapter consumes the same scoped GET, rejects non-admin and never renders stale data',async()=>{
 const {mountV13HubManagement}=require('../../public/dashboards/canonical/js/pricing-economic-cockpit');
 const root=node('div'), pending=[];
 const workspace={endpointFor:()=>'/pricing',jsonRequest:jest.fn((...args)=>new Promise(resolve=>pending.push({resolve,args})))};
 const options={root,document:doc,workspace,fetch:()=>{},adminContext:{access:{allowedMarkets:['CM']}}};
 expect(await mountV13HubManagement({...options,user:{role:'agent_hub'}})).toBe(false);
 expect(workspace.jsonRequest).not.toHaveBeenCalled();
 const first=mountV13HubManagement({...options,user:{role:'admin'}});
 const period=all(root).find(n=>n.type==='month');
 const old=period.value+'-01';period.value='2026-03';period.change();
 pending[1].resolve({scope:'GROUP',marketCode:null,periodStart:'2026-03-01',hubActivity:{posts:[{label:'Current Hub'}]}});
 await Promise.resolve();await Promise.resolve();
 pending[0].resolve({scope:'GROUP',marketCode:null,periodStart:old,hubActivity:{posts:[{label:'Stale Hub'}]}});
 expect(await first).toBe(false);
 expect(texts(root)).toContain('Current Hub');expect(texts(root)).not.toContain('Stale Hub');
 expect(pending[1].args[1]).toBe('/pricing/cost-centers?periodStart=2026-03-01');
});

test('group center cards display consolidated amounts, keep edits central and show unclassified scope',()=>{
 const model={scope:'GROUP',referenceScope:'CENTRAL_ONLY',analyticalCenters:[{code:'LOG',label:'Logistique'}],centers:[{id:'central',code:'LOG',label:'Logistique',budgetSummary:{totalEur:'100.00'}}],consolidatedReferences:{centers:[{code:'LOG',label:'Logistique',budgetSummary:{totalEur:'300.00'},sourceScopes:['CENTRAL','KM']}],totals:{budgetSummary:{totalEur:'300.00'}},unclassified:{structureEvidence:{unmapped:2}}}};
 const host=createV7CostCenters(doc,model);
 expect(texts(host)).toContain('300,00 EUR');
 expect(texts(host)).toContain('Périmètres sources : CENTRAL, KM');
 expect(texts(host)).toContain('À qualifier · groupe');
 find(host,'Consulter référence centrale').click();
 expect(texts(host)).toContain('100,00 EUR');expect(texts(host)).not.toContain('300,00 EUR');
});

 test('V13 source costs use the server currency projection on cards and post details, preserving missing amounts',()=>{
 const freight={centerCode:'LOG',observedAmountKmf:'100.10',coveredShipments:1,totalShipments:2,coverage:'PARTIAL'};
 const customs={centerCode:'LOG',observedAmountKmf:null,coveredShipments:0,totalShipments:2,coverage:'NO_OBSERVATIONS'};
 const model={scope:'MARKET',marketCode:'CM',analyticalCenters:[{code:'LOG',label:'Logistique'}],centers:[{id:'a',code:'LOG',label:'Logistique'}],families:[{id:'f',center_id:'a',label:'Transport et douane'}],posts:[{id:'p',center_id:'a',family_id:'f',label:'Fret',sourceCostObservation:freight,acceptsStructureActual:false},{id:'q',center_id:'a',family_id:'f',label:'Douane',sourceCostObservation:customs,acceptsStructureActual:false}],sourceCostObservations:{FRET:freight,DOUANE:customs},activityCurrencyProjection:{currency:'XAF',fxStatus:'GOVERNED_KMF_PROJECTION',amounts:{'100.10':'133'}}};
 const host=createV7CostCenters(doc,model);
 find(host,'Ouvrir').click();
 expect(texts(host)).toContain('133 XAF · 1/2 expéditions');
 expect(texts(host)).toContain('Aucune observation documentée');
 expect(texts(host)).not.toContain('100,1 KMF');
 find(host,'Fret').click();
 expect(texts(host)).toContain('Coût source observé · réception relais');
 expect(texts(host)).toContain('133 XAF · 1/2 expéditions');
 find(host,'Douane').click();
 expect(texts(host)).toContain('Aucune observation documentée');
 });

test('ECO : la vue d’ensemble affiche progression et prochaine action, sans 7e onglet, et navigue vers l’onglet existant', async () => {
  const journey = { steps: [{ id: 'ECO.02', label: 'Complétude des centres de coûts', tab: 'centers', status: 'TODO', detail: '1 référence canonique manquante.' }],
    progress: { done: 3, total: 12 }, next_action: { step: 'ECO.02', tab: 'centers', label: 'Complétude des centres de coûts' },
    availability: { policy_approved: false, observations_mature: false, real_result_available: false } };
  const loadEcoJourney = jest.fn().mockResolvedValue(journey);
  const view = createV7V6Tabs(doc, activityModel, 'overview', null, { loadEcoJourney });
  expect(all(view).filter(x => x.tag === 'nav').flatMap(n => n.children)).toHaveLength(6);
  await new Promise(r => setImmediate(r));
  expect(loadEcoJourney).toHaveBeenCalledTimes(1);
  expect(texts(view)).toContain('Parcours économique · 3 / 12 étapes');
  expect(texts(view)).toContain('Politique non approuvée');
  expect(texts(view)).toContain('Résultat réel indisponible');
  expect(texts(view)).toContain('ECO.02 · Complétude des centres de coûts');
  expect(texts(view)).toContain('Compléter les six centres de coûts canoniques et leurs responsables.');
  const next = all(view).find(x => x.tag === 'button' && String(x.textContent).startsWith('Ouvrir l’atelier Centres de coûts'));
  next.click();
  expect(texts(view).some(t => t.startsWith('Parcours économique ·'))).toBe(false);
  expect(texts(view)).toContain('Activité de la période'.length ? texts(view).find(t => t === 'Budgets, engagements, dépenses') : '');
});

test('ECO : sans lecture du parcours, l’onglet reste inchangé', () => {
  const view = createV7V6Tabs(doc, activityModel, 'overview', null, {});
  expect(texts(view).some(t => String(t).startsWith('Parcours économique'))).toBe(false);
});

test('ECO forms V3 : un seul kit, marqueur kmc-eco-form, valeur actuelle distincte, motif contextualisé',()=>{
  const base={...activityModel,periodStart:'2026-12-01',centers:[{id:'a',label:'Centre'}],families:[{id:'f',center_id:'a',label:'Famille'}],posts:[{id:'p',center_id:'a',family_id:'f',label:'Salaires',budget:{native:'100.0000',currency:'XAF',revision:2}}]};
  const form=createV7BudgetForm(doc,base,base.posts[0],{reviseBudget:jest.fn()});
  expect(form.className).toBe('kmc-v7-budget-form kmc-eco-form');
  const labels=all(form).filter(n=>n.tag==='label').map(n=>n.textContent);
  expect(labels).toEqual(['Montant proposé (montant natif)','Devise (code ISO 4217)','Prévision','Motif']);
  expect(texts(form)).toContain('Valeur actuelle : 100 XAF (révision 2)');
  expect(texts(form).some(t=>/Motif de la révision du poste « Salaires » pour 2026-12-01/.test(t))).toBe(true);
  expect(all(form).find(x=>x.name==='currency').maxLength).toBe(3);
});
test('ECO forms V3 : aucune valeur actuelle inventée sans budget ; soumission invalide = retour homogène sans appel',async()=>{
  const post={id:'p',label:'Poste'};const reviseBudget=jest.fn();
  const form=createV7BudgetForm(doc,{periodStart:'2026-12-01'},post,{reviseBudget});
  expect(texts(form)).toContain('Valeur actuelle : Aucun budget enregistré');
  await form.submit({preventDefault(){}});
  expect(reviseBudget).not.toHaveBeenCalled();
  expect(texts(form)).toContain('Montant, devise ou motif invalide.');
});
test('ECO forms V3 : CSS unique à bloc marqué, champs 40/44 px par token, sans doublon V2',()=>{
  const css=fs.readFileSync(path.join(__dirname,'../../public/dashboards/canonical/css/pricing-economic-cockpit.css'),'utf8');
  const tokens=fs.readFileSync(path.join(__dirname,'../../public/dashboards/canonical/css/tokens.css'),'utf8');
  expect(tokens).toMatch(/--kmc-field-h:\s*40px/);expect(tokens).toMatch(/max-width:\s*767px\)\s*\{\s*:root\s*\{\s*--kmc-field-h:\s*44px/);
  expect(css).toMatch(/min-height:var\(--kmc-field-h\)/);
  expect(css).not.toContain('V44_ECO_FORMS_V2');
  expect((css.match(/V44_ECO_FORMS_V3/g)||[]).length).toBe(1);
  expect(css).not.toMatch(/body\[data-v44-atelier-embedded="1"\] :is\(\.kmc-v7-budget-form/);
});

test('Offre locale V44 : publier/suspendre/réceptionner depuis le poste, origine visible, lecture seule sans can_manage',async()=>{
  const {createLocalOfferPanel}=require('../../public/dashboards/canonical/js/pricing-economic-cockpit');
  const data={can_manage:true,stock:[{product_id:'p1',name:'Savon',qty_physical:4,commercial_exposure:'DISABLED'},{product_id:'p2',name:'Huile',qty_physical:2,commercial_exposure:'ENABLED'}],relais:[{id:'r1',name:'Relais A'}]};
  const actions={loadLocalOffer:jest.fn(async()=>data),setLocalExposure:jest.fn(async()=>({})),declareLocalReceipt:jest.fn(async()=>({}))};
  const panel=createLocalOfferPanel(doc,actions);await new Promise(r=>setTimeout(r,0));
  const toggles=all(panel).filter(n=>n.dataset&&n.dataset.localOfferToggle);
  expect(toggles.map(n=>n.textContent)).toEqual(['Publier','Suspendre']);
  expect(texts(panel).some(t=>/origine : stock local/.test(t))).toBe(true);
  await toggles[0].click();expect(actions.setLocalExposure).toHaveBeenCalledWith('p1','ENABLED');
  const form=all(panel).find(n=>n.tag==='form');
  expect(form.dataset.ecoCategory).toBe('OFFRE_LOCALE');
  expect(all(form).filter(n=>n.name).map(n=>n.name)).toEqual(['product_search','product_id','sku_id','relais_id','qty_received','proof_ref']);
  const set=(n,v)=>{all(form).find(x=>x.name===n).value=v;};
  await form.submit({preventDefault(){}});expect(actions.declareLocalReceipt).not.toHaveBeenCalled();
  set('product_id','p1');set('relais_id','r1');set('qty_received','3');set('proof_ref','BL-1');
  await form.submit({preventDefault(){}});
  expect(actions.declareLocalReceipt).toHaveBeenCalledWith({product_id:'p1',relais_id:'r1',qty_received:3,proof_ref:'BL-1'},expect.any(String));
  data.can_manage=false;
  const ro=createLocalOfferPanel(doc,actions);await new Promise(r=>setTimeout(r,0));
  expect(all(ro).some(n=>n.dataset&&n.dataset.localOfferToggle)).toBe(false);expect(all(ro).some(n=>n.tag==='form')).toBe(false);
});
test('Stock local : recherche par nom, référence ou SKU ; l’identifiant technique n’est jamais affiché',async()=>{
  const {createLocalOfferPanel}=require('../../public/dashboards/canonical/js/pricing-economic-cockpit');
  const uid='11111111-2222-4333-8444-555555555555',k1='aaaaaaaa-2222-4333-8444-555555555555';
  const actions={loadLocalOffer:jest.fn(async()=>({can_manage:true,stock:[],relais:[{id:'r1',name:'Relais A'}]})),declareLocalReceipt:jest.fn(async()=>({})),
    searchLocalProducts:jest.fn(async()=>({products:[{id:uid,product_ref:'KPR-000068',name:'Carnet',skus:[{id:k1,sku:'CAR-1',options:{Couleur:'Bleu'}},{id:'k2',sku:'CAR-2'}]}]}))};
  const panel=createLocalOfferPanel(doc,actions);await new Promise(r=>setTimeout(r,0));
  const form=all(panel).find(n=>n.tag==='form'),by=n=>all(form).find(x=>x.name===n);
  by('product_search').value='car-1';by('product_search').input();await new Promise(r=>setTimeout(r,350));
  expect(actions.searchLocalProducts).toHaveBeenCalledWith('car-1');expect(by('product_id').value).toBe(uid);expect(by('sku_id').value).toBe(k1);
  expect(texts(panel).some(t=>t.includes('Carnet · KPR-000068'))).toBe(true);expect(texts(panel).some(t=>t.includes(uid)||t.includes(k1))).toBe(false);
});
test('Offre locale V44 : création native d\u2019offre physique, prestataires qualifiés seuls, brouillon non publié, origine visible',async()=>{
  const {createLocalOfferPanel}=require('../../public/dashboards/canonical/js/pricing-economic-cockpit');
  const actions={loadLocalOffer:jest.fn(async()=>({can_manage:true,stock:[],relais:[]})),
    loadLocalPhysicalOffers:jest.fn(async()=>({providers:[{id:'f1',name:'Atelier A',status:'active'},{id:'f2',name:'Atelier B',status:'pending'}],offers:[{id:'o1',provider_id:'f1',title:'Pose',status:'draft',commercial_exposure:'DISABLED'}]})),
    createLocalPhysicalOffer:jest.fn(async()=>({}))};
  const panel=createLocalOfferPanel(doc,actions);await new Promise(r=>setTimeout(r,0));await new Promise(r=>setTimeout(r,0));
  const section=all(panel).find(n=>n.dataset&&n.dataset.localPhysicalOffers!==undefined);expect(section).toBeTruthy();
  expect(texts(panel).some(t=>/origine : prestataire local · non publiée · brouillon/.test(t))).toBe(true);
  const form=all(panel).find(n=>n.tag==='form'&&n.dataset&&n.dataset.localPhysicalOfferCreate!==undefined);
  expect(form.dataset.ecoCategory).toBe('OFFRE_LOCALE');
  expect(all(form).filter(n=>n.name).map(n=>n.name)).toEqual(['provider_id','title','product_search','product_id','sku_id','zone','description']);
  expect(JSON.stringify(all(form).find(n=>n.name==='provider_id').options||all(form).find(n=>n.name==='provider_id').children||'')).not.toMatch(/Atelier B/);
  const set=(n,v)=>{all(form).find(x=>x.name===n).value=v;};
  await form.submit({preventDefault(){}});expect(actions.createLocalPhysicalOffer).not.toHaveBeenCalled();
  set('provider_id','f1');set('title','Installation clim');set('product_id','p1');
  await form.submit({preventDefault(){}});
  expect(actions.createLocalPhysicalOffer).toHaveBeenCalledWith({provider_id:'f1',title:'Installation clim',product_id:'p1'},expect.any(String));
});
test('ECO forms : chaque formulaire expose data-eco-category stable',()=>{
  const base={...activityModel,periodStart:'2026-12-01',centers:[{id:'a',label:'Centre'}],families:[{id:'f',center_id:'a',label:'Famille'}],posts:[{id:'p',center_id:'a',family_id:'f',label:'Poste',budget:{native:'1',currency:'EUR',revision:1}}]};
  expect(createV7BudgetForm(doc,base,base.posts[0],{}).dataset.ecoCategory).toBe('BUDGET');
});

test('mode assistant ECO : file ECO.01-12, zone de validation, préférence mémorisée, boutons natifs ; sans assistant = atelier seul',async()=>{
  const store={'kmc.eco.assistant':'on'};const d={createElement:node,defaultView:{localStorage:{getItem:k=>store[k]??null,setItem:(k,v)=>{store[k]=v;}}}};
  const steps=Array.from({length:12},(_,i)=>({id:'ECO.'+String(i+1).padStart(2,'0'),label:'E'+i,status:i<2?'DONE':i===2?'TODO':'LATER'}));
  const actions={assist:true,assistState:{selected:null,paused:false},loadEcoJourney:jest.fn(async()=>({steps,progress:{done:2,total:12},availability:{}})),recordEcoValidation:jest.fn()};
  const view=createV7V6Tabs(d,activityModel,'overview',null,actions);
  await new Promise(r=>setTimeout(r,0));
  const has=a=>all(view).filter(x=>x.dataset&&a in x.dataset);
  expect(has('ecoAssist')).toHaveLength(1);expect(has('ecoStep')).toHaveLength(12);expect(has('ecoValidate')).toHaveLength(1);expect(has('ecoValidate')[0].disabled).toBe(false);
  expect(actions.loadEcoJourney).toHaveBeenCalledTimes(1);
  const toggle=has('ecoAssistToggle')[0];toggle.checked=false;toggle.change();expect(store['kmc.eco.assistant']).toBe('off');
  expect(has('ecoAssist')[0].dataset.ecoAssistMode).toBe('off');
  // V44 : assistant facultatif, DECOCHE par defaut ; la preference memorisee prime
  const fresh={createElement:node,defaultView:{localStorage:{getItem:()=>null,setItem(){}}}};
  const dflt=createV7V6Tabs(fresh,activityModel,'overview',null,actions);await new Promise(r=>setTimeout(r,0));expect(all(dflt).filter(x=>x.dataset&&'ecoAssist' in x.dataset)[0].dataset.ecoAssistMode).toBe('off');
  const plain=createV7V6Tabs(d,activityModel,'overview',null,{});expect(all(plain).filter(x=>x.dataset&&'ecoAssist' in x.dataset)).toHaveLength(0);
});

test('mode assistant ECO : un redessin entre le clic et le changement ne recoche pas la case',async()=>{
  const store={'kmc.eco.assistant':'on'};const d={createElement:node,defaultView:{localStorage:{getItem:k=>store[k]??null,setItem:(k,v)=>{store[k]=v;},removeItem:k=>{delete store[k];}}}};
  const actions={assist:true,assistState:{selected:null,market:'CM'},loadEcoJourney:async()=>({steps:[{id:'ECO.02',label:'Centres',status:'TODO',tab:'centers'}],progress:{done:0,total:1},availability:{},cost_centers:{canonical_missing:['LOG'],awaiting_owner:['LOG']}})};
  const view=createV7V6Tabs(d,{...activityModel,costCapabilities:{reference:true},centers:[{id:'c1',code:'LOG',label:'Logistique'}]},'overview',null,actions);
  await new Promise(r=>setTimeout(r,0));
  const one=a=>all(view).find(x=>x.dataset&&a in x.dataset);
  // Étape sans validation possible : « Me guider » remplace un bouton grisé, et nomme le centre à affecter.
  expect(one('ecoValidate')).toBeUndefined();expect(one('ecoGuide')).toBeTruthy();
  expect(texts(view).join(' ')).toMatch(/Affecter le responsable.*Logistique/);
  one('ecoPause').click();expect(store['kmc.eco.assistant.pause.CM']).toBe('1');
  const toggle=one('ecoAssistToggle');toggle.checked=false;one('ecoPause').click();
  expect(toggle.checked).toBe(false);toggle.change();expect(one('ecoAssist').dataset.ecoAssistMode).toBe('off');
});
