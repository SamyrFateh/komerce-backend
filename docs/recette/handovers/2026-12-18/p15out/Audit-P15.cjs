'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict'),vm=require('node:vm');
const root=process.argv[2];if(!root)throw Error('P15_ROOT_REQUIRED');const m=JSON.parse(fs.readFileSync(path.join(__dirname,'manifest.json'),'utf8'));const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
for(const [p,h] of Object.entries(m.sources))assert.equal(hash(fs.readFileSync(path.join(root,p))),h,'P15_SOURCE_DRIFT '+p);for(const [p,h] of Object.entries(m.candidates)){const b=fs.readFileSync(path.join(__dirname,p));assert.equal(hash(b),h,'P15_CANDIDATE_DRIFT '+p);new vm.Script(b.toString('utf8'));}
let n=0;function test(label,fn){fn();n++;console.log('[PASS MODEL] '+label);}
const src=p=>fs.readFileSync(path.join(root,p),'utf8');const has=(p,terms)=>{for(const t of terms)assert.ok(src(p).includes(t),p+' '+t);};
const {computePrices}=require(path.join(root,'services/pricing-output.js'));
const base={variable_cost_estimated_kmf:10000,risk_provision_estimated_kmf:0,structure_allocation_reference_kmf:2000};
const cat={default_margin_pct:40},finance={minimum_safety_margin_pct:10};
const a=computePrices(base,cat,finance),b=computePrices({...base,variable_cost_estimated_kmf:12000},cat,finance),c=computePrices({...base,structure_allocation_reference_kmf:8000},cat,finance),d=computePrices(base,{default_margin_pct:50},finance);
test('N1/N2 : cout variable en hausse => plancher en hausse',()=>assert.ok(b.minimum_safe_price_kmf>a.minimum_safe_price_kmf));
test('N3 : structure non reinjectee dans le plancher',()=>assert.deepEqual(a,c));
test('Marge cible : repere economique change, plancher inchange',()=>{assert.equal(a.minimum_safe_price_kmf,d.minimum_safe_price_kmf);assert.ok(d.recommended_price_kmf>a.recommended_price_kmf);});
console.log('[EXEMPLE MODEL] '+JSON.stringify({baseline:a,variable:b,structure:c,targetMargin:d}));
test('Centres : initialise / references / famille / budget / engagements / reel',()=>has('routes/admin-pricing-workspace.js',['/cost-centers/initialize','/cost-centers/references','/cost-centers/families/:familyId/posts','/budget-revisions','/commitments','/actuals']));
test('Simulation : meme moteur, aucun apply, persisted false',()=>{has('routes/admin-pricing-workspace.js',["'/market/:marketCode/simulate-impact'",'workspace.simulateImpact']);has('services/pricing-workspace.js',['pricingEngine.recommend(input, { config: baseConfig })','pricingEngine.recommend(input, { config: scenario })','persisted: false']);});
test('Administration centrale : creation, activation, suspension, lead, tarifs',()=>has('routes/admin-market-control-plane.js',["router.post('/',",'/:marketCode/lifecycle','/:marketCode/assignment/status','/:marketCode/assignment/replace-lead','/:marketCode/storefront','/:marketCode/transport-sale-rates/:rateKey','/:marketCode/delivery-attestations']));
test('Reseau : relais et prestataires, gestion distincte',()=>{has('routes/market-delegation-network.js',["router.post('/markets/:marketCode/network/relais'","router.put('/markets/:marketCode/network/relais/:relaisId'"]);has('routes/market-delegation-provider.js',['/network/providers/:providerId/suspend','/network/providers/:providerId/activate']);});
test('Equipe : invitation, attribution, retrait',()=>has('routes/market-delegation-team.js',['/team/invitations','/team/:membershipId/capabilities',"router.delete('/markets/:marketCode/team/:membershipId'"]));
test('Prix catalogue : brouillon, activation et changement atomique',()=>has('routes/admin-pricing-workspace.js',['/local-price/price-preview','/local-price/activate','/local-price/change-active']));
console.log(JSON.stringify({verdict:'P15_SOURCE_MODEL_PASS',checks:n,businessWrites:0,certified:false}));
