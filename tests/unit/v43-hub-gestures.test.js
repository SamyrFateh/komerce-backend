/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Lot C V43 groupe 2 (correction Opus) : les gestes du Hub sont déclenchés par les BOUTONS DE LA MAQUETTE et passent par W.* puis relecture ; aucun handler ne mute l'état local (S.*).
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('fs');
const path = require('path');
const G = require('../../scripts/v43-front/hub-gestures.js');
const W = require('../../scripts/v43-front/hub-writer.js');
const V43 = path.join(__dirname, '../../public/dashboards/v43/hub');
const SRC = fs.readFileSync(path.join(__dirname, '../../scripts/v43-front/hub-gestures.js'), 'utf8');
const SERVED = fs.readFileSync(path.join(V43, 'hub-render.js'), 'utf8');

describe('absence de mutation simulée', () => {
  test('chaque handler de geste appelle W.* et ne mute aucun état simulé (S.*, .state=, .box=, push)', () => {
    for (const [name, fn] of Object.entries(G.GESTURES)) {
      const code = fn.toString();
      expect(code).toMatch(/\bW\.[a-zA-Z]+\(|\b(?:move|confirmation)\(W,/);
      expect(code).not.toMatch(/\bS\.|\.(state|box|stage|proof|weight|verified|identified)\s*=[^=]|\.push\(|\.splice\(|delete\s/);
    }
    expect(SRC).not.toMatch(/\bS\.[a-z]|localStorage|sessionStorage|indexedDB/);
    expect(SRC).toMatch(/W\.boxFill\(/); expect(SRC).toMatch(/W\.boxUnfill\(/);
  });
  test('le module servi n’a plus aucun handler de mutation pour ces boutons et délègue au point d’appel unique', () => {
    for (const a of Object.keys(G.GESTURES)) expect(SERVED).not.toMatch(new RegExp("case'" + a + "':|a==='" + a + "'"));
    expect(SERVED.split('V43HubGestures.run(').length - 1).toBe(1);
  });
});

describe('boutons de la maquette -> requêtes', () => {
  const H = { canWrite: true, markets:['KM'], rights: { po: true, commitment: true, payment: true },
    pos: [{ id: 'P1', reference: 'PO-1', market: 'KM', amount: 120, currency: 'EUR' }],
    boxes: [{ market: 'KM', id: 'BU', reference: 'KM-BOX-1', contents: [{ allocation_id: 'AL-OTHER', order: 'ORD-1', quantity: 1 }, { allocation_id: 'AL2', order: 'ORD-1', quantity: 1 }] }],
    fillable: [{ market: 'KM', allocation_id: 'AL-OTHER', from_unit_id: 'FU0', order: 'ORD-1', product: 'Lampe', quantity: 1 }, { market: 'KM', allocation_id: 'AL1', from_unit_id: 'FU1', order: 'ORD-1', product: 'Lampe', purchase_order_id: 'P1', quantity: 1 }] };
  const fields = { '#proof': 'PREUVE', '#tracking': 'TRK', '#weight': '4,5', '#unitScan': 'CODE-1', '#dirPayProof': 'PAY', '#sealChecked': { checked: true }, '#boxScan': 'KQ1_' + 'A'.repeat(32), '#packFilter':'KM|R1|SEA' };
  const ctx = { tell: jest.fn(), $: s => (fields[s] && fields[s].checked !== undefined ? fields[s] : fields[s] === undefined ? null : { value: fields[s] }),
    po: id => (id === 'PO-1' ? { market: 'KM', lines: [{ id: 'PO-1-1', order: 'ORD-1' }] } : null),
    unit: id => (id === 'ART-1' || id === 'CODE-1' ? { id: 'ART-1', po: 'PO-1', line: 'PO-1-1', sku: 'Lampe' } : null),
    box: id => (id === 'KM-BOX-1' ? { id, group: 'KM|R1|SEA', state:'open' } : null), activeBox: () => ({ id: 'KM-BOX-1', group: 'KM|R1|SEA',state:'open' }), select:jest.fn() };
  const labelReply = allocation_id => jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, label: { target_type: 'ARTICLE', allocation_id } }) }));
  const req = (a, id, send) => G.GESTURES[a](W, H, ctx, a, id, null, send);
  test('engage / dir-pay / buy / print', () => {
    expect(req('engage', 'PO-1')).toEqual([{ method: 'POST', url: '/api/purchasing/po/P1/authorize-commitment', body: { proof_ref: 'PREUVE', amount: 120, currency: 'EUR' } }]);
    expect(req('dir-pay', 'PO-1')[0]).toMatchObject({ url: '/api/purchasing/po/P1/authorize-payment', body: { proof_ref: 'PAY' } });
    expect(req('buy', 'PO-1')[0]).toEqual({ method: 'POST', url: '/api/purchasing/po/P1/confirm', body: { supplier_order_id: 'PREUVE', tracking_number: 'TRK' } });
    expect(req('print', 'PO-1')[0].url).toBe('/api/admin/workspaces/operations/market/KM/labels/articles/AL1/issue');
  });
  test('13 « Vérifier QR » : transition serveur réelle PACKED -> DISPATCHED, scan du champ de la maquette', () => {
    expect(req('verify-box', 'KM-BOX-1')[0]).toEqual({ method: 'POST', url: '/api/admin/workspaces/operations/market/KM/boxes/BU/advance', body: { box_qr_scan: 'KQ1_' + 'A'.repeat(32), label_applied_confirmed: true, to_state: 'DISPATCHED' } });
    const keep = fields['#boxScan']; fields['#boxScan'] = '';
    expect(() => req('verify-box', 'KM-BOX-1')).toThrow(/Scanner l’étiquette/);
    fields['#boxScan'] = keep;
  });
  test('2 v4-launch = submit (canal ignoré) ; 5 v11-confirm = confirm ; v5-confirm passe par `buy` (brouillon du module)', () => {
    fields['#v11Ref'] = 'CONF-9';
    expect(req('v4-launch', 'PO-1')).toEqual([{ method: 'POST', url: '/api/purchasing/po/P1/submit', body: {} }]);
    expect(req('v11-confirm', 'PO-1')[0]).toEqual({ method: 'POST', url: '/api/purchasing/po/P1/confirm', body: { supplier_order_id: 'CONF-9' } });
    expect(SERVED).toMatch(/a==='v5-next'/); expect(SERVED).toMatch(/v5PrevAction\('buy'/);
  });
  test('KOMBOX : créer, remplir, retirer, fermer (poids saisi dans la maquette)', async () => {
    expect(req('new-box', 'KM|R1|SEA')[0]).toEqual({ method: 'POST', url: '/api/admin/workspaces/operations/market/KM/boxes', body: { workshop: { relay: 'R1', rail: 'SEA_STANDARD' } } });
    const boxReply=jest.fn(async()=>({ok:true,status:200,json:async()=>({label:{target_type:'COMBOX',physical_unit_id:'BU'}})}));
    G.configure({W,send:boxReply,hub:()=>H}); await G.run('identify-box','',null,ctx);
    expect(ctx.select).toHaveBeenCalledWith(expect.objectContaining({id:'KM-BOX-1'}));
    const lookup = labelReply('AL1');
    expect((await req('scan-unit', 'KM-BOX-1', lookup))[0]).toEqual({ method: 'POST', url: '/api/admin/workspaces/operations/market/KM/boxes/BU/fill', body: { allocation_id: 'AL1', box_reference_scan: 'KQ1_' + 'A'.repeat(32), evidence_method: 'SCAN', evidence_code: 'CODE-1', quantity: 1, from_unit_id: 'FU1' } });
    expect(lookup).toHaveBeenCalledWith('/api/admin/workspaces/operations/market/KM/labels/resolve?code=CODE-1', expect.objectContaining({ method: 'GET' }));
    expect((await req('remove-unit', 'ART-1', labelReply('AL2')))[0]).toMatchObject({ url: '/api/admin/workspaces/operations/market/KM/boxes/BU/unfill', body: { allocation_id: 'AL2', evidence_code: 'CODE-1' } });
    expect(G.sealProblem(H,'KM-BOX-1',false,'4.5')).toMatch(/contrôle physique/);
    for(const bad of ['',0,-1,'abc',100001])expect(G.sealProblem(H,'KM-BOX-1',true,bad)).toMatch(/poids réel positif/);
    expect(G.sealProblem({...H,boxes:[{...H.boxes[0],contents:[]}]},'KM-BOX-1',true,4.5)).toMatch(/Ajouter au moins un article/);
    expect(G.sealProblem(H,'KM-BOX-1',true,4.5)).toBe('');
    expect(req('seal', 'KM-BOX-1')[0]).toEqual({ method: 'POST', url: '/api/admin/workspaces/operations/market/KM/boxes/BU/close', body: { box_reference_scan: 'KQ1_' + 'A'.repeat(32), weight_kg: 4.5 } });
    await expect(req('scan-unit', 'KM-BOX-1', labelReply('UNKNOWN'))).rejects.toThrow(/absent des allocations/);
    const duplicate = { ...H, fillable: [...H.fillable, { ...H.fillable[1], from_unit_id: 'FU2' }] };
    await expect(G.GESTURES['scan-unit'](W, duplicate, ctx, 'scan-unit', 'KM-BOX-1', null, labelReply('AL1'))).rejects.toThrow(/Plusieurs sources/);
    await expect(req('scan-unit', 'KM-BOX-1', jest.fn(async () => ({ok:false,status:404,json:async()=>({code:'HUB_LABEL_NOT_FOUND'})})))).rejects.toThrow(/HUB_LABEL_NOT_FOUND/);
    await expect(req('scan-unit', 'KM-BOX-1', jest.fn(async () => ({ok:true,status:200,json:async()=>({label:{target_type:'COMBOX',physical_unit_id:'BU'}})})))).rejects.toThrow(/étiquette ARTICLE/);
    fields['#sealChecked'] = { checked: false };
    expect(() => req('seal', 'KM-BOX-1')).toThrow(/contrôle physique/);
  });
});

describe('droits serveur : engagement, paiement et achat actifs selon les droits lus (jamais figés)', () => {
  const pos = [{ id: 'P1', reference: 'PO-1', market: 'KM', amount: 5, currency: 'EUR' }];
  const run = async (a, rights) => { const send = jest.fn(async () => ({ ok: true, status: 201, json: async () => ({}) })), tell = jest.fn();
    G.configure({ W, send, reread: async () => {}, hub: () => ({ canWrite: false, rights, pos, boxes: [], fillable: [] }) }); await G.run(a, 'PO-1', { disabled: false }, { tell, $: () => ({ value: 'X' }) }); return { send, tell }; };
  test('autorisation détenue (ou non lue) : la requête part ; refus du serveur affiché tel quel ailleurs', async () => {
    expect((await run('engage', { po: true, commitment: true, payment: false })).send).toHaveBeenCalledTimes(1);
    expect((await run('dir-pay', { po: true, commitment: false, payment: true })).send).toHaveBeenCalledTimes(1);
    expect((await run('engage', { po: true, commitment: null, payment: null })).send).toHaveBeenCalledTimes(1);
    expect((await run('buy', { po: true, commitment: false, payment: false })).send).toHaveBeenCalledTimes(1);
  });
  test('autorisation non détenue ou rôle sans achat : aucun envoi, message explicite', async () => {
    const r = await run('engage', { po: true, commitment: false, payment: true }); expect(r.send).not.toHaveBeenCalled(); expect(r.tell).toHaveBeenCalledWith(expect.stringMatching(/engagement non détenue/), true);
    expect((await run('dir-pay', { po: true, commitment: true, payment: false })).send).not.toHaveBeenCalled();
    expect((await run('buy', { po: false, commitment: null, payment: null })).send).not.toHaveBeenCalled();
  });
});

describe('exécution : un envoi à la fois, pas d’optimisme, relecture, refus tel quel', () => {
  const H = { canWrite: true, rights: { po: true, commitment: true, payment: true }, pos: [{ id: 'P1', reference: 'PO-1', market: 'KM', amount: 5, currency: 'EUR' }], boxes: [], fillable: [] };
  const mk = send => { const reread = jest.fn(async () => {}), tell = jest.fn(); G.configure({ W, send, reread, hub: () => H }); return { reread, tell, c: { tell, $: () => ({ value: 'X' }) } }; };
  test('succès : bouton désactivé en vol, envoi unique, relecture', async () => {
    let release; const send = jest.fn(() => new Promise(r => { release = () => r({ ok: true, status: 200, json: async () => ({}) }); }));
    const { reread, tell, c } = mk(send); const b = { disabled: false, isConnected: true };
    const p = G.run('buy', 'PO-1', b, c); expect(b.disabled).toBe(true);
    await G.run('buy', 'PO-1', { disabled: false }, c); expect(send).toHaveBeenCalledTimes(1); expect(tell).toHaveBeenCalledWith('Un envoi est déjà en cours.', true);
    release(); await p; expect(reread).toHaveBeenCalledTimes(1); expect(b.disabled).toBe(false);
  });
  test('refus : message du serveur tel quel, aucune relecture', async () => {
    const send = jest.fn(async () => ({ ok: false, status: 409, json: async () => ({ code: 'X_REFUS', error: 'Message serveur' }) }));
    const { reread, tell, c } = mk(send); await G.run('buy', 'PO-1', { disabled: false, isConnected: true }, c);
    expect(tell).toHaveBeenCalledWith('X_REFUS · Message serveur', true); expect(reread).not.toHaveBeenCalled();
  });
});

describe('C12 : résolution du scan avant écriture', () => {
  const box = { id: 'BOX', group: 'KM|R1|SEA',state:'open' };
  const H = { canWrite: true, markets:['KM'], boxes: [{ market: 'KM', id: 'BU', reference: 'BOX', contents: [] }],
    fillable: [{ market: 'KM', allocation_id: 'AL', from_unit_id: 'SRC', quantity: 1 }] };
  const context = () => ({ tell: jest.fn(), $: sel => ({value:sel==='#packFilter'?'KM|R1|SEA':'KQ1_'+'A'.repeat(32)}), box: () => box, activeBox:()=>box,select:jest.fn() });
  async function activate(send,c,reread){G.configure({W,send, reread,hub:()=>H});await G.run('identify-box','',null,c);expect(c.select).toHaveBeenCalledWith(box);send.mockClear();}
  const reply = (status, data) => ({ ok: status < 400, status, json: async () => data });
  test('un seul envoi, y compris pendant le GET de résolution', async () => {
    let release;
    const send = jest.fn().mockResolvedValueOnce(reply(200,{label:{target_type:'COMBOX',physical_unit_id:'BU'}})).mockImplementation((url, opts) => opts.method === 'GET'
      ? new Promise(resolve => { release = () => resolve(reply(200, {label:{target_type:'ARTICLE',allocation_id:'AL'}})); })
      : Promise.resolve(reply(200, {})));
    const c = context(), reread = jest.fn(async () => {}), b = { disabled: false, isConnected: true };
    await activate(send,c,reread);
    const p = G.run('scan-unit','BOX',b,c);
    expect(b.disabled).toBe(true);
    await G.run('scan-unit','BOX',{},c);
    expect(send).toHaveBeenCalledTimes(1);
    release(); await p;
    expect(send.mock.calls.map(([,opts])=>opts.method)).toEqual(['GET','POST']);
    expect(JSON.parse(send.mock.calls[1][1].body).allocation_id).toBe('AL');
    expect(reread).toHaveBeenCalledTimes(1);
    expect(b.disabled).toBe(false);
  });
  test('QR inconnu : aucun POST, aucun rafraîchissement, refus serveur conservé', async () => {
    const send = jest.fn(async()=>reply(404,{code:'HUB_LABEL_NOT_FOUND',error:'QR inconnu'})).mockResolvedValueOnce(reply(200,{label:{target_type:'COMBOX',physical_unit_id:'BU'}}));
    const c=context(), reread=jest.fn(), b={disabled:false,isConnected:true};
    await activate(send,c,reread);
    await G.run('scan-unit','BOX',b,c);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][1].method).toBe('GET');
    expect(reread).not.toHaveBeenCalled();
    expect(c.tell).toHaveBeenCalledWith('HUB_LABEL_NOT_FOUND · QR inconnu',true);
    expect(b.disabled).toBe(false);
  });
});

