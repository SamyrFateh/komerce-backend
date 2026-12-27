/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const { compose, mockMenu, chainFor, postContext, sourcingContext, marketAtelierUrl } = require('../../public/dashboards/v44/bridge/post-navigation');
const { destinationsFor } = require('../../services/session-capabilities-service');

describe('V44 functional workspaces', () => {
  test.each([
    ['agent_hub', ['hub', 'docs', 'action'], 'hub', 'Kanban Hub'],
    ['agent_transitaire', ['shipping', 'docs', 'action'], 'shipping', 'Poste transitaire'],
    ['agent_relais', ['hub', 'relay', 'cash', 'docs', 'action'], 'relay', 'Comptoir Relais'],
    ['finance', ['hub', 'cash', 'docs'], 'cash', 'Poste finance'],
    ['sourcing', ['hub', 'sourcing', 'docs'], 'sourcing', 'Poste sourcing'],
  ])('%s lands in its own actual workspace', (role, keys, home, label) => {
    const model = compose(role, keys);
    expect(model.home).toBe(home);
    expect(model.labels[home]).toBe(label);
    expect(model.groups[0].label).toBe('Mon poste');
    expect(model.groups[0].keys).toContain(home);
    expect(model.groups.flatMap(group => group.keys).sort()).toEqual([...keys].sort());
  });
  test('relay combines only server-issued relay and cash; hub remains a consultation', () => {
    const model = compose('agent_relais', ['hub', 'relay', 'cash', 'docs']);
    expect(model.groups[0].keys).toEqual(['relay']);
    expect(model.groups.find(g=>g.label==='Mes opérations').keys).toEqual(['cash']);
    expect(model.labels.hub).toBe('Suivi Hub (lecture)');
    expect(compose('agent_relais', ['hub', 'relay', 'docs']).groups[0].keys).toEqual(['relay']);
  });
  test('missing finance or sourcing grant does not imply operational access', () => {
    for (const role of ['finance', 'sourcing', 'support']) {
      const model = compose(role, ['hub', 'docs']);
      expect(model.home).toBe('docs');
      expect(model.groups.some(group => group.label === 'Mon poste')).toBe(false);
      expect(model.groups.some(group => group.label === 'Mes exceptions')).toBe(false);
    }
  });
  test.each(['admin', 'market_operator'])('preserve all supervision access for %s', role => {
    const keys = ['hub','pilot','docs','action','communications','shipping','future'];
    const model = compose(role, keys);
    expect(model.home).toBe('pilot');
    expect(model.groups[0].keys).toEqual(['pilot','action']);
    expect(model.groups.flatMap(group => group.keys).sort()).toEqual([...keys].sort());
    expect(model.labels.shipping).toBe(role === 'admin' ? 'Expéditions internationales' : 'Douane');
    expect(compose(role,['docs']).home).toBe('docs');
  });
  test.each(['admin','market_operator'])('mock supervision opens the actual operational load reader when granted (%s)', role => {
    const model=compose(role,['pilot','ops','action','docs']);
    expect(model.home).toBe('pilot');
    expect(model.groups[0].keys).toEqual(['pilot','ops','action']);
    expect(model.labels.ops).toBe(role==='admin'?'Charge par poste':'Chaîne opérationnelle');
    expect(compose(role,['pilot','docs']).home).toBe('pilot');
  });
  test('support has help and consultation only when the server offers them', () => {
    const model = compose('support',['hub','docs']);
    expect(model.groups[0].keys).toEqual(['docs']);
    expect(model.labels.docs).toBe('Aide & procédures');
    expect(postContext('support','docs',['docs'])[1]).toContain('Aucun guichet de tickets');
    expect(postContext('support','shipping',['docs'])).toBeNull();
  });
  test('sourcing register is not a queue ; sources is a workstation whose gestures stay under server authority', () => {
    expect(sourcingContext('candidates')[1]).toContain('n’est pas une file');
    expect(sourcingContext('sources')[1]).toContain('certifier');
    expect(sourcingContext('unknown')).toBeNull();
    expect(postContext('market_operator','shipping',['shipping'])[1]).toContain('mainlevée');
  });
  test.each(['agent_hub', 'agent_relais', 'agent_transitaire', 'finance', 'sourcing', 'support'])(
    '%s never grants, duplicates or drops an authorized destination',
    role => {
      const keys = destinationsFor({ role, markets: [], sourcingWrite: true, financePosting: true });
      const model = compose(role, [...keys, ...keys]);
      expect(model.groups.flatMap(group => group.keys).sort()).toEqual([...new Set(keys)].sort());
      expect(keys).toContain(model.home);
    }
  );
});


describe('V44 common value chain', () => {
  const focus = (role, destinations) => chainFor(role, destinations).filter(stage => stage.focus).map(stage => stage.id);
  test.each([
    ['agent_hub', ['hub'], ['purchase','hub']],
    ['agent_transitaire', ['shipping'], ['transport']],
    ['agent_relais', ['relay'], ['relay','delivery']],
    ['finance', ['cash'], ['payment','close']],
    ['sourcing', ['sourcing'], ['offer']],
    ['support', ['docs'], []],
    ['market_operator', ['hub','shipping'], []],
    ['admin', ['hub','shipping'], []],
  ])('%s has a post reference, not a workflow state', (role, keys, expected) => {
    expect(focus(role, keys)).toEqual(expected);
    expect(focus(role, [])).toEqual([]);
    expect(chainFor(role, keys)).toHaveLength(11);
  });
});

