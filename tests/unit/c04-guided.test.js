/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const D='../../scripts/recette/local/c04-guided/';
const M=require(D+'model.cjs'),S=require(D+'server.cjs'),O=require(D+'oracles.cjs'),T=require(D+'proof-transport.cjs');
const id={campaign:'TEST01',scope:'GOLDEN_LOCAL'};
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'c04-'));
const passAll=(s,m,n)=>{for(const x of M.STEPS.slice(0,n))s.steps[m+'/'+x.id]={tech:{verdict:'PASS',hash:'h',pg:{po_ids:[1,2,3].map(i=>m+i)}},human:{verdict:'PASS',tech_hash:'h'}};};
describe('C04 guide',()=>{
 test('9 produits distincts, 3 par marché, 14 étapes guidées',()=>{
  const all=Object.keys(M.MARKETS).flatMap(m=>M.products('TEST01',m));
  expect(new Set(all.map(p=>p.supplier)).size).toBe(9);expect(new Set(all.map(p=>p.unit_ref)).size).toBe(9);
  expect(M.STEPS.map(s=>s.n).sort((a,b)=>a-b)).toEqual([...Array(14)].map((_,i)=>i+1));expect(M.STEPS.every(s=>s.do.length>1&&s.http)).toBe(true);
 });
 test('le journal est repris à l’identique et refuse altération ou autre identité',()=>{
  const d=temp(),j=M.journal(d,id);j.append('TECH',{market:'KM',step:'BUYER',verdict:'PASS'});
  expect(M.journal(d,id).read()).toHaveLength(2);
  expect(()=>M.journal(d,{...id,scope:'CJ_NATIVE'})).toThrow('C04_CAMPAIGN_IDENTITY_DRIFT');
  fs.writeFileSync(j.file,fs.readFileSync(j.file,'utf8').replace('"PASS"','"FAIL"'));expect(()=>M.journal(d,id)).toThrow('C04_JOURNAL_CORRUPT');
 });
 test('une seconde commande pour le même marché est refusée',()=>{
  expect(()=>M.state([{type:'BIND',data:{market:'KM',order_id:'a'}},{type:'BIND',data:{market:'KM',order_id:'b'}}])).toThrow('C04_ORDER_IDENTITY_DRIFT');
 });
 test('technique et humain sont deux validations distinctes',()=>{
  const t={verdict:'PASS',hash:'h'};
  expect(M.verdict({tech:t})).toBe('NOT_PROVEN');expect(M.verdict({human:{verdict:'PASS',tech_hash:'h'}})).toBe('NOT_PROVEN');
  expect(M.verdict({tech:t,human:{verdict:'PASS',tech_hash:'ancien'}})).toBe('NOT_PROVEN');expect(M.verdict({tech:t,human:{verdict:'FAIL',tech_hash:'h'}})).toBe('FAIL');
  expect(M.verdict({tech:t,human:{verdict:'PASS',tech_hash:'h'}})).toBe('PASS');
 });
 test('étape suivante fermée tant que la précédente n’est pas validée',()=>{
  const s=M.state([]);expect(S.openable(s,'KM','BUYER')).toBe(true);expect(S.openable(s,'KM','RELAY_CASH')).toBe(false);passAll(s,'KM',1);expect(S.openable(s,'KM','RELAY_CASH')).toBe(true);expect(S.openable(s,'CM','RELAY_CASH')).toBe(false);
 });
 test('clôture seulement à 9 PO et 42 étapes',()=>{
  const s=M.state([]);passAll(s,'KM',14);passAll(s,'CM',14);passAll(s,'CG',13);expect(M.summary(s).verdict).toBe('NOT_PROVEN');passAll(s,'CG',14);expect(M.summary(s)).toMatchObject({verdict:'PASS',po_pass:9,steps_pass:42});
 });
 test('la preuve HTTP exige les 3 PO distinctes du bon marché',()=>{
  const st=M.step('COMMITMENT'),h=(p,market='KM',status=201)=>({market,status,method:'POST',path:'/api/purchasing/po/'+p+'/authorize-commitment'});
  expect(S.httpProof({http:[h(1),h(1),h(2)]},'KM',st).ok).toBe(false);expect(S.httpProof({http:[h(1),h(2),h(3,'CM')]},'KM',st).ok).toBe(false);expect(S.httpProof({http:[h(1),h(2),h(3,'KM',409)]},'KM',st).ok).toBe(false);expect(S.httpProof({http:[h(1),h(2),h(3)]},'KM',st).ok).toBe(true);
 });
 test('réseau : uniquement P16 local, jamais M06',()=>{
  expect(S.localUrl('http://127.0.0.1:3918/admin')).toBe(true);for(const u of ['http://127.0.0.1:3917/admin','https://komerce.co/','http://127.0.0.1:3918.evil.test/','file:///c:/x'])expect(S.localUrl(u)).toBe(false);
 });
 test('deux commandes portant les produits de la campagne bloquent',async()=>{
  await expect(O.findOrder({query:async()=>({rows:[{id:1},{id:2}]})},'TEST01','KM')).rejects.toThrow('C04_COMMANDE_EN_DOUBLE');
 });
 test('le stockage simulé ne s’arme que sur P16 et ne répond qu’à ses adresses',async()=>{
  const env={NODE_ENV:'test',KOMERCE_ENV:'test',PORT:'3918',KOMERCE_LOCAL_RECIPE_ENABLED:'1',DATABASE_URL:'postgres://postgres:x@127.0.0.1:5433/komerce_p16_test',IMAGEKIT_PRIVATE_KEY:'LOCAL-RECIPE-NO-NETWORK'};
  expect(T.armed(env)).toBe(true);for(const k of [{PORT:'3917'},{KOMERCE_ENV:'staging'},{RAILWAY_X:'1'},{IMAGEKIT_PRIVATE_KEY:'reel'},{DATABASE_URL:'postgres://postgres:x@127.0.0.1:5433/komerce_m06_test'}])expect(T.armed({...env,...k})).toBe(false);
  expect(await T.reply('https://api.cjdropshipping.com/x',{method:'POST'})).toBeNull();
 });
 test('aucune écriture SQL dans le guide',()=>{
  for(const f of ['oracles.cjs','server.cjs','prepare.cjs','model.cjs'])expect(fs.readFileSync(path.join(__dirname,D,f),'utf8')).not.toMatch(/\b(INSERT INTO|UPDATE\s+\w+\s+SET|DELETE FROM|TRUNCATE)\b/i);
 });
});