describe('Activation physique de la KOMBOX',()=>{
  const bx={id:'BOX',group:'KM|R1|SEA',state:'open'};
  const H={canWrite:true,markets:['KM'],boxes:[{market:'KM',id:'BU',reference:'BOX',contents:[]}],fillable:[]};
  const code='KQ1_'+'B'.repeat(32);
  const c=()=>({tell:jest.fn(),select:jest.fn(),box:id=>id==='BOX'?bx:null,activeBox:()=>bx,$:sel=>({value:sel==='#packFilter'?'KM|R1|SEA':code})});
  const response=label=>({ok:true,status:200,json:async()=>({label})});
  test('QR exact sélectionne le poste sans writer, libération invalide la preuve',async()=>{
    const ctx=c(),send=jest.fn(async()=>response({target_type:'COMBOX',physical_unit_id:'BU'})),reread=jest.fn();
    G.configure({W,send,reread,hub:()=>H});
    await G.run('scan-unit','BOX',null,ctx);expect(send).not.toHaveBeenCalled();
    await G.run('identify-box','',null,ctx);expect(send.mock.calls[0][1].method).toBe('GET');expect(ctx.select).toHaveBeenCalledWith(bx);
    await G.run('release-box','BOX',null,ctx);expect(ctx.select).toHaveBeenLastCalledWith({id:null,group:bx.group});
    await G.run('scan-unit','BOX',null,ctx);expect(send).toHaveBeenCalledTimes(1);expect(reread).not.toHaveBeenCalled();
  });
  test('QR article ou unité non disponible : aucune activation',async()=>{
    for(const label of [{target_type:'ARTICLE',allocation_id:'AL'},{target_type:'COMBOX',physical_unit_id:'OTHER'}]){
      const ctx=c(),send=jest.fn(async()=>response(label));
      G.configure({W,send,hub:()=>H});await G.run('identify-box','',null,ctx);
      expect(ctx.select).not.toHaveBeenCalled();expect(send.mock.calls[0][1].method).toBe('GET');
    }
  });
});

