'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const fs=require('fs'),path=require('path');
const R=require('../../public/dashboards/v44/bridge/manager-recipe.js');
const {compose}=require('../../public/dashboards/v44/bridge/post-navigation');
const root=path.join(__dirname,'../..'),read=f=>fs.readFileSync(path.join(root,f),'utf8');
const caps={role:'market_operator',destinations:['pilot','markets','catalog'],markets:[{market_code:'CM',capabilities:['dashboard.market.read','team.read','catalog.expose']}]};

test('chaque mission cite un droit déclaré, un écran du menu et une photo réelle',()=>{
 const rights=read('config/market-delegation-capabilities.js'),pages=[...new Set(R.MISSIONS.map(m=>m.page))].filter(p=>p!=='boutique');
 const model=compose('market_operator',pages);expect(new Set(R.MISSIONS.map(m=>m.id)).size).toBe(R.MISSIONS.length);
 for(const m of R.MISSIONS){
  expect(Object.keys(R.CHAPTERS)).toContain(m.chapter);expect(rights).toContain("'"+m.right+"'");if(m.read)expect(R.READ[m.read]).toBeDefined();
  if(m.page==='boutique')continue;
  // Le chemin annoncé est celui du menu : rubrique, puis entrée.
  expect(m.menu.split(' › ')[0]).toBe(model.groups.find(g=>g.keys.includes(m.page)).label);
  expect(fs.existsSync(path.join(root,'public/dashboards/v44/bridge/gestes/marche-'+m.id+'-1.webp'))).toBe(true);
 }
});
test('une mission s’ouvre selon le pays, l’écran et le droit ; un agent n’a pas cette recette',()=>{
 const of=(id,c=caps,m='CM')=>R.allowed(R.MISSIONS.find(x=>x.id===id),c,m);
 expect([of('pilotage'),of('equipe'),of('relais'),of('prix'),of('caisse'),of('boutique')]).toEqual([true,true,false,false,false,true]);
 expect(of('pilotage',caps,'KM')).toBe(false);expect(of('pilotage',{...caps,role:'agent_hub'})).toBe(false);
 expect(of('pilotage',{...caps,role:'admin',central:false})).toBe(false);expect(of('relais',{...caps,role:'admin',central:true})).toBe(true);
});
test('un problème demande une phrase ; une sauvegarde altérée n’invente aucun constat',()=>{
 expect([R.canSave('ok',''),R.canSave('ko',''),R.canSave('na',' x '),R.canSave('ko','bouton absent'),R.canSave('PASS','texte')]).toEqual([true,false,false,true,false]);
 const s=R.clean({active:'inconnue',start:{id:'equipe',facts:[['x','2']]},answers:{pilotage:{verdict:'PASS',note:''},equipe:{verdict:'ok',note:''},autre:{verdict:'ok',note:''}}});
 expect(s.active).toBeNull();expect(s.start).toBeNull();expect(Object.keys(s.answers)).toEqual(['equipe']);
});
test('les constats de l’ancien assistant sont repris',()=>{
 const kept={'km-v44-manager-recipe:u1:CM':JSON.stringify({at:3,answers:{pilotage:{verdict:'ok',note:'',at:'x'}}})},storage={getItem:k=>kept[k]??null,setItem:(k,v)=>{kept[k]=v;}};
 expect(R.store('u1','CM',storage).read().answers.pilotage.verdict).toBe('ok');expect(R.store('u2','CM',storage).read().answers).toEqual({});expect(R.store('','CM',storage).write({})).toBe(false);
});
test('le relevé montre ce qui a changé et le bilan commence par les problèmes',()=>{
 expect(R.tell([['En vente',5],['À publier',9]],[['En vente',4],['À publier',9]])).toBe('En vente : 4 → 5 · À publier : 9');expect(R.tell(null)).toBe('');
 const text=R.report('Cameroun',R.clean({answers:{pilotage:{verdict:'ok',note:''},equipe:{verdict:'ko',note:'agent absent',seen:'Personnes dans l’équipe : 5'}}}),caps,'CM','30/12/2026');
 expect(text).toContain('1 réussie(s) · 1 problème(s) · 0 impossible(s)');expect(text.indexOf('À CORRIGER')).toBeLessThan(text.indexOf('MON MARCHÉ EST PRÊT'));
 expect(text).toContain('agent absent');expect(text).toContain('Vérifier mes relais : Droit non attribué');expect(text).toContain('sans valeur de certification');
});
test('aucune écriture serveur, et un seul guide au menu du responsable',()=>{
 const src=read('public/dashboards/v44/bridge/manager-recipe.js');expect(src).not.toMatch(/method:|fetch\(/);
 const nav=read('public/dashboards/v44/bridge/post-navigation.js');expect(nav).toContain('Ma recette');expect(nav).not.toMatch(/Jouer ma recette|Dérouler|Postes et métiers/);
});
test('le responsable réel voit « Ma recette », jamais la Commande 360° de recette',()=>{
 const nav=read('public/dashboards/v44/bridge/post-navigation.js');expect(nav).toMatch(/managerRecipe===true\?guidedRecipeUrl/);
 expect(nav).toMatch(/key==='orders'&&recipe\)/);expect(read('routes/market-delegation-session.js')).toMatch(/managerRecipe = guidedRecipe \|\| projection\.role === 'market_operator'/);
});
test('« Rien à traiter » se choisit sans phrase, seulement là où l’écran peut être vide',()=>{
 expect(R.canSave('rien','')).toBe(true);expect(R.MISSIONS.filter(m=>m.empty).map(m=>m.id)).toEqual(['alertes','litige','invendus']);
 const s=R.clean({answers:{litige:{verdict:'rien',note:''},prix:{verdict:'rien',note:''}}});expect(Object.keys(s.answers)).toEqual(['litige']);
 expect(R.report('Congo',s,caps,'CM','x')).toContain('Répondre à un litige : Aucun litige');
});
