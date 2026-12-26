/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),zlib=require('node:zlib');
const D='../../scripts/recette/local/c04-guided/',DIR=path.join(__dirname,D);
const M=require(D+'model.cjs'),C=require(D+'autopilot.cjs'),O=require(D+'oracles.cjs'),S=require(D+'server.cjs'),G=require(D+'gestes.cjs'),L=require(D+'lanceur.cjs');
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'cert-'));
const ok={oracle:{verdict:'PASS',missing:[]},http:{ok:true},capture:{file:'x'}};
describe('Certification Chromium',()=>{
 test('PASS exige PostgreSQL, HTTP observé et capture ; aucune preuve ne remplace les autres',()=>{
  expect(C.stepVerdict(ok).verdict).toBe('PASS');expect(C.stepVerdict({...ok,http:{ok:false}}).verdict).toBe('NOT_PROVEN');expect(C.stepVerdict({...ok,capture:null}).verdict).toBe('NOT_PROVEN');
  expect(C.stepVerdict({...ok,oracle:{verdict:'NOT_PROVEN',missing:['X']}}).verdict).toBe('NOT_PROVEN');expect(C.stepVerdict({...ok,oracle:{verdict:'FAIL',missing:['X']},error:'Y'}).verdict).toBe('FAIL');expect(C.stepVerdict({}).verdict).toBe('NOT_PROVEN');
  expect(C.stepVerdict({...ok,oracle:{verdict:'NOT_PROVEN',missing:[]},error:'ECRAN'})).toMatchObject({verdict:'BLOCKED',missing:['ECRAN']});
 });
 test('matrice : 3 marchés × 3 circuits, une étape non jouée n’est jamais PASS',()=>{
  const rows=C.matrix(M.state([]));expect(rows).toHaveLength(3*(15+7+17));expect(rows.every(r=>r.verdict==='NOT_PROVEN'&&r.missing[0]==='ETAPE_NON_EXECUTEE')).toBe(true);
  const one=C.matrix(M.state([{type:'TECH',data:{market:'CM~LOCAL',step:'BUYER',verdict:'PASS',missing:[]}}]));expect(one.filter(r=>r.verdict==='PASS').map(r=>[r.market,r.circuit,r.step])).toEqual([['CM','LOCAL','BUYER']]);
  expect(C.matrix(M.state([{type:'TECH',data:{market:'CM',step:'BUYER',verdict:'SUPER',missing:[]}}])).some(r=>r.verdict==='SUPER')).toBe(false);
 });
 test('chaque circuit a ses propres produits et ses propres étapes',()=>{
  const refs=['IMPORT','LOCAL','MIXED'].flatMap(c=>M.products('TEST01','CM',c).map(p=>p.unit_ref));expect(new Set(refs).size).toBe(6);
  expect(M.journey('LOCAL').map(s=>s.id)).toEqual(['PRICE_PUBLICATION','LOCAL_STOCK','BUYER','RELAY_CASH','LOCAL_RELAY_AVAILABLE','CLIENT_PICKUP','SAV_ORACLE']);
  expect(M.journey('IMPORT').some(s=>s.id.startsWith('LOCAL_'))).toBe(false);expect(()=>M.products('TEST01','CM','constructor')).toThrow('C04_CIRCUIT');expect(()=>M.products('TEST01','toString')).toThrow('C04_MARKET');
 });
 test('toute étape a un geste d’écran ; un geste inconnu est refusé',()=>{
  const g=G({});for(const c of Object.keys(M.CIRCUITS))for(const s of M.journey(c))expect(g.ids).toContain(s.id);expect(()=>g.play('constructor',{})).toThrow('GESTE_INCONNU');
 });
 test('reprise : le journal rend les acquis et la commande liée ne peut pas changer',()=>{
  const d=temp(),id={campaign:'TEST01',scope:'CHROMIUM_CERTIFICATION'},j=M.journal(d,id);j.append('BIND',{market:'CM~MIXED',order_id:'a',order_reference:'R'});j.append('TECH',{market:'CM~MIXED',step:'BUYER',verdict:'PASS',missing:[]});
  expect(M.state(M.journal(d,id).read()).steps['CM~MIXED/BUYER'].tech.verdict).toBe('PASS');j.append('BIND',{market:'CM~MIXED',order_id:'b'});expect(()=>M.state(j.read())).toThrow('C04_ORDER_IDENTITY_DRIFT');
  expect(()=>M.journal(d,{...id,campaign:'AUTRE1'})).toThrow('C04_CAMPAIGN_IDENTITY_DRIFT');
 });
 test('une commande étrangère à la campagne bloque',async()=>{
  const db={query:async()=>({rows:[{id:'autre',reference:'R',status:'paid'}]})};expect(await O.verify(db,{campaign:'TEST01',market:'CG',circuit:'LOCAL',stepId:'RELAY_CASH',bound:{order_id:'la-notre'}})).toMatchObject({verdict:'BLOCKED',missing:['IDENTITE_COMMANDE_DIVERGENTE']});
 });
 test('réception de stock local en double : FAIL, jamais rejouée',async()=>{
  expect(await O.admission({query:async()=>({rows:[{product_ref:'K',qty:6,exposure:'ENABLED',receipts:2}]})},{campaign:'TEST01',market:'CM',circuit:'LOCAL',stepId:'LOCAL_STOCK'})).toMatchObject({verdict:'FAIL',missing:['RECEPTION_LOCALE_EN_DOUBLE']});
 });
 test('un seul pilote à la fois ; le verrou est rendu à l’arrêt',async()=>{
  const free=await C.lock(39311);await expect(C.lock(39311)).rejects.toThrow('CERT_DEJA_EN_COURS');await free();await (await C.lock(39311))();
 });
 test('options : marché ou circuit inconnu refusé',()=>{
  expect(C.parse([])).toMatchObject({markets:['CM','CG','KM'],fresh:false,readonly:false});expect(C.parse(['--marches=cm,cg','--circuits=local'])).toMatchObject({markets:['CM','CG'],circuits:['LOCAL']});expect(()=>C.parse(['--marches=FR'])).toThrow('CERT_OPTION_MARCHES');expect(()=>C.parse(['--circuits=X'])).toThrow('CERT_OPTION_CIRCUITS');
 });
 test('le rapport refuse tout secret du coffre et n’invente aucun PASS',()=>{
  const dir=temp(),j=M.journal(dir,{campaign:'TEST01'}),vault={'a@komerce.test':{password:'S3cret-Fictif'}};expect(()=>C.assertNoSecret('… S3cret-Fictif …',vault)).toThrow('CERT_SECRET_DANS_RAPPORT');
  const r=C.report({dir,campaign:'TEST01',fp:'f',health:{},entries:j.read(),vault}).report;expect(r.verdict).toBe('NOT_PROVEN');expect(r.totals.business).toMatchObject({PASS:0,NOT_PROVEN:117,total:117});
  j.append('CHECK',{kind:'CONNEXION',market:'CM',role:'client',verdict:'FAIL',detail:'S3cret-Fictif'});expect(()=>C.report({dir,campaign:'TEST01',fp:'f',health:{},entries:j.read(),vault})).toThrow('CERT_SECRET_DANS_RAPPORT');
 });
 test('aucune écriture SQL, aucune API métier directe, aucune session injectée dans le pilote',()=>{
  for(const f of L.FILES)expect(fs.readFileSync(path.join(DIR,f),'utf8')).not.toMatch(/\b(INSERT INTO|UPDATE\s+\w+\s+SET|DELETE FROM|TRUNCATE)\b/i);
  const g=fs.readFileSync(path.join(DIR,'gestes.cjs'),'utf8');expect(g).not.toMatch(/request\.(get|post|put|patch|delete|fetch)|fetch\(|addCookies|storageState|page\.route|\.evaluate\([^)]*(fetch|XMLHttp)/);
  expect(fs.readFileSync(path.join(DIR,'server.cjs'),'utf8')).not.toMatch(/addCookies|storageState/);
  expect(fs.readFileSync(path.join(DIR,'autopilot.cjs'),'utf8')).not.toMatch(/request\.(post|put|patch|delete)|J\.append\('HUMAN'/);
 });
 test('un serveur P16 sans les correctifs est refusé avant toute campagne',()=>{
  expect(()=>C.assertRuntime(temp())).toThrow('CERT_RUNTIME_P16_TROP_ANCIEN');expect(()=>C.assertRuntime(path.join(__dirname,'../..'))).not.toThrow();
 });
 test('réseau : P16 local seulement',()=>{expect(S.BASE).toBe('http://127.0.0.1:3918');for(const u of ['https://komerce-backend-production.up.railway.app/','http://127.0.0.1:3917/'])expect(S.localUrl(u)).toBe(false);});
 test('lanceur : un seul fichier, contenu identique aux modules relus, sans secret ni accès distant',()=>{
  const t=L.build();for(const f of L.FILES){const m=t.match(new RegExp("'"+f.replace('.','\\.')+"'=@\\('([a-f0-9]{64})','([A-Za-z0-9+/=]+)'\\)")),b=zlib.gunzipSync(Buffer.from(m[2],'base64'));expect(b.equals(fs.readFileSync(path.join(DIR,f)))).toBe(true);expect(M.sha(b)).toBe(m[1]);}
  const gabarit=fs.readFileSync(path.join(DIR,'Komerce-Certification.ps1'),'utf8');expect(gabarit).not.toMatch(/https?:\/\/|Invoke-WebRequest|railway/i);expect(gabarit).not.toMatch(/[^\x00-\x7F]/);
 });
});

test('cas particuliers : produits propres à chaque passage, base en lecture seule, un seul mauvais code', () => {
  const fs = require('node:fs'), path = require('node:path'), file = path.join(__dirname, '../../scripts/recette/local/c04-guided/cas.cjs');
  const src = fs.readFileSync(file, 'utf8'), cases = require(file), own = cases.own('XAAAAA', 'KM');
  expect(own.local.source).toBe('LOCAL_STOCK'); expect(own.imp.source).toBe('IMPORT'); expect(own.local.tag).not.toContain('XAAAAA');
  expect(src).not.toMatch(/\b(INSERT INTO|UPDATE \w+ SET|DELETE FROM)\b/);
  const list = cases({ G: { tools: {} }, open: null, db: null }).list.map(x => x.id);
  expect(list).toEqual(expect.arrayContaining(['N07', 'N09', 'N13', 'N23', 'N24', 'N25', 'N26', 'N28', 'N39-F1', 'N39-F3', 'N40']));
  expect(list.at(-1)).toBe('N23');
});