test('KOMBOX déjà affectée à un autre relais/rail : ne pas changer de flux automatiquement',async()=>{
  const bx={id:'BOX',group:'KM|R2|AIR',state:'open'};
  const H={canWrite:true,markets:['KM'],boxes:[{market:'KM',id:'BU',reference:'BOX',contents:[{allocation_id:'AL',quantity:1}]}]};
  const ctx={tell:jest.fn(),select:jest.fn(),box:()=>bx,$:sel=>({value:sel==='#packFilter'?'KM|R1|SEA':'KQ1_'+'B'.repeat(32)})};
  const send=jest.fn(async()=>({ok:true,status:200,json:async()=>({label:{target_type:'COMBOX',physical_unit_id:'BU'}})}));
  G.configure({W,send,hub:()=>H});
  await G.run('identify-box','',null,ctx);
  expect(ctx.select).not.toHaveBeenCalled();
  expect(ctx.tell).toHaveBeenCalledWith('KOMBOX hors du flux sélectionné.',true);
});

test('réception qualité : PO exacte, observations structurées, contexte périmé refusé',()=>{
 const H={pos:[{id:'P',reference:'PO-1',market:'KM'}]};
 const payload={reference:'R',physical_confirmed:true,observations:[{product_sku_id:'SKU',received_quantity:1,rejected_quantity:0,quantity_confirmed:true,evidence_code:'QR',evidence_method:'SCAN'}]};
 const receipt={market:'KM',id:'P',payload,current:()=>true};
 expect(G.GESTURES['receive-quality'](W,H,{receipt},'receive-quality','PO-1')).toEqual([W.receiptCheck('KM',{...payload,purchase_order_id:'P'})]);
 expect(()=>G.GESTURES['receive-quality'](W,H,{receipt:{...receipt,current:()=>false}},'receive-quality','PO-1')).toThrow(/Contexte/);
 expect(()=>G.GESTURES['receive-quality'](W,H,{receipt:{...receipt,market:'CM'}},'receive-quality','PO-1')).toThrow(/Contexte/);
});

