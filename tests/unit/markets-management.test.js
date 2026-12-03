'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */

const fs = require('fs');
const path = require('path');
const mgmt = require('../../public/dashboards/canonical/js/markets-management.js');

function fakeDoc() {
  const make = tag => ({
    tag, children: [], className: '', textContent: '', dataset: {}, listeners: {},
    appendChild(c) { this.children.push(c); return c; },
    replaceChildren() { this.children = []; },
    setAttribute() {},
    addEventListener(name, fn) { this.listeners[name] = fn; },
  });
  return { createElement: make };
}

function walk(node, out = []) {
  out.push(node);
  (node.children || []).forEach(child => walk(child, out));
  return out;
}

function response(body, ok = true, status = 200) {
  return Promise.resolve({ ok, status, json: () => Promise.resolve(body) });
}

describe('markets-management — transitions affichées', () => {
  test('ouvrir depuis PROVISIONING, suspendre/rouvrir ensuite, jamais de clôture dans l’UI', () => {
    expect(mgmt.actionsFor('PROVISIONING')).toEqual([{ target: 'ACTIVE', label: 'Ouvrir' }]);
    expect(mgmt.actionsFor('ACTIVE')).toEqual([{ target: 'SUSPENDED', label: 'Suspendre' }]);
    expect(mgmt.actionsFor('SUSPENDED')).toEqual([{ target: 'ACTIVE', label: 'Rouvrir' }]);
    expect(mgmt.actionsFor('CLOSED')).toEqual([]);
    expect(mgmt.statusLabel('ACTIVE')).toBe('Ouvert');
    expect(mgmt.confirmMessage({ code: 'CM', name: 'Cameroun' }, { target: 'SUSPENDED' })).toContain('suspendre');
  });
});

