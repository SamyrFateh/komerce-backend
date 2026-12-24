'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const E=require('../../scripts/recette/local/p16/Ergo-Layout.cjs');
const css=path.resolve(__dirname,'../../public/dashboards/canonical/css/v44-ergo-postes.css');
const form=(cls)=>`<section class="${cls}"><form><label>Centre<select><option>a tres long libelle de centre de cout qui ne doit pas deborder du conteneur mobile</option></select></label><label>Montant<input name="m" style="height:20px"></label><label>Justification<textarea style="height:30px"></textarea></label><button type="submit" style="height:22px">Enregistrer</button></form><table><tr><td>${'x'.repeat(200)}</td><td>${'y'.repeat(200)}</td></tr></table></section>`;
const CLS={Economie:'kmc-economic-cockpit','Responsable Marche':'kmc-team-summary','Agent Hub':'kmc-hub-app',Relais:'kmc-relay-v4-panel',Finance:'kmc-finance-panel',Transitaire:'kmc-import-runtime',Sourcing:'kmc-sourcing-workspace','Direction Hub':'kmc-hub-board',Administration:'kmc-admin-primary','Direction Groupe':'kmc-group-summary'};
const POSTES=E.POSTES.map(p=>[p.poste,CLS[p.poste],p.grammar]);
test('verdict pur : debordement, controle < 40/44, justification trop courte = FAIL',()=>{
 const m=(o)=>({poste:'P',viewport:'desktop',m:{sw:100,cw:100,small:[],smallTextareas:0,visibleRoots:1,visibleControls:1,...o}});
 assert.equal(E.verdict([m({})]).state,'PASS');assert.equal(E.verdict([m({sw:300})]).violations[0].code,'ERGO_HORIZONTAL_OVERFLOW');
 assert.equal(E.verdict([m({small:[{tag:'BUTTON',h:30}]})]).violations[0].code,'ERGO_CONTROL_TOO_SMALL');assert.equal(E.verdict([m({smallTextareas:1})]).violations[0].code,'ERGO_JUSTIFICATION_TOO_SMALL');
});
test('Chromium headless 4 resolutions : 10 postes zero debordement, 40/44 px, avec la couche V44',async t=>{
 if(!E.findChromium())return t.skip('chromium indisponible');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ergo-')),pages=[];
 for(const [poste,cls,g] of POSTES){const f=path.join(dir,cls+'.html');fs.writeFileSync(f,`<!doctype html><meta charset=utf-8><link rel=stylesheet href="file://${css}"><body style="margin:0"><div data-v44-grammar="${g}">${form(cls)}<aside>${form(cls)}</aside></div>`);pages.push({poste,url:'file://'+f});}
 const r=await E.check(pages);assert.equal(r.results.length,40);for(const [poste] of POSTES){assert.deepEqual(r.results.filter(x=>x.poste===poste).map(x=>x.viewport).sort(),E.VP.map(v=>v.name).sort());}assert.deepEqual(r.violations,[]);assert.equal(r.state,'PASS');
 // temoin negatif : sans la couche V44 le meme gabarit viole les gardes
 const bare=pages.map(p=>{const f=p.url.slice(7).replace('.html','-bare.html');fs.writeFileSync(f,fs.readFileSync(p.url.slice(7),'utf8').replace(/<link[^>]*>/,''));return {...p,url:'file://'+f};});
 assert.equal((await E.check(bare)).state,'FAIL');
});
test('registre ERGO : 10 postes, 3 grammaires, couche commune liee au shell',()=>{
 assert.deepEqual(E.POSTES.map(p=>p.poste),['Economie','Responsable Marche','Agent Hub','Relais','Finance','Transitaire','Sourcing','Direction Hub','Administration','Direction Groupe']);
 assert.deepEqual([...new Set(E.POSTES.map(p=>p.grammar))].sort(),['gestion','operations','pilotage']);
 assert.match(fs.readFileSync(path.resolve(__dirname,'../../public/dashboards/canonical/index.html'),'utf8'),/css\/v44-ergo-postes\.css/);
});
test('canon responsive : quatre resolutions et seuils obligatoires',()=>{
 assert.deepEqual(E.VP.map(v=>[v.width,v.min]),[[1280,40],[1440,40],[1920,40],[390,44]]);
 assert.equal(E.verdict([]).state,'FAIL');
 const r={poste:'P',viewport:'desktop',m:{sw:100,cw:100,small:[],smallTextareas:0,visibleRoots:0,visibleControls:0}};
 assert.equal(E.verdict([r]).state,'FAIL');
 assert.ok(E.verdict([r]).violations.some(v=>v.code==='ERGO_SCOPE_NOT_PROVEN'));
});
test('portee stricte : chaque selecteur de la couche V44 exige data-v44-grammar (aucune regle globale)',()=>{
 const c=fs.readFileSync(css,'utf8').replace(/\/\*[\s\S]*?\*\//g,'');
 let flat=c;for(let i=0;i<4;i++)flat=flat.replace(/\([^()]*\)/g,m=>'<'+m.slice(1,-1).replace(/,/g,';')+'>');
 const sels=[...flat.matchAll(/(?:^|})\s*([^{}@]+)\{/g)].flatMap(m=>m[1].split(',')).map(s=>s.trim()).filter(Boolean);
 assert.ok(sels.length>10);
 for(const s of sels)assert.match(s,/\[data-v44-grammar(=[a-z]+)?\]/,s);
});
test('postes traites : Economie, Equipe et Reseau portent data-v44-grammar',()=>{
 const js=n=>fs.readFileSync(path.resolve(__dirname,'../../public/dashboards/canonical/js/'+n),'utf8');
 assert.match(js('pricing-economic-cockpit.js'),/dataset\.v44Grammar='gestion'/);
 assert.match(js('market-team.js'),/dataset\.v44Grammar = 'gestion'/);
 assert.match(js('market-network.js'),/dataset\.v44Grammar = 'gestion'/);
});
test('modele d\'interaction commun : module charge avant les postes, garde de brouillon et atelier unique exposes',()=>{
 const j=n=>fs.readFileSync(path.resolve(__dirname,'../../public/dashboards/canonical/'+n),'utf8');
 const m=j('js/v44-interaction.js');for(const k of ['createAtelier','enhanceSelects','actionButton','secondarySection','isDirty','beforeunload'])assert.ok(m.includes(k),k);
 const h=j('index.html');assert.ok(h.indexOf('v44-interaction.js')>0&&h.indexOf('v44-interaction.js')<h.indexOf('market-team.js'));
 assert.match(j('js/market-team.js'),/createAtelier/);assert.match(j('js/market-network.js'),/createAtelier/);
});

test('lot 5 : v44-postes.js charge apres v44-interaction, compose les 7 postes via bench et ne touche ni route ni droit', () => {
  const fs = require('node:fs');
  const html = fs.readFileSync('public/dashboards/canonical/index.html', 'utf8');
  assert.ok(html.indexOf('v44-interaction.js') < html.indexOf('v44-postes.js'));
  const src = fs.readFileSync('public/dashboards/canonical/js/v44-postes.js', 'utf8');
  for (const id of ['relais', 'hub', 'transitaire', 'finance', 'sourcing', 'groupe']) assert.ok(src.includes("id: '" + id + "'"));
  assert.ok(!/fetch\(|XMLHttpRequest|\/api\//.test(src));
  assert.ok(fs.readFileSync('public/dashboards/canonical/js/v44-interaction.js', 'utf8').includes('function bench('));
});

test('poste reconstruit par le natif apres chargement des donnees : le banc est recompose (atelier present) et le scan physique non restaure',{skip:!E.findChromium()},async()=>{
  const {chromium}=require('playwright');const b=await chromium.launch({executablePath:E.findChromium(),args:['--no-sandbox']});
  const native='<div class="kmc-transit-v42"><div class="kmc-hub-scanner-host"><input class="kmc-hub-scanner-input" type="text" name="scan" placeholder="Scanner"></div></div><div class="kmc-hub-journey"><button class="kmc-journey-tab">Parcours</button></div><section class="kmc-section"><h3>Confirmer</h3><button>Mettre en transit</button></section>';
  try{
    const pg=await b.newPage();await pg.setContent('<div id="host">'+native+'</div>');
    await pg.addScriptTag({path:'public/dashboards/canonical/js/v44-interaction.js'});await pg.addScriptTag({path:'public/dashboards/canonical/js/v44-postes.js'});
    await pg.waitForSelector('.kmc-market-atelier-slot .kmc-hub-scanner-input');
    await pg.fill('.kmc-hub-scanner-input','BROUILLON-123');
    // reconstruction native (donnees reelles arrivees) : nouveaux noeuds, ancien banc disparu
    await pg.evaluate(n=>{document.getElementById('host').innerHTML=n;},native);
    await pg.waitForSelector('.kmc-market-atelier-slot .kmc-hub-scanner-input');
    assert.equal(await pg.inputValue('.kmc-market-atelier-slot .kmc-hub-scanner-input'),'');
  }finally{await b.close();}
});

test("UI06 - isolation des brouillons et soumission sans acquittement",{skip:!E.findChromium()},async()=>{const {chromium}=require("playwright");const b=await chromium.launch({executablePath:E.findChromium(),args:["--no-sandbox"]});try{const pg=await b.newPage();await pg.setContent(`<div data-v44-grammar="gestion"><form id="a" data-v44-draft-context="KM:A"><input name="note"></form><form id="b" data-v44-draft-context="CM:B"><input name="note"></form></div>`);await pg.addScriptTag({path:"public/dashboards/canonical/js/v44-interaction.js"});await pg.fill("#a input","ALPHA");await pg.fill("#b input","BETA");const r=await pg.evaluate(()=>{const V=window.KomerceV44Interaction,a=document.querySelector("#a"),b=document.querySelector("#b");a.dispatchEvent(new Event("submit",{bubbles:true,cancelable:true}));const dirty=V.isDirty(a);window.confirm=()=>true;V.confirmLeave(a);a.innerHTML=b.innerHTML="<input name=note>";V.restoreDrafts(document);return {dirty,a:a.elements.note.value,b:b.elements.note.value};});assert.deepEqual(r,{dirty:true,a:"",b:"BETA"});}finally{await b.close();}});

test("UI06 - atelier limite au poste proprietaire",{skip:!E.findChromium()},async()=>{const {chromium}=require("playwright");const b=await chromium.launch({executablePath:E.findChromium(),args:["--no-sandbox"]});try{const pg=await b.newPage();await pg.setContent(`<div id="a" data-v44-grammar="gestion" data-v44-bench="1"><div class="kmc-market-atelier-slot"></div></div><div id="b" data-v44-grammar="gestion" data-v44-bench="1"><details><summary>Action B</summary><form id="formB"><input name="note"></form></details><div class="kmc-market-atelier-slot"></div></div>`);await pg.addScriptTag({path:"public/dashboards/canonical/js/v44-interaction.js"});await pg.waitForSelector("#b [data-v44-lift]");await pg.click("#b summary");assert.equal(await pg.locator("#a .kmc-market-atelier-slot form").count(),0);assert.equal(await pg.locator("#b .kmc-market-atelier-slot #formB").count(),1);await pg.click("#b .kmc-v44-lifted-close");assert.equal(await pg.locator("#b details #formB").count(),1);}finally{await b.close();}});

test("UI07 - composition avant prochaine image",{skip:!E.findChromium()},async()=>{const {chromium}=require("playwright");const b=await chromium.launch({executablePath:E.findChromium(),args:["--no-sandbox"]});try{for(const v of E.VP){const pg=await b.newPage({viewport:{width:v.width,height:v.height||900}});await pg.setContent(`<div id="host"></div>`);await pg.addScriptTag({path:"public/dashboards/canonical/js/v44-interaction.js"});await pg.addScriptTag({path:"public/dashboards/canonical/js/v44-postes.js"});const r=await pg.evaluate(async()=>{const host=document.querySelector("#host");const native=`<div class="kmc-transit-v42"><div class="kmc-hub-scanner-host"><input class="kmc-hub-scanner-input" name="scan"></div></div><div class="kmc-hub-journey"><button class="kmc-journey-tab">Parcours</button></div><section class="kmc-section"><h3>Confirmer</h3><button>Mettre en transit</button></section>`;const frames=[];for(let i=0;i<3;i++){host.innerHTML=native;await new Promise(resolve=>requestAnimationFrame(()=>{frames.push({bench:host.querySelectorAll("[data-v44-bench]").length,scanner:host.querySelectorAll(".kmc-market-atelier-slot .kmc-hub-scanner-input").length});resolve();}));}return frames;});assert.deepEqual(r,Array.from({length:3},()=>({bench:1,scanner:1})),v.name);await pg.close();}}finally{await b.close();}});