describe('C14 constitution du départ : ouverture sans garde attestée, scan réel et dossier exact',()=>{
 const H={markets:['KM'],canWrite:true,shipments:[{market:'KM',reference:'EXP-1'}],boxes:[{market:'KM',id:'BOX',state:'PACKED',shipment:null,shipmentStage:null}]};
 const ctx=(reference='EXP-1',current=()=>true)=>({departure:{market:'KM',reference,code:'QR',current}});
 const call=(a,h,c,send)=>G.GESTURES[a](W,h,c,a,'',null,send);
 const resolve=()=>jest.fn(async()=>({ok:true,status:200,json:async()=>({label:{target_type:'COMBOX',physical_unit_id:'BOX'}})}));
 test('ouvrir vide, ni transitaire, ni mode, ni attestation',()=>{
  // La référence est générée par le serveur : aucune référence n'est envoyée à l'ouverture.
  expect(call('shipment-open',H,ctx(''))).toEqual([W.shipmentOpen('KM',{hub_unit_ids:[]})]);
  expect(call('shipment-open',H,ctx('EXP-2'))[0].body).toEqual({hub_unit_ids:[]});
 });
 test('rattacher et retirer seulement le carton résolu du bon dossier',async()=>{
  const send=resolve();
  expect(await call('shipment-attach',H,ctx(),send)).toEqual([W.boxAttach('KM','BOX',{shipment_reference:'EXP-1'})]);
  expect(send.mock.calls[0][1].method).toBe('GET');
  const attached={...H,boxes:[{...H.boxes[0],shipment:'EXP-1',shipmentStage:'hub_ready'}]};
  expect(await call('shipment-detach',attached,ctx(),resolve())).toEqual([W.boxDetach('KM','BOX')]);
  await expect(call('shipment-attach',attached,ctx(),resolve())).rejects.toThrow(/déjà rattachée/);
  await expect(call('shipment-detach',H,ctx(),resolve())).rejects.toThrow(/non rattachée/);
  await expect(call('shipment-attach',H,ctx('EXP-1',()=>false),resolve())).rejects.toThrow(/Contexte/);
 });
 test('article ou QR inconnu et changement de contexte pendant la résolution : refus',async()=>{
  const reply=jest.fn(async()=>({ok:true,status:200,json:async()=>({label:{target_type:'ARTICLE',allocation_id:'AL'}})}));
  await expect(call('shipment-attach',H,ctx(),reply)).rejects.toThrow(/KOMBOX/);
  const c=ctx();const send=jest.fn(async()=>{c.departure.current=()=>false;return {ok:true,status:200,json:async()=>({label:{target_type:'COMBOX',physical_unit_id:'BOX'}})};});
  await expect(call('shipment-attach',H,c,send)).rejects.toThrow(/Contexte/);
 });
});

