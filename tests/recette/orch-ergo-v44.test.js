'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const E=require('../../scripts/recette/local/p16/Ergo-Layout.cjs');
const css=path.resolve(__dirname,'../../public/dashboards/canonical/css/v44-ergo-postes.css');
const form=(cls)=>`<section class="${cls}"><form><label>Centre<select><option>a tres long libelle de centre de cout qui ne doit pas deborder du conteneur mobile</option></select></label><label>Montant<input name="m" style="height:20px"></label><label>Justification<textarea style="height:30px"></textarea></label><button type="submit" style="height:22px">Enregistrer</button></form><table><tr><td>${'x'.repeat(200)}</td><td>${'y'.repeat(200)}</td></tr></table></section>`;
const CLS={Economie:'kmc-economic-cockpit','Responsable Marche':'kmc-team-summary','Agent Hub':'kmc-hub-app',Relais:'kmc-relay-v4-panel',Finance:'kmc-finance-panel',Transitaire:'kmc-import-runtime',Sourcing:'kmc-sourcing-workspace','Direction Hub':'kmc-hub-board',Administration:'kmc-admin-primary','Direction Groupe':'kmc-group-summary'};
const POSTES=E.POSTES.map(p=>[p.poste,CLS[p.poste],p.grammar]);
test('verdict pur : debordement, controle < 40/44, justification trop courte = FAIL',()=>{
 const m=(o)=>({poste:'P',viewport:'desktop',m:{sw:100,cw:100,small:[],smallTextareas:0,...o}});
 assert.equal(E.verdict([m({})]).state,'PASS');assert.equal(E.verdict([m({sw:300})]).violations[0].code,'ERGO_HORIZONTAL_OVERFLOW');
 assert.equal(E.verdict([m({small:[{tag:'BUTTON',h:30}]})]).violations[0].code,'ERGO_CONTROL_TOO_SMALL');assert.equal(E.verdict([m({smallTextareas:1})]).violations[0].code,'ERGO_JUSTIFICATION_TOO_SMALL');
});
test('Chromium headless 1440 (mobile differe) : 10 postes zero debordement, 40/44 px, avec la couche V44',async t=>{
 if(!E.findChromium())return t.skip('chromium indisponible');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ergo-')),pages=[];
 for(const [poste,cls,g] of POSTES){const f=path.join(dir,cls+'.html');fs.writeFileSync(f,`<!doctype html><meta charset=utf-8><link rel=stylesheet href="file://${css}"><body style="margin:0"><div data-v44-grammar="${g}">${form(cls)}<aside>${form(cls)}</aside></div>`);pages.push({poste,url:'file://'+f});}
 const r=await E.check(pages);assert.equal(r.results.length,10);assert.ok(r.results.every(x=>x.viewport==='desktop'));assert.deepEqual(r.violations,[]);assert.equal(r.state,'PASS');
 // temoin negatif : sans la couche V44 le meme gabarit viole les gardes
 const bare=pages.map(p=>{const f=p.url.slice(7).replace('.html','-bare.html');fs.writeFileSync(f,fs.readFileSync(p.url.slice(7),'utf8').replace(/<link[^>]*>/,''));return {...p,url:'file://'+f};});
 assert.equal((await E.check(bare)).state,'FAIL');
});
test('registre ERGO : 10 postes, 3 grammaires, couche commune liee au shell',()=>{
 assert.deepEqual(E.POSTES.map(p=>p.poste),['Economie','Responsable Marche','Agent Hub','Relais','Finance','Transitaire','Sourcing','Direction Hub','Administration','Direction Groupe']);
 assert.deepEqual([...new Set(E.POSTES.map(p=>p.grammar))].sort(),['gestion','operations','pilotage']);
 assert.match(fs.readFileSync(path.resolve(__dirname,'../../public/dashboards/canonical/index.html'),'utf8'),/css\/v44-ergo-postes\.css/);
});
test('mobile differe : la couche V44 ne contient aucune regle sous 768 px',()=>{const c=fs.readFileSync(css,'utf8');assert.ok(c.includes('@media (min-width:768px)'));assert.doesNotMatch(c,/max-width:\s*(7[0-9]{2}|[0-6][0-9]{2}|900)px/);});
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

test('poste reconstruit par le natif apres chargement des donnees : le banc est recompose (atelier present) et le brouillon restitue',{skip:!fs.existsSync('/usr/bin/google-chrome')},async()=>{
  const {chromium}=require('playwright');const b=await chromium.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox']});
  const native='<div class="kmc-transit-v42"><div class="kmc-hub-scanner-host"><input class="kmc-hub-scanner-input" type="text" name="scan" placeholder="Scanner"></div></div><div class="kmc-hub-journey"><button class="kmc-journey-tab">Parcours</button></div><section class="kmc-section"><h3>Confirmer</h3><button>Mettre en transit</button></section>';
  try{
    const pg=await b.newPage();await pg.setContent('<div id="host">'+native+'</div>');
    await pg.addScriptTag({path:'public/dashboards/canonical/js/v44-interaction.js'});await pg.addScriptTag({path:'public/dashboards/canonical/js/v44-postes.js'});
    await pg.waitForSelector('.kmc-market-atelier-slot .kmc-hub-scanner-input');
    await pg.fill('.kmc-hub-scanner-input','BROUILLON-123');
    // reconstruction native (donnees reelles arrivees) : nouveaux noeuds, ancien banc disparu
    await pg.evaluate(n=>{document.getElementById('host').innerHTML=n;},native);
    await pg.waitForSelector('.kmc-market-atelier-slot .kmc-hub-scanner-input');
    assert.equal(await pg.inputValue('.kmc-market-atelier-slot .kmc-hub-scanner-input'),'BROUILLON-123');
  }finally{await b.close();}
});