describe('Contractual mock menu',()=>{
  const roles=['admin','market_operator','agent_hub','agent_transitaire','agent_relais','finance','sourcing','support'];
  test.each(roles)('%s keeps only its defined primary entries even when a reader is missing',role=>{
    const entries=mockMenu(role,[],{});
    expect(entries.map(x=>x.label)).toEqual(role==='agent_relais'?['Comptoir client','Réception & tri','Retours & SAV','Caisse & dépôts','Historique']:role==='sourcing'?['Mon poste','Mes opérations','Mes exceptions','Mon historique','Fournisseurs','Candidats','Sources']:['support','admin','market_operator'].includes(role)?[]:role==='agent_transitaire'?['Mon poste','Mon historique']:role==='agent_hub'?['Mon poste','Mes exceptions','Mon historique']:[['admin','market_operator'].includes(role)?'Pilotage':'Mon poste','Mes opérations','Mes exceptions','Mon historique']);
    expect(entries.every(x=>x.page===null)).toBe(true);
  });
  test('real native readers, not fabricated access',()=>{
    expect(mockMenu('agent_hub',['hub'])).toEqual([
      {id:'post',label:'Mon poste',page:'hub',view:'hub-work'},
      {id:'exceptions',label:'Mes exceptions',page:'hub',view:'hub-exceptions'},
      {id:'history',label:'Mon historique',page:'hub',view:'hub-history'}
    ]);
    expect(mockMenu('agent_relais',['relay']).map(e=>e.view)).toEqual(['relay-tracking','relay-tri','relay-sav',null,'relay-history']);
    expect(mockMenu('agent_relais',['relay']).find(e=>e.id==='funds')).toEqual({id:'funds',label:'Caisse & dépôts',page:null,view:null});
    expect(mockMenu('agent_relais',['relay','cash']).find(e=>e.id==='funds')).toEqual({id:'funds',label:'Caisse & dépôts',page:'cash',view:'finance-custody'});
    expect(mockMenu('finance',['cash'],{financeMarkets:[]})[3].page).toBeNull();
    expect(mockMenu('finance',['cash'],{financeMarkets:['KM']})[3].view).toBe('finance-journal');
    expect(mockMenu('sourcing',['sourcing'])[3].view).toBe('sourcing-passages');
    expect(mockMenu('support',['docs'])).toEqual([{id:'help',label:'Aide & procédures',page:'docs',view:null}]);
  });
});

test('Sourcing separates existing readers and reference registries',()=>{
  const menu=mockMenu('sourcing',['sourcing']);
  expect(menu.map(x=>x.view)).toEqual(['sourcing-work','sourcing-overview','sourcing-exceptions','sourcing-passages','sourcing-portfolio','sourcing-candidates','sourcing-sources']);
  expect(mockMenu('sourcing',[]).every(x=>x.page===null)).toBe(true);
});

test('Support exposes only actual granted readers without fabricated tickets or refund rights',()=>{
  expect(mockMenu('support',['hub','docs']).map(x=>x.page)).toEqual(['hub','docs']);
  expect(mockMenu('support',['cash','relay'])).toEqual([]);
});

test('Direction opens global pilotage and exposes only authorized supervision destinations',()=>{
 const destinations=['pilot','ops','action','commerce','cash','eco','markets','hub','docs','orders'];
 const model=compose('admin',destinations);
 expect(model.home).toBe('pilot');
 expect(model.groups.flatMap(g=>g.keys).sort()).toEqual(destinations.slice().sort());
 expect(mockMenu('admin',destinations).map(e=>e.page)).toEqual(['pilot','ops','action','commerce','eco','markets']);
 expect(mockMenu('admin',['docs'])).toEqual([]);
});

test('Responsable marché : Atelier économique canonique, périmètre choisi et aucun droit inventé',()=>{
 const destinations=['pilot','ops','eco','cash','action','shipping','docs'];
 const caps={markets:[{market_code:'KM',capabilities:['pricing.read']},{market_code:'CG',capabilities:['team.read']}]};
 expect(compose('market_operator',destinations).home).toBe('pilot');
 expect(mockMenu('market_operator',destinations).find(e=>e.id==='economy')).toEqual({id:'economy',label:'Atelier économique',page:'eco',view:null});
 expect(mockMenu('market_operator',['docs']).some(e=>e.page==='eco')).toBe(false);
 expect(marketAtelierUrl('market_operator',destinations,caps,'KM')).toBe('/admin/workspaces/pricing?market=KM');
 expect(marketAtelierUrl('market_operator',destinations,caps,'CG')).toBe('/admin/workspaces/pricing');
 expect(marketAtelierUrl('market_operator',destinations,caps,'ALL')).toBe('/admin/workspaces/pricing?market=KM');
 expect(marketAtelierUrl('market_operator',['docs'],caps,'KM')).toBeNull();
 expect(marketAtelierUrl('support',destinations,caps,'KM')).toBeNull();
});

 test('contextual navigation remains within the native business station',()=>{
 const {contextualEntry}=require('../../public/dashboards/v44/bridge/post-navigation');
 for(const v of ['tracking','cash','pickup'])expect(contextualEntry('agent_relais',v)).toBe('post');
 expect(contextualEntry('agent_relais','sav')).toBe('exceptions');
 expect(contextualEntry('agent_hub','archive')).toBe('history');
 expect(contextualEntry('finance','Clôtures & exports','history')).toBe('history');
 expect(contextualEntry('finance','unknown','')).toBeNull();
 expect(contextualEntry('support','cash')).toBeNull();
 });