test('C14 : 2xx sans relecture concordante ne constitue pas un succès de geste',async()=>{
 const H={markets:['KM'],canWrite:true,shipments:[],boxes:[]};
 const send=jest.fn(async()=>({ok:true,status:201,json:async()=>({ok:true})})),tell=jest.fn();
 G.configure({W,send,hub:()=>H,reread:async()=>{}});
 await G.run('shipment-open','EXP-1',null,{departure:{market:'KM',reference:'EXP-1',current:()=>true},tell});
 expect(send).toHaveBeenCalledTimes(1);expect(tell).toHaveBeenCalledWith(expect.stringMatching(/non confirmé par la relecture/),true);
});

describe('C10 : émission réelle et contrôle d’identité sans écriture',()=>{
 const H={markets:['KM'],canWrite:true,pos:[{market:'KM',id:'P',reference:'PO-1'}],fillable:[{market:'KM',purchase_order_id:'P',allocation_id:'AL',product_sku_id:'SKU',quantity:1,issuedLabelCount:1}]};
 const ctx=()=>({labelWork:{market:'KM',poId:'P',poRef:'PO-1',code:'ABCDEFGH',current:()=>true},tell:jest.fn()});
 const label={target_type:'ARTICLE',label_id:'L',allocation_id:'AL',purchase_order_id:'P',product_sku_id:'SKU'};
 test('scan : GET seul, refus autre PO, autre SKU, COMBOX et contexte changé',async()=>{
  for(const [data,ok] of [[label,true],[{...label,purchase_order_id:'OTHER'},false],[{...label,product_sku_id:'OTHER'},false],[{...label,target_type:'COMBOX'},false]]){
   const c=ctx(),send=jest.fn(async()=>({ok:true,status:200,json:async()=>({label:data})})),reread=jest.fn();
   G.configure({W,send,hub:()=>H,reread});await G.run('article-check','',null,c);
   expect(send).toHaveBeenCalledTimes(1);expect(send.mock.calls[0][1].method).toBe('GET');expect(reread).not.toHaveBeenCalled();
   if(ok)expect(c.tell).toHaveBeenCalledWith(expect.stringMatching(/Preuve de collage non enregistrée/));
   else expect(c.tell).toHaveBeenCalledWith(expect.stringMatching(/hors du dossier/),true);
  }
  const c=ctx(),send=jest.fn(async()=>{c.labelWork.current=()=>false;return {ok:true,status:200,json:async()=>({label})};});
  G.configure({W,send,hub:()=>H});await G.run('article-check','',null,c);expect(c.tell).toHaveBeenCalledWith(expect.stringMatching(/Contexte/),true);
 });
 test('émission seulement pour allocation de la PO',()=>{
  expect(G.GESTURES['article-issue'](W,H,ctx(),'article-issue','AL')).toEqual([W.issueArticleLabels('KM','AL')]);
  expect(()=>G.GESTURES['article-issue'](W,H,ctx(),'article-issue','OTHER')).toThrow(/Allocation/);
 });
});