describe('markets-management — montage', () => {
  const markets = [{ code: 'CM', name: 'Cameroun', currency: 'XAF', lifecycle_status: 'PROVISIONING', active_members: 1 }];

  test('liste via /api/admin/markets et POST lifecycle après confirmation', async () => {
    const calls = [];
    const fetchImpl = jest.fn((url, options) => {
      calls.push([url, options.method]);
      if (url.endsWith('/lifecycle')) return response({ changed: true });
      return response({ markets });
    });
    const host = fakeDoc().createElement('section');
    const doc = fakeDoc();
    await mgmt.mount(host, { document: doc, fetch: fetchImpl, confirm: () => true });
    expect(calls[0]).toEqual(['/api/admin/markets', 'GET']);
    const open = walk(host).find(n => n.dataset && n.dataset.lifecycleTarget === 'ACTIVE');
    expect(open).toBeTruthy();
    await open.listeners.click();
    expect(calls).toContainEqual(['/api/admin/markets/CM/lifecycle', 'POST']);
    expect(JSON.parse(fetchImpl.mock.calls.find(c => c[0].endsWith('/lifecycle'))[1].body)).toEqual({ status: 'ACTIVE' });
  });

  test('sans confirmation aucune mutation ; refus serveur affiché', async () => {
    const fetchImpl = jest.fn(() => response({ markets }));
    const host = fakeDoc().createElement('section');
    await mgmt.mount(host, { document: fakeDoc(), fetch: fetchImpl, confirm: () => false });
    const open = walk(host).find(n => n.dataset && n.dataset.lifecycleTarget === 'ACTIVE');
    await open.listeners.click();
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    const failing = jest.fn((url) => (url.endsWith('/lifecycle')
      ? response({ error: 'Activation refusée', code: 'MARKET_NOT_READY_FOR_ACTIVATION' }, false, 409)
      : response({ markets })));
    const host2 = fakeDoc().createElement('section');
    await mgmt.mount(host2, { document: fakeDoc(), fetch: failing, confirm: () => true });
    await walk(host2).find(n => n.dataset && n.dataset.lifecycleTarget === 'ACTIVE').listeners.click();
    expect(walk(host2).some(n => n.textContent === 'Activation refusée')).toBe(true);
  });

  test('readiness serveur négative empêche ouverture après consultation des écarts',async()=>{
    const fetchImpl=jest.fn(url=>url.endsWith('/control-plane')?response({gaps:[{code:'NO_RELAIS'}],readiness:{ready_for_activation:false}}):response({markets}));
    const host=fakeDoc().createElement('section');
    await mgmt.mount(host,{document:fakeDoc(),fetch:fetchImpl,confirm:()=>true});
    await walk(host).find(n=>n.textContent==='Voir les écarts').listeners.click();
    expect(walk(host).find(n=>n.dataset?.lifecycleTarget==='ACTIVE').disabled).toBe(true);
    expect(fetchImpl.mock.calls.some(c=>c[0].endsWith('/lifecycle'))).toBe(false);
  });

  test('écarts : lecture du control-plane serveur', async () => {
    const fetchImpl = jest.fn(url => (url.endsWith('/control-plane')
      ? response({ gaps: [{ code: 'NO_RELAIS', message: 'Aucun relais actif.' }] })
      : response({ markets })));
    const host = fakeDoc().createElement('section');
    await mgmt.mount(host, { document: fakeDoc(), fetch: fetchImpl });
    const gaps = walk(host).find(n => n.textContent === 'Voir les écarts');
    await gaps.listeners.click();
    expect(walk(host).some(n => n.textContent === 'Aucun relais actif.')).toBe(true);
  });

  test('lot 5 : sans preuve, formulaire d\u2019attestation ; soumission via la route centrale existante', async () => {
    const calls = [];
    const fetchImpl = jest.fn((url, options) => {
      calls.push([url, options.method]);
      if (url.endsWith('/delivery-attestations')) return response({ attestation: { id: 'a1' } }, true, 201);
      if (url.endsWith('/control-plane')) {
        return response({
          gaps: [{ code: 'NO_DELIVERY_PROOF', message: 'Aucune liaison de livraison attestée.' }],
          carriers: [{ id: 'c1', name: 'Transitaire X' }],
          deliveryProof: { proven: false, basis: null, attestation: null },
        });
      }
      return response({ markets });
    });
    const host = fakeDoc().createElement('section');
    await mgmt.mount(host, { document: fakeDoc(), fetch: fetchImpl, confirm: () => true });
    await walk(host).find(n => n.textContent === 'Voir les écarts').listeners.click();
    const form = walk(host).find(n => n.tag === 'form');
    expect(form).toBeTruthy();
    const f = form.fields;
    expect(f.carrier_id.children.map(o => o.textContent)).toContain('Transitaire X');
    Object.assign(f.carrier_id, { value: 'c1' });
    Object.assign(f.mode, { value: 'SEA' });
    Object.assign(f.origin_ref, { value: 'DXB' });
    Object.assign(f.freight_rate, { value: '2.5' });
    Object.assign(f.rate_currency, { value: 'usd' });
    Object.assign(f.rate_unit, { value: 'PER_KG' });
    Object.assign(f.transit_days, { value: '30' });
    Object.assign(f.evidence_ref, { value: 'CONTRAT-1' });
    Object.assign(f.valid_until, { value: '2027-01-31' });
    await form.listeners.submit({ preventDefault() {} });
    expect(calls).toContainEqual(['/api/admin/markets/CM/delivery-attestations', 'POST']);
    const sent = JSON.parse(fetchImpl.mock.calls.find(c => c[0].endsWith('/delivery-attestations'))[1].body);
    expect(sent).toMatchObject({ carrier_id: 'c1', mode: 'SEA', origin_ref: 'DXB', freight_rate: 2.5, rate_currency: 'USD', rate_unit: 'PER_KG', transit_days: 30, evidence_ref: 'CONTRAT-1' });
    expect(sent.valid_until).toBe('2027-01-31T23:59:59.000Z');
  });

  test('lot 5 : attestation valide affichée comme un coût, révocable avec motif et confirmation', async () => {
    const control = {
      gaps: [],
      deliveryProof: { proven: true, basis: 'ATTESTATION', attestation: {
        id: 'a1', carrier_name: 'Transitaire X', mode: 'SEA', origin_ref: 'DXB', freight_rate: '2.5',
        rate_currency: 'USD', rate_unit: 'PER_KG', transit_days: 30, evidence_ref: 'CONTRAT-1', valid_until: '2027-01-31T00:00:00Z',
      } },
    };
    const fetchImpl = jest.fn((url) => (url.endsWith('/control-plane') ? response(control)
      : url.endsWith('/revoke') ? response({ revoked: true }) : response({ markets })));
    const host = fakeDoc().createElement('section');
    const confirm = jest.fn(() => true);
    await mgmt.mount(host, { document: fakeDoc(), fetch: fetchImpl, confirm });
    await walk(host).find(n => n.textContent === 'Voir les écarts').listeners.click();
    expect(walk(host).some(n => /coût 2\.5 USD\/kg \(coût, pas un prix de vente\)/.test(n.textContent))).toBe(true);
    const form = walk(host).find(n => n.tag === 'form');
    Object.assign(form.fields.reason, { value: 'contrat résilié' });
    await form.listeners.submit({ preventDefault() {} });
    expect(confirm).toHaveBeenCalled();
    const revoke = fetchImpl.mock.calls.find(c => c[0].endsWith('/delivery-attestations/a1/revoke'));
    expect(revoke).toBeTruthy();
    expect(JSON.parse(revoke[1].body)).toEqual({ reason: 'contrat résilié' });
  });

  test('lot 5 : preuve par l\u2019historique → aucun formulaire à saisir', async () => {
    const fetchImpl = jest.fn(url => (url.endsWith('/control-plane')
      ? response({ gaps: [], deliveryProof: { proven: true, basis: 'HISTORY', collected_orders: 7, attestation: null } })
      : response({ markets })));
    const host = fakeDoc().createElement('section');
    await mgmt.mount(host, { document: fakeDoc(), fetch: fetchImpl });
    await walk(host).find(n => n.textContent === 'Voir les écarts').listeners.click();
    expect(walk(host).some(n => n.tag === 'form')).toBe(false);
    expect(walk(host).some(n => /historique \(7 commandes remises\)/.test(n.textContent))).toBe(true);
  });

  test('access.html charge le script et il réutilise uniquement /api/admin/markets', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', '..', 'public/dashboards/canonical/access.html'), 'utf8');
    expect(html).toContain('/dashboards/canonical/js/markets-management.js');
    const src = fs.readFileSync(path.join(__dirname, '..', '..', 'public/dashboards/canonical/js/markets-management.js'), 'utf8');
    expect(src).not.toMatch(/\/api\/(?!admin\/markets)/);
  });
});

