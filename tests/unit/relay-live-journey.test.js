'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const fs = require('fs');
const vm = require('vm');

const read = file => fs.readFileSync(require.resolve(`../../public/dashboards/canonical/js/${file}`), 'utf8');

function relay() {
  const win = { URLSearchParams, Date, Promise, Math, JSON, Number, String, Object, Array, Set, Map, Error, setInterval:() => 1, clearInterval:() => {},
    location:{ pathname:'/admin/relais-live', search:'' }, history:{ pushState:jest.fn() }, addEventListener:jest.fn() };
  vm.runInNewContext(`${read('live-kit.js')}\n${read('hub-phase-header.js')}\n${read('hub-phone-scanner.js')}\n${read('relay-live.js')}`, win);
  return win.KomerceCanonicalRelayLive;
}

const ORDER = (over = {}) => ({
  id:'r-1', reference:'KMC-0101', status:'available', client_nom:'Fatima', relais_nom:'Relais Mitsamiouli', ile:'Grande Comore',
  heures_attente:80, age_jours:4, urgence:'haute', nb_items:2, cash_pending:true, payment_status:'pending', incidents_ouverts:0, market_code:'KM', ...over,
});
const DASH = { kpi:{ en_transit:4, disponibles:9, cash_a_encaisser:3, montant_cash_pending:45000, montant_cash_par_devise:[{ currency:'KMF', amount:45000 }], cash_sans_montant_local:0, collectes_aujourd_hui:2, collectes_7j:14, en_attente_72h:2, total_actives:20, incidents_ouverts:1 }, alertes:[] };
const OVERVIEW = { dash:DASH, first:{ orders:[ORDER(), ORDER({ id:'r-2', reference:'KMC-0102', heures_attente:10, urgence:'normale' })] }, fetched_at:'2026-10-01T10:00:00Z' };
const LIST = { orders:[ORDER(), ORDER({ id:'r-2', reference:'KMC-0102' })], total:2 };
const DETAIL = { order:{ id:'r-1', reference:'KMC-0101', status:'available', heures_attente:80, age_jours:4, pickup_code:'••1234' },
  client:{ nom:'Fatima', phone:'+269000000', email:'f@x.km' }, relais:{ nom:'Relais Mitsamiouli', ile:'Grande Comore', phone:'+269111111' },
  paiement:{ cash_pending:true, is_paid:false, total_kmf:12000, a_encaisser:{ amount:12000, currency:'KMF', available:true } }, items:[{ produit:'Coque', quantity:1 }],
  timeline:[{ status:'available', changed_by_name:'Agent', created_at:'2026-10-01T08:00:00Z' }], incidents:[{ type:'client_absent', priority:'normal', status:'open', created_at:'2026-10-01T09:00:00Z' }],
  notifications_envoyees:[{ message_preview:'Votre colis est prêt' }] };

const html = (search, data) => relay().renderHtml(search, data);
const crumbs = h => (h.match(/<nav class="kir-breadcrumb"[^>]*>([\s\S]*?)<\/nav>/) || [])[1]?.replace(/<i aria-hidden="true">›<\/i>/g, ' > ').replace(/<[^>]+>/g, '');
const back = h => { const m = h.match(/<a href="([^"]+)" data-cockpit-nav class="kir-back">([^<]+)<\/a>/); return m ? { href:m[1], label:m[2] } : null; };
const activeTab = h => (h.match(/is-active[^>]*>([^<]+)</) || [])[1];