test('une écriture confirmée dont la relecture échoue bloque les gestes suivants', async () => {
  const H = { rights:{po:true}, pos:[{id:'P1',reference:'PO-1'}] };
  const ctx = { tell:jest.fn(), $:()=>null };
  const send = jest.fn(async () => ({ok:true,status:200,json:async()=>({})}));
  const reread = jest.fn(async()=>{throw Error('GET indisponible');});
  let blocked = false;
  const invalidate = jest.fn(()=>{blocked=true;});
  G.configure({ W, send, reread, hub:()=>H, invalidate, otherBusy:()=>blocked });
  await G.run('v4-launch','PO-1',null,ctx);
  await G.run('v4-launch','PO-1',null,ctx);
  expect(invalidate).toHaveBeenCalledWith('Enregistré par le serveur ; relecture impossible.');
  expect(send).toHaveBeenCalledTimes(1);
});


test.each(['manual','whatsapp'])('confirmation %s : preuve et vendeur requis sans ressaisie des quantités', mode=>{
  const H={pos:[{id:'P1',reference:'PO-1',mode}]};
  const fields={};
  const c={$:selector=>({value:fields[selector]})};
  const confirm=()=>G.GESTURES['v11-confirm'](W,H,c,'v11-confirm','PO-1')[0];
  expect(confirm).toThrow(/justificatif/);
  fields['#v11BuyProof']='PIÈCE-1';
  expect(confirm).toThrow(/vendeur réel/);
  fields['#v11Seller']='Vendeur constaté';
  expect(confirm().body).toEqual({purchase_proof_ref:'PIÈCE-1',seller_label:'Vendeur constaté'});
});