describe('initialisation centrale #4370 — contrat nommé', () => {
  const values = {
    code:'ga', name:'Gabon', currency:'xaf', minor_unit:'0', business_timezone:'Africa/Libreville',
    central_referent_user_id:'u1', last_name:'Díallo', first_name:'Jean François', phone:'+24161234567',
    cash_enabled:'true', confirmation_mode:'SINGLE',
    'limit_cash.custody.receive':'100', 'limit_execution.cash.confirm':'200',
    'limit_settlement.receive':'300', 'limit_finance.act':'400',
  };
  test('adresse générée et cash seul, aucun relais obligatoire', () => {
    expect(mgmt.professionalAddress(values.last_name,values.first_name)).toBe('diallo.jean-francois@komerce.co');
    expect(mgmt.initialPayload(values)).toMatchObject({
      code:'GA', currency:'XAF', business_timezone:'Africa/Libreville', lead:{last_name:'Díallo',first_name:'Jean François',phone:'+24161234567'},
      payment_provider:null, cash_policy:{cash_enabled:true,confirmation_mode:'SINGLE'},initial_relais:null,
    });
    expect(mgmt.initialPayload(values).lead.email).toBeUndefined();
  });
  test('refuse les plafonds non renseignés et aucun moyen de paiement', () => {
    expect(() => mgmt.initialPayload({...values,'limit_finance.act':''})).toThrow(/plafond/);
    expect(() => mgmt.initialPayload({...values,cash_enabled:'false'})).toThrow(/paiement/);
  });
  test('refuse un relais partiel plutôt que fabriquer ses données', () => {
    expect(() => mgmt.initialPayload({...values,relay_name:'Libreville'})).toThrow(/relais/);
  });
});