test.each([
  ['Flux', '?view=overview', { ...OVERVIEW, queue:{ orders:[] } }],
  ['Incidents', '?view=incidents', { incidents:[] }],
  ['Historique', '?view=orders&list=collected', LIST],
  ['Dossier', '?view=order&order=r-1', DETAIL],
])('%s : le rendu ne crée jamais la navigation supérieure de repli', (_name, search, data) => {
  const h=html(search,data);
  expect(h).not.toContain('class="kir-domain-nav"');
  expect((h.match(/<nav class="kmc-relay-main-nav"/g)||[])).toHaveLength(1);
  const menu=h.split('<nav class="kmc-relay-main-nav"')[1]?.split('</nav>')[0]||'';
  expect((menu.match(/class="kmc-relay-main-tab/g)||[])).toHaveLength(4);
});

test('Flux : quatre étapes visibles, pas de fausse attestation physique', () => {
  const h=html('?view=overview',{...OVERVIEW,queue:{orders:[ORDER()]}});
  expect(h).toContain('Préparer les colis');
  expect(h).toContain('aria-label="Kanban Relais · étapes et actions"');
  for(const key of ['transit','receive','organize','available']) {
    expect(h).toContain('data-relay-lane="'+key+'"');
    expect(h).toContain('data-relay-stage="'+key+'"');
  }
  expect(h).toContain('Rangement libre');
  expect(h).toContain('Emplacement facultatif · non attesté');
  expect(h).toContain('href="/admin/relais-live?view=remises&amp;market=KM"');
  expect(h).not.toContain('data-workspace-action="collect"');
  expect(activeTab(h)).toBe('Flux Relais');
});

test('Flux : en transit peut ouvrir une réception canonique, sans exécuter de writer', () => {
  const h=html('?view=overview',{...OVERVIEW,queue:{orders:[ORDER({status:'shipped'})]}});
  expect(h).toContain('data-relay-stage-action="shipments"');
  expect(h).toContain('href="/admin/relais-live?view=execute&amp;market=KM&amp;focus=shipments"');
  expect(h).toContain('Après réception');
  expect(h).toContain('data-relay-stage-signal="waiting"');
  expect(h).not.toContain('data-workspace-action="receive"');
});

test('Flux vide : le parcours et les liens restent présents sans dossier fictif', () => {
  const h=html('?view=overview',{...OVERVIEW,queue:{orders:[]}});
  expect(h).toContain('Flux sans commande active');
  for(const key of ['transit','receive','organize','available']) {
    expect(h).toContain('data-relay-empty-lane="'+key+'"');
  }
  expect(h).toContain('Contrôler les arrivages');
  expect(h).toContain('Ouvrir les remises');
});

test('La remise enregistrée ne réapparaît pas dans le flux de préparation', () => {
  const h=html('?view=overview',{...OVERVIEW,queue:{orders:[ORDER({status:'collected',id:'r-99'})]}});
  expect(h).not.toContain('data-relay-workboard-order="r-99"');
  expect(h).toContain('Historique');
});

test('Incidents : anomalies reliées au dossier et signalements du relais', () => {
  const data={incidents:[{id:'i-1',order_id:'r-1',order_reference:'KMC-0101',
    incident_type:'colis_endommage',title:'Emballage abîmé',severity:'high',status:'open',
    source:'relay_report'}]};
  const h=html('?view=incidents',data);
  expect(h).toContain('Incidents &amp; SAV');
  expect(h).toContain('KMC-0101');
  expect(h).toContain('Emballage abîmé');
  expect(h).toContain('href="/admin/relais-live?view=order&amp;order=r-1&amp;from=incidents"');
  expect(h).toContain('Un dossier n’atteste pas la reprise physique ni le remboursement.');
  expect(h).toContain('Demandes de retour réservées aux agents habilités du Relais.');
  expect(read('relay-live.js')).toContain('data-relay-returns-link');
  expect(activeTab(h)).toBe('Incidents &amp; SAV');
});

test('Historique : consultation distincte du comptoir et du flux',()=>{
  const h=html('?view=orders&list=collected',LIST);
  expect(h).toContain('Historique des remises');
  expect(activeTab(h)).toBe('Historique');
  expect(h).toContain('Flux Relais');
});

test('Détail commande : aucune donnée sensible divulguée dans la projection',()=>{
  const h=html('?view=order&order=r-1',DETAIL);
  expect(h).toContain('Coque');
  expect(h).toContain('Client absent');
  for(const secret of ['+269000000','f@x.km','+269111111','••1234','Votre colis est prêt']) {
    expect(h).not.toContain(secret);
  }
});

test('Détail venant des incidents : le retour garde la file d’origine',()=>{
  const h=html('?view=order&order=r-1&from=incidents',DETAIL);
  expect(h).toContain('Retour aux incidents');
  expect(h).toContain('href="/admin/relais-live?view=incidents"');
});

test('Signalement : seul un POST incident est ajouté au cockpit de lecture',()=>{
  const src=read('relay-live.js');
  expect(src).toContain("method:'POST'");
  expect(src).toContain("+'/incident'");
  expect(src).toContain('data-relay-incident-form');
  expect(src).toContain('relayViewer=options?.user||null');
  expect(src).not.toContain("method:'DELETE'");
  expect(src).not.toContain('data-workspace-action="collect"');
});

test('Projection et simulation : mêmes sources et même cloisonnement rôle/marché',()=>{
  const src=read('relay-live.js');
  expect(src).toContain("api('/api/relay/dashboard')");
  expect(src).toContain("api('/api/relay/incidents')");
  expect(src).toContain("projection=live");
  expect(src).toContain('setViewer(relayViewer)');
});

test('V4 : COMBOX puis commandes, articles repliés, quantités physiques et aucun prix',()=>{
 const h=html('?view=v4&market=KM',{markets:['KM','CM'],orders:[
  ORDER({id:'ready',reference:'KREADY1',payment_status:'paid',cash_pending:false,relay_ready_units:6}),
  ORDER({id:'blocked',reference:'KBLOCK1',payment_status:'pending',relay_ready_units:4}),
  ORDER({id:'done',reference:'KDONE01',status:'collected',relay_handed_units:3}),
  ORDER({id:'foreign',reference:'KOTHER1',market_code:'CM',payment_status:'paid',relay_ready_units:9})
 ],shipments:{shipments:[{reference:'SHIP-1',receivable:true,boxes:[
  {reference:'BOX-1',orders:[{reference:'KBOX001',items:[{product:'Lampe',expected:2,received:null},{product:'Robe',expected:3,received:null}]}]},
  {reference:'BOX-2',orders:[{reference:'KBOX002',items:[{product:'Coque',expected:1,received:1,received_gap:0}]}]}
 ]}]}});
 // V42 : l'onglet Réception & tri porte la carte « KOMBOX confiées au relais » et les indicateurs ; la remise client est un autre onglet.
 expect((h.match(/data-relay-v4-lane=/g)||[])).toHaveLength(1);
 expect(h).toContain('KOMBOX confiées au relais');
 expect(h).toContain('Remise client (1)');
 expect(h).toContain('<dt>KOMBOX à réceptionner</dt><dd>1</dd>');
 expect(h).toContain('<dt>KOMBOX reçues</dt><dd>1</dd>');
 expect(h).toContain('<dt>Articles à contrôler</dt><dd>5</dd>');
 expect(h).toContain('data-hub-phase="relay_receipt"');
 expect(h).toContain('Scanner téléphone');
 expect(h).toContain('BOX-1');
 expect(h).toContain('5 articles annoncés');
 expect(h).toContain('KBOX001');
 expect(h).not.toContain('BOX-2');
 expect(h).not.toContain('KBLOCK1');
 expect(h).not.toContain('KOTHER1');
 expect(h).not.toContain('Fatima');
 expect(h).not.toContain('KMF');
 expect(h).not.toMatch(/<details[^>]*\sopen(?:\s|>)/);
 expect(h).not.toContain('data-workspace-action=');
 const handover=html('?view=v4&market=KM&tab=handover',{markets:['KM'],orders:[
  ORDER({id:'ready',reference:'KREADY1',payment_status:'paid',cash_pending:false,relay_ready_units:6}),
  ORDER({id:'done',reference:'KDONE01',status:'collected',relay_handed_units:3})],shipments:{shipments:[]}});
 expect((handover.match(/data-relay-v4-lane=/g)||[])).toHaveLength(2);
 expect(handover).toContain('À remettre');
 expect(handover).toContain('Remises');
 expect(handover).toContain('6 articles disponibles');
 expect(handover).toContain('3 articles remis');
});
test('V4 : un écart attesté reste dans la file COMBOX et les quantités commandées ne sont pas des quantités à remettre',()=>{
 const h=html('?view=v4&market=KM&sel=ready',{orders:[ORDER({id:'ready',payment_status:'paid',relay_ready_units:2})],
  detail:{order:{id:'ready'},items:[{produit:'Coque',quantity:5}]},
  shipments:{shipments:[{reference:'SHIP',receivable:false,boxes:[{reference:'BOX-GAP',orders:[{reference:'KREF001',items:[{expected:2,received:1,received_gap:1}]}]}]}]}});
 expect(h).toContain('Écart sur expédition');
 const ho=html('?view=v4&market=KM&sel=ready&tab=handover',{orders:[ORDER({id:'ready',payment_status:'paid',relay_ready_units:2})],detail:{order:{id:'ready'},items:[{produit:'Coque',quantity:5}]},shipments:{shipments:[]}});
 expect(ho).toContain('2 articles disponibles');
 expect(ho).toContain('5 commandé(s)');
 expect(ho).toContain('Articles de la commande');
});
test('V4 : erreur manifeste affichée, pas de COMBOX fictive ni de prêt au retrait sans quantité',()=>{
 const h=html('?view=v4&market=KM',{shipmentsError:true,orders:[ORDER({payment_status:'paid',relay_ready_units:0})]});
 expect(h).toContain('Arrivages indisponibles');
 expect(h).not.toContain('data-relay-v4-box=');
 expect(h).not.toContain('data-relay-v4-order=');
});

 test('URL Relais normale : Réception & tri est la vue par défaut',()=>{
   const h=html('',{selectedMarket:'KM',markets:['KM'],orders:[],shipments:{shipments:[]}});
   expect(h).toContain('data-relay-v4');
   expect(h).toContain('data-relay-v4-lane="expected"');
   expect(h).toContain('data-relay-v42-tab="handover"');
   expect(h).toContain('/admin/relais-live?view=overview');
 });

test('V4 fidèle : un seul marché (shell), deux gestes distincts et boutons canoniques',()=>{
 const data={selectedMarket:'KM',orders:[],shipments:{shipments:[{reference:'S1',receivable:true,transport_mode:'air',boxes:[{reference:'BOX-1',orders:[{reference:'KREF001',items:[{product:'Lampe',expected:2,received:null}]}]}]}]}};
 const h=html('?market=KM',data);
 expect(h).not.toContain('<select name="market"');
 expect(h).toContain('name="market" value="KM"');
 expect(h).toContain('name="search"');
 expect(h).toContain('name="box"');
 expect(h).toContain('kmc-relay-v4-button is-primary');
 expect(h).toContain('Commandes (1)');
 expect(h).toContain('À contrôler');
 const exact=html('?market=KM&box=BOX-1',data);
 expect(exact).toContain('kmc-relay-v4-content" open');
 expect(exact).toContain('Ouverture du manifeste uniquement');
 expect(html('?market=KM&box=BOX-999',data)).toContain('COMBOX introuvable');
});


test('V42 Relais : pas de réception fictive avant arrivée, écart et quantité reçue explicités',()=>{
 const h=html('?view=v4&market=KM',{orders:[],shipments:{shipments:[
  {reference:'SHIP-EN-TRANSIT',receivable:false,transport_mode:'sea',boxes:[{reference:'BOX-WAIT',orders:[{reference:'KWAIT01',items:[{product:'Lampe',expected:8,received:null,received_gap:null}]}]}]},
  {reference:'SHIP-ARRIVE',receivable:true,transport_mode:'air',boxes:[{reference:'BOX-GAP',orders:[{reference:'KGAP001',items:[{product:'Coque',expected:5,received:3,received_gap:2}]}]}]}
 ]}});
 expect(h).toContain('<dt>KOMBOX à réceptionner</dt><dd>1</dd>');
 expect(h).toContain('<dt>Articles à contrôler</dt><dd>2</dd>');
 expect(h).toContain('3 reçu(s) · Écart 2');
 expect(h).toContain('5 attendu(s)');
 expect(h).toContain('SHIP-EN-TRANSIT · Maritime');
 expect(h).toContain('SHIP-ARRIVE · Aérien');
 expect(h).not.toContain('data-workspace-action=');
});


test('V42 Relais : la consultation des articles et la recherche restent dans Remise client',()=>{
 const data={orders:[ORDER({id:'ready',reference:'KREADY1',payment_status:'paid',relay_ready_units:2})],shipments:{shipments:[]}};
 const h=html('?view=v4&market=KM&tab=handover',data);
 expect(h).toContain('tab=handover&amp;sel=ready');
 expect(h).toContain('name="tab" value="handover"');
 const selected=html('?view=v4&market=KM&tab=handover&sel=ready',{...data,detail:{order:{id:'ready'},items:[{produit:'Coque',quantity:2}]}});
 expect(selected).toContain('class="kmc-relay-v4-content" open><summary>Articles de la commande');
});