test('réception historique : transmet la ligne exacte, bloque un contexte périmé', () => {
  const H = { pos: [{ id: 'P', reference: 'PO-1', market: 'KM' }] };
  const payload = { reference: 'REC-1', contents: [{ purchase_order_id: 'P', product_sku_id: 'SKU', quantity: 1, evidence_code: 'QR' }] };
  const receipt = { market: 'KM', id: 'P', current: () => true, payload };
  expect(G.GESTURES['receive-legacy'](W, H, { receipt }, 'receive-legacy', 'PO-1'))
    .toEqual([W.receivePackage(payload)]);
  expect(() => G.GESTURES['receive-legacy'](W, H, { receipt: { ...receipt, id: 'OTHER' } }, 'receive-legacy', 'PO-1'))
    .toThrow(/Contexte/);
});

test('budget indicatif manuel: saisie requise, aucun prix fournisseur inventé, dossier tarifé inchangé',()=>{
 const p={id:'P1',reference:'PO-1',market:'KM',mode:'manual',amount:null,currency:null};
 const fields={'#proof':'BUDGET-1','#commitmentAmount':'30','#commitmentCurrency':'eur'};
 const ctx={$:sel=>fields[sel]===undefined?null:{value:fields[sel]}};
 const run=po=>G.GESTURES.engage(W,{pos:[po]},ctx,'engage','PO-1');
 expect(run(p)[0].body).toEqual({proof_ref:'BUDGET-1',amount:30,currency:'EUR'});
 expect(run({...p,amount:12,currency:'USD'})[0].body).toEqual({proof_ref:'BUDGET-1',amount:12,currency:'USD'});
 fields['#commitmentAmount']='0';expect(()=>run(p)).toThrow('budget indicatif');
 fields['#commitmentAmount']='30';fields['#commitmentCurrency']='XX';expect(()=>run(p)).toThrow('budget indicatif');
});