test('central collection needs separate evidence per selected method', () => {
  const base = {code:'GA',name:'Gabon',currency:'XAF',minor_unit:'0',business_timezone:'Africa/Libreville',central_referent_user_id:'u1',last_name:'Diallo',first_name:'Jean',phone:'+24161234567',cash_enabled:'false',confirmation_mode:'SINGLE', 'limit_cash.custody.receive':'100','limit_execution.cash.confirm':'200','limit_settlement.receive':'300','limit_finance.act':'400'};
  expect(() => mgmt.initialPayload({...base,stripe_eur:'true'})).toThrow(/décision/);
  expect(mgmt.initialPayload({...base,stripe_eur:'true',stripe_eur_evidence:'DECISION-12'}).central_collection_modes).toEqual([{payment_mode:'stripe_eur',evidence_ref:'DECISION-12'}]);
});

test('resume an initialized market by completing its missing timezone without reprovisioning',async()=>{
  const market={code:'GA',name:'Gabon',currency:'XAF',minor_unit:0,lifecycle_status:'PROVISIONING',business_timezone:null};
  const fetchImpl=jest.fn((url,options)=>{
    if(url.endsWith('/reprovision'))return response({changed:true,market:{...market,business_timezone:'Africa/Libreville'}});
    if(url.endsWith('/control-plane'))return response({market,assignment:{status:'ACTIVE'},gaps:[{code:'NO_BUSINESS_TIMEZONE',message:'Fuseau requis'}]});
    return response({markets:[market]});
  });
  const doc=fakeDoc(),host=doc.createElement('section');
  await mgmt.mount(host,{document:doc,fetch:fetchImpl});
  await walk(host).find(n=>n.textContent==='Voir les écarts').listeners.click();
  const form=walk(host).find(n=>n.tag==='form'&&n.fields?.business_timezone);
  expect(form).toBeTruthy();
  expect(walk(host).some(n=>n.textContent==='Initialiser ce marché existant')).toBe(false);
  form.fields.business_timezone.value='Africa/Libreville';
  await form.listeners.submit({preventDefault(){}});
  const mutations=fetchImpl.mock.calls.filter(([url,options])=>options.method==='POST');
  expect(mutations).toHaveLength(1);
  expect(mutations[0][0]).toBe('/api/admin/markets/GA/reprovision');
  expect(JSON.parse(mutations[0][1].body)).toEqual({operation:'complete_timezone',business_timezone:'Africa/Libreville'});
});
test('historical market resumes its original identity in the wizard without creating a second market',async()=>{
  const market={code:'GA',name:'Gabon',currency:'XAF',minor_unit:0,lifecycle_status:'PROVISIONING',business_timezone:null};
  const fetchImpl=jest.fn(url=>url.endsWith('/control-plane')?response({market,assignment:null,gaps:[]}):
    url.endsWith('/central-authority')?response({currency_options:[{code:'XAF',minor_unit:0}]}):response({markets:[market]}));
  const doc=fakeDoc(),host=doc.createElement('section');
  await mgmt.mount(host,{document:doc,fetch:fetchImpl});
  await walk(host).find(n=>n.textContent==='Voir les écarts').listeners.click();
  await walk(host).find(n=>n.textContent==='Initialiser ce marché existant').listeners.click();
  const form=walk(host).find(n=>n.tag==='form'&&n.fields?.code);
  expect(form.fields.code.value).toBe('GA');
  expect(form.fields.code.readOnly).toBe(true);
  expect(form.fields.name.value).toBe('Gabon');
  expect(form.fields.currency.disabled).toBe(true);
  expect(form.fields.minor_unit.value).toBe('0');
  expect(fetchImpl.mock.calls.every(([,options])=>options.method==='GET')).toBe(true);
});

test('la surface embarquée permet un dossier marché unique et un assistant explicite',()=>{
 const src=require('fs').readFileSync(require('path').join(__dirname,'../../public/dashboards/canonical/js/markets-management.js'),'utf8');
 expect(src).toContain('payload.markets.filter(m=>!ctx.marketCode||m.code===ctx.marketCode)');
 expect(src).toContain('if(options.openWizard&&!ctx.marketCode)await ctx.onWizardOpen()');
});

test('le mandat est distinct de la boutique et la fin affiche les contrôles non couverts',()=>{
 const src=require('fs').readFileSync(require('path').join(__dirname,'../../public/dashboards/canonical/js/markets-management.js'),'utf8');
 expect(src).toContain('renderMandate(doc,cell,state,market,options)');
 expect(src).toContain("exit.ready_to_end!==true");
 expect(src).toContain('exit.not_covered');
 expect(src).toContain("'/assignment/status'");
});
