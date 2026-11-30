/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
// V35 : HUB_KOMBOX_DIRECT remplace HUB_CUSTOMER_BAG + HUB_KOM_BOX pour M01, M03, N16, N20, N36 (aucun sac dans le flux normal).
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {graphFor,STAGE_IDS}=require('../../scripts/recette/canonical/stage-registry');
const chromium=require('../../scripts/recette/canonical/chromium-policy');
const ROOT=path.resolve(__dirname,'../..');
const read=f=>fs.readFileSync(path.join(ROOT,f),'utf8');
const SCRIPT='scripts/recette/g6-hub-kombox-direct-chromium.js';

describe('HUB_KOMBOX_DIRECT : une étape, un vrai geste Chromium, aucun sac',()=>{
 test.each(['M01','M03','N16','N20','N36'])('%s passe par HUB_KOMBOX_DIRECT et jamais par un sac ni une KOM-BOX liée à un sac',scenario=>{
  const order=graphFor(scenario).order;
  expect(order).toContain('HUB_KOMBOX_DIRECT');
  expect(order.indexOf('HUB_KOMBOX_DIRECT')).toBe(order.indexOf('HUB_RECEIVING_READBACK')+1);
  expect(order).not.toContain('HUB_CUSTOMER_BAG');
  expect(order).not.toContain('HUB_KOM_BOX');
 });
 test('l’expédition exige la KOMBOX directe',()=>{
  expect(STAGE_IDS[STAGE_IDS.indexOf('HUB_SHIPMENT')-1]).toBe('HUB_KOMBOX_DIRECT');
  expect(require('../../scripts/recette/canonical/stages/HUB_SHIPMENT').requires).toEqual(['HUB_KOMBOX_DIRECT']);
 });
 test('le script compile, garde le staging propriétaire et la politique Chromium',()=>{
  const source=read(SCRIPT);
  expect(()=>new vm.Script(source,{filename:SCRIPT})).not.toThrow();
  for(const needle of ['G6_DYNAMIC_FRESH_ORDER',"GITHUB_ACTOR===env.GITHUB_REPOSITORY_OWNER","KOMERCE_ENV==='staging'",'G6_CANONICAL_DB_FINGERPRINT',
   "['M01','M03'].includes(env.G6_CANONICAL_SCENARIO)",'marketProfile(process.env)'])expect(source).toContain(needle);
  expect(()=>chromium.assertGestureSourceUsesHelper(path.join(ROOT,SCRIPT))).not.toThrow();
  expect(()=>chromium.assertTraceStartsAfterAuth(path.join(ROOT,SCRIPT))).not.toThrow();
  expect(chromium.sqlWriteTables(source)).toEqual([]);
 });
 test('gestes : création avec QR dès la création, fill MANUAL (alias tapé) ou SCAN, une unité à la fois, poids avant fermeture, aucun appel sac',()=>{
  const s=read(SCRIPT);
  expect(s).toContain("API+'/boxes'");expect(s).toContain("'/fill'");expect(s).toContain("'/close'");
  expect(s).toContain('b.evidence_method===METHOD');expect(s).toContain("METHOD==='MANUAL'");expect(s).toContain('Number(b.quantity)===1');
  expect(s).toContain('[data-hub-box-weight]');expect(s).toContain('weight_kg');
  expect(s).toContain('G6_KOMBOX_DIRECT_BOX_QR_NOT_AT_CREATION');
  expect(s).not.toMatch(/\/bags|put-bag-in-box|create-customer-bag/);
 });
 test('l’oracle d’expédition ne fabrique ni sac ni lien sac-KOMBOX en mode direct',()=>{
  const s=read('scripts/recette/g6-hub-shipment-chromium.js');
  expect(s).toContain("const DIRECT=!M06&&env.G6_DYNAMIC_FRESH_ORDER==='1'");
  expect(s).toContain('G6_KOMBOX_DIRECT_CUSTODY_INVALID');expect(s).toContain('G6_KOMBOX_DIRECT_LINEAGE_INVALID');
 });
 test('les scripts de sac et de KOM-BOX liée à un sac ne sont plus des étapes du parcours',()=>{
  expect(fs.existsSync(path.join(ROOT,'scripts/recette/g6-hub-customer-bag-chromium.js'))).toBe(false);
  expect(fs.existsSync(path.join(ROOT,'scripts/recette/g6-hub-kom-box-chromium.js'))).toBe(false);
  expect(chromium.validateStageModuleSources()).toBe(STAGE_IDS.length);
 });
 test('paramètres effectifs de preuve : SCAN nominal, MANUAL seulement pour N36 ou demande explicite',()=>{
  const {komboxEvidenceMethod}=require('../../scripts/recette/canonical/real-buyer-cash-adapters');
  for(const scenario of ['M01','M03','N16','N20'])expect(komboxEvidenceMethod(scenario,{})).toBe('SCAN');
  expect(komboxEvidenceMethod('N36',{})).toBe('MANUAL');
  expect(komboxEvidenceMethod('M01',{G6_KOMBOX_EVIDENCE_METHOD:'MANUAL'})).toBe('MANUAL');
  expect(komboxEvidenceMethod('M01',{G6_KOMBOX_EVIDENCE_METHOD:'autre'})).toBe('SCAN');
  const script=read(SCRIPT);
  expect(script).toContain("const METHOD=env.G6_KOMBOX_EVIDENCE_METHOD==='MANUAL'?'MANUAL':'SCAN'");
  expect(script).toContain("METHOD==='SCAN'?qr:alias"); // SCAN : le QR complet est tapé dans le champ du lecteur
  expect(read('scripts/recette/canonical/real-buyer-cash-adapters.js')).toContain('G6_KOMBOX_EVIDENCE_METHOD:komboxEvidenceMethod(SCENARIO,env)');
 });
});