test('Admin : atelier economique V44 (Groupe ou marche liste), aucun droit invente, aucun profil sans destination eco',()=>{
 const destinations=['pilot','ops','eco','cash','action','shipping','docs'];
 const caps={central:true,markets:[{market_code:'KM'},{market_code:'CM'},{market_code:'CG'}]};
 expect(mockMenu('admin',destinations).find(e=>e.id==='finance')).toEqual({id:'finance',label:'Atelier économique',page:'eco',view:null});
 expect(marketAtelierUrl('admin',destinations,caps,'ALL')).toBe('/admin/workspaces/pricing');
 expect(marketAtelierUrl('admin',destinations,caps,'KM')).toBe('/admin/workspaces/pricing?market=KM');
 expect(marketAtelierUrl('admin',destinations,caps,'ZZ')).toBe('/admin/workspaces/pricing');
 expect(marketAtelierUrl('admin',['pilot','cash'],caps,'KM')).toBeNull();
 for(const role of ['finance','support','sourcing','agent_hub','agent_relais','agent_transitaire'])
  expect(marketAtelierUrl(role,destinations,caps,'KM')).toBeNull();
 const op={markets:[{market_code:'KM',capabilities:['pricing.read']},{market_code:'CM',capabilities:['team.read']}]};
 expect(marketAtelierUrl('market_operator',destinations,op,'CM')).toBe('/admin/workspaces/pricing');
 expect(marketAtelierUrl('market_operator',destinations,op,'KM')).toBe('/admin/workspaces/pricing?market=KM');
});

test('Recette guidée : lien réservé à qui peut réellement ouvrir la recette',()=>{
 const {guidedRecipeUrl}=require('../../public/dashboards/v44/bridge/post-navigation');
 const base='/dashboards/v43/orders/index.html?parcours=postes',d=['pilot','orders','docs'];
 const op={markets:[{market_code:'KM',capabilities:['operations.read']},{market_code:'CG',capabilities:['team.read']}]};
 expect(guidedRecipeUrl('market_operator',d,op,'KM')).toBe(base+'&market=KM');
 expect(guidedRecipeUrl('market_operator',d,op,'CG')).toBe(base+'&market=KM');
 expect(guidedRecipeUrl('market_operator',['pilot'],op,'KM')).toBeNull();
 expect(guidedRecipeUrl('market_operator',d,{markets:[{market_code:'KM',capabilities:['team.read']}]},'KM')).toBeNull();
 const admin={central:true,markets:[{market_code:'KM'},{market_code:'CM'}]};
 expect(guidedRecipeUrl('admin',d,admin,'CM')).toBe(base+'&market=CM');
 expect(guidedRecipeUrl('admin',d,admin,'ALL')).toBe(base);
 expect(guidedRecipeUrl('admin',d,{...admin,central:false},'CM')).toBeNull();
 for(const role of ['finance','support','sourcing','agent_hub','agent_relais','agent_transitaire'])expect(guidedRecipeUrl(role,d,{...admin,...op},'KM')).toBeNull();
});

test('Découvrir Komerce : chaque parcours du menu partenaire existe dans le guide',()=>{
 const {partnerJourneys}=require('../../public/dashboards/v44/bridge/post-navigation');
 const guide=require('fs').readFileSync(require('path').join(__dirname,'../../public/dashboards/v43/records/records-read.js'),'utf8');
 const block=guide.slice(guide.indexOf('const partnerFlows='),guide.indexOf('async function partnerGuide('));
 expect(partnerJourneys).toHaveLength(4);
 for(const [id] of partnerJourneys.slice(1))expect(block).toContain('"'+id+'"');
 expect(partnerJourneys.map(([,text])=>text).join(' ')).not.toMatch(/G\d\d|checkout|recette|PO/);
});

test('« Kanban Hub » ouvre les écrans Hub Scan First ; l’ancien lecteur ne sert plus qu’aux achats et dossiers', () => {
  const { hubScreens } = require('../../public/dashboards/v44/bridge/post-navigation');
  expect(hubScreens.map(([, label, url]) => [label, url])).toEqual([['Kanban Hub', '/admin/hub-mural'], ['Supervision Hub', '/admin/hub-responsable'], ['Poste agent', '/admin/hub-poste']]);
});
