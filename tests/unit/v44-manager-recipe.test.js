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
test('la recette commence par une commande en boutique et la suit jusqu’à la remise',()=>{
 const trip=R.MISSIONS.filter(m=>m.chapter==='parcours');expect(R.MISSIONS[0].id).toBe('acheter');expect(trip.at(-1).id).toBe('remise');expect(R.MISSIONS.slice(0,trip.length)).toEqual(trip);
 const state=c=>({order:{ref:'CM-CM01-AB12CD',circuit:c}}),kept=c=>trip.filter(m=>R.concerned(m,state(c))).map(m=>m.id);
 expect(kept('local')).toEqual(['acheter','commande','clients','encaisser','preparation','remise']);expect(kept('hub')).not.toContain('preparation');expect(kept('hub')).toContain('douane');expect(kept('mixte')).toEqual(trip.map(m=>m.id));
 // Une référence d'un autre pays ou mal formée n'est jamais suivie.
 expect(R.refOf(' cm-cm01-ab12cd ','CM')).toBe('CM-CM01-AB12CD');expect(R.refOf('KM-KM01-AB12CD','CM')).toBeNull();expect(R.refOf('x','CM')).toBeNull();
 expect(R.clean({order:{ref:'<b>',circuit:'hub'}}).order).toBeNull();expect(R.clean({order:{ref:'CM-CM01-AB12CD',circuit:'faux'}}).order).toEqual({ref:'CM-CM01-AB12CD',circuit:null});
});
test('un geste non délégué se suit, un geste délégué se joue ; l’avancement vient du serveur',async()=>{
 const m=R.MISSIONS.find(x=>x.id==='encaisser'),with_={...caps,markets:[{market_code:'CM',capabilities:['operations.read','execution.cash.confirm']}]};
 expect(R.howOf(m,caps,'CM').join(' ')).toContain('autre poste');expect(R.howOf(m,with_,'CM').join(' ')).toContain('« Encaisser »');
 const reply={reference:'CM-CM01-AB12CD',circuit:'local',payment_status:'paid',status:'confirmed',facts:{local_units:1,local_received:0}};
 const trip=await R.follow(async()=>reply,'CM-CM01-AB12CD');expect(R.stateOf(trip,m)).toMatch(/^C’est fait\. Commande payée/);expect(R.stateOf(trip,R.MISSIONS.find(x=>x.id==='remise'))).toMatch(/^Pas encore fait/);
 await expect(R.follow(async()=>({...reply,reference:'AUTRE'}),'CM-CM01-AB12CD')).rejects.toThrow('Commande introuvable');
});
test('« Rien à traiter » se choisit sans phrase, seulement là où l’écran peut être vide',()=>{
 expect(R.canSave('rien','')).toBe(true);expect(R.MISSIONS.filter(m=>m.empty).map(m=>m.id)).toEqual(['alertes','litige','invendus']);
 const s=R.clean({answers:{litige:{verdict:'rien',note:''},prix:{verdict:'rien',note:''}}});expect(Object.keys(s.answers)).toEqual(['litige']);
 expect(R.report('Congo',s,caps,'CM','x')).toContain('Répondre à un litige : Aucun litige');
});

test('le film d’une commande : étapes dans l’ordre, missions réelles, fichier servi et rien d’autre',()=>{
 expect(R.FILM.length).toBe(13);expect(R.FILM.map(f=>f[0])).toEqual([...R.FILM.map(f=>f[0])].sort((a,b)=>a-b));
 for(const [,id] of R.FILM)if(id)expect(R.MISSIONS.find(m=>m.id===id).chapter).toBe('parcours');
 expect(fs.statSync(path.join(root,'public/dashboards/v44/bridge/gestes/commande-complete.mp4')).size).toBeLessThan(6e6);
 const guard=read('middleware/internal-static-guard.js');expect(guard).toContain('commande-complete\\.mp4');expect(guard).not.toMatch(/\.\*\\\.mp4/);
});

test('une étape menée par quelqu’un d’autre se remet à plus tard, avec la personne attendue',()=>{
 const state=R.clean(null),all={role:'admin',central:true,destinations:R.MISSIONS.map(m=>m.page),markets:[{market_code:'CM',capabilities:[]}]},hub=R.MISSIONS.find(m=>m.id==='hub');
 state.order={ref:'CM-CM01-AAAA0000',circuit:'hub'};expect(R.later(state,all,'CM',hub)).toBe('transport');
 for(const m of R.MISSIONS)if(m.id!=='hub')state.answers[m.id]={verdict:'ok',note:''};
 expect(R.later(state,all,'CM',hub)).toBeNull();
 const step={id:'kombox',state:'TODO',now:()=>'Articles emballés : 0 sur 1.'};
 expect(R.stateOf({facts:{},view:{steps:[step],current:{title:'Préparer l’achat',actor:'Directeur Hub'}}},hub)).toBe('Pas encore fait : la commande attend « Préparer l’achat » (Directeur Hub). Articles emballés : 0 sur 1.');
});
test('la recette se joue sur ordinateur : un écran étroit reçoit l’explication, aucune mission',()=>{
 const make=tag=>({tag,children:[],dataset:{},style:{},append(...x){this.children.push(...x);},replaceChildren(...x){this.children=x;},setAttribute(){},addEventListener(){}});
 const doc={createElement:make},host=make('section'),win={matchMedia:()=>({matches:true,addEventListener(){}}),navigator:{},location:{href:'x'}};
 R.mountPage({win,doc,host,quit(){}});const card=host.children[0];expect(card.dataset.mission).toBe('ordinateur');expect(card.children[0].textContent).toBe('La recette se fait sur un ordinateur');
 return expect(R.mountBar({win,doc:{querySelector:()=>null},caps,json(){},owner:'x'})).resolves.toBeNull();
});
test('les nouveaux parcours sont dans la recette, chacun avec son droit', () => {
  const of = id => R.MISSIONS.find(m => m.id === id);
  expect([of('kit').right, of('promo').right, of('demandes').right]).toEqual(['catalog.expose', 'pricing.decide', 'client.case.handle']);
});
