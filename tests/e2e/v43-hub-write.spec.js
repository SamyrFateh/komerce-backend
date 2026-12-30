/**
 * @e2e v43-hub-write.spec.js
 * @feature dashboard
 * @brief Hub V43, lot C groupe 2 : gestes d'écriture par V43HubWriter sur l'API simulée : requête exacte (route, corps), garde et refus du serveur affichés tels quels, saisie conservée,
 * anti double-clic, relecture après 2xx (aucune mise à jour locale), impression = GET, consultation sans geste, gestes fermés listés.
 */
'use strict';
const { test, expect } = require('@playwright/test');
const { openMaquette, extractSeed } = require('./pixel-v43/maquette-hub');
const { mountHub } = require('./pixel-v43/app-hub');

test.use({ viewport: { width: 1440, height: 900 } });
test.setTimeout(90000);
let seed;
test.beforeAll(async ({ browser }) => {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await openMaquette(p, { actor: 'direction', market: 'ALL', consultation: true });
  seed = await extractSeed(p); await p.close();
});
const patch = api => { for (const d of Object.values(api.dossiers)) { (d.boxes || []).forEach((b, i) => { b.unit_id = 'box-' + b.reference; }); (d.fillable || []).forEach(f => { f.from_unit_id = f.from_unit_id || 'src-' + f.allocation_id; f.product_sku_id = 'sku-1'; }); } };
const OPS = '/api/admin/workspaces/operations/market/';

const pack = async page => { await page.locator('[data-do=hub-review-tab][data-id=operations]').click(); await page.locator('[data-do=open][data-id="pack:KM|AJ01|SEA"]').click(); };
test('agent Hub : bouton « Créer une KOMBOX » de la maquette -> requête exacte, refus tel quel, un envoi à la fois, relecture', async ({ page }) => {
  const writes = [], reads = []; let refuse = true;
  await mountHub(page, { role: 'agent_hub', seed, writes, reads, patch, onWrite: async (_path, body, api) => {
    if (refuse) return { status: 409, json: { code: 'BOX_REFUSED', error: 'Refus serveur' } };
    const physicalUnit = { id: 'empty-box', reference: 'BOX-NEW' };
    api.dossiers.KM.boxes.unshift({ unit_id: physicalUnit.id, reference: physicalUnit.reference,
      contents: [], state: 'RECEIVED', workshop: body.workshop });
    return { status: 201, json: { physical_unit: physicalUnit, qr_alias: 'ABCD2345' } };
  } });
  await expect(page.locator('#app .lane').first()).toBeVisible();
  await pack(page);
  const btn = page.locator('[data-do=new-box]');
  await btn.click();
  await expect(page.locator('#toast')).toHaveText('BOX_REFUSED · Refus serveur');
  expect(writes).toEqual([{ method: 'POST', path: OPS + 'KM/boxes', body: { workshop: { relay: 'AJ01', rail: 'SEA_STANDARD' } } }]);
  expect(reads.filter(u => u === '/api/hub/board').length).toBe(1); // refus : aucune relecture, rien de simulé
  const count = page.locator('.pack-counts span').filter({ hasText: 'ouvertes' });
  const opened = Number.parseInt(await count.innerText(), 10);
  refuse = false;
  await btn.dblclick();
  await expect(page.locator('#toast')).toHaveText('Enregistré par le serveur ; lecture rafraîchie.');
  await expect(page.locator('.boxlist')).toContainText('BOX-NEW');
  await expect(count).toContainText(String(opened + 1) + ' ouvertes');
  expect(writes.length).toBe(2);
  expect(reads.filter(u => u === '/api/hub/board').length).toBe(2);
});
test('agent Hub : boutons de la maquette, remplir (scan saisi) et impression GET du panneau « Autres actions »', async ({ page }) => {
  const writes = [], reads = []; let allocation;
  await mountHub(page, { role: 'agent_hub', seed, writes, reads, patch,
    onLabel: (u, api) => {
      if(u.searchParams.get('code')==='KQ1_'+'B'.repeat(32))return {status:200,json:{label:{target_type:'COMBOX',physical_unit_id:'box-KM-AJ01-M-001'}}};
      if (u.searchParams.get('code') !== 'KQ1_' + 'A'.repeat(32)) return { status: 404, json: { code: 'HUB_LABEL_NOT_FOUND' } };
      allocation = api.dossiers.KM.fillable.find(f => f.from_unit_id && Number(f.quantity) > 0);
      if (!allocation) throw Error('fixture sans allocation');
      return { status: 200, json: { ok: true, label: { target_type: 'ARTICLE', allocation_id: allocation.allocation_id } } };
    },
    onWrite: async () => ({ status: 200, json: { ok: true } }) });
  await pack(page);
  await page.evaluate(() => document.querySelectorAll('details.manual-scan').forEach(d => { d.open = true; }));
  await page.locator('#boxScan').fill('QR-INCONNU'); await page.locator('[data-do=identify-box]').click();
  await expect(page.locator('#toast')).toContainText('HUB_LABEL_NOT_FOUND');
  await expect(page.locator('#unitScan')).toHaveCount(0);
  await page.locator('#boxScan').fill('KQ1_'+'B'.repeat(32)); await page.locator('[data-do=identify-box]').click();
  await expect(page.locator('#toast')).toContainText('KOMBOX reconnue');
  await page.evaluate(() => document.querySelectorAll('details.manual-scan').forEach(d => { d.open = true; }));
  await page.locator('#unitScan').fill('QR-INCONNU');
  await page.locator('[data-do=scan-unit]').first().click();
  await expect(page.locator('#toast')).toContainText('HUB_LABEL_NOT_FOUND');
  expect(writes).toEqual([]);
  await expect(page.locator('#unitScan')).toHaveValue('QR-INCONNU');
  await page.locator('#unitScan').fill('KQ1_' + 'A'.repeat(32));
  await page.locator('[data-do=scan-unit]').first().click();
  await expect(page.locator('#toast')).toHaveText('Enregistré par le serveur ; lecture rafraîchie.');
  expect(writes.length).toBe(1);
  expect(writes[0].method).toBe('POST'); expect(writes[0].path).toMatch(new RegExp('^' + OPS + 'KM/boxes/box-KM-AJ01-M-001/fill$'));
  expect(writes[0].body).toMatchObject({ box_reference_scan: 'KQ1_'+'B'.repeat(32), evidence_method: 'SCAN', evidence_code: 'KQ1_' + 'A'.repeat(32), quantity: 1 });
  expect(writes[0].body.allocation_id).toBe(allocation.allocation_id); expect(writes[0].body.from_unit_id).toBe(allocation.from_unit_id);
  expect(reads.filter(x => x === OPS + 'KM/labels/resolve')).toHaveLength(4);
  const unit = await page.locator('[data-wform="issueBoxLabel"] [name=target] option').first().getAttribute('value'), [m, id] = unit.split('|');
  await page.evaluate(() => { window.__opened = []; window.open = u => { window.__opened.push(u); return null; }; });
  await page.locator('[data-wform="issueBoxLabel"] [data-print=boxes]').click();
  expect(await page.evaluate(() => window.__opened)).toEqual([OPS + m + '/labels/boxes/' + id + '/print']);
  expect(writes.length).toBe(1);
});
test('agent Hub : « Vérifier QR » (KOMBOX fermée) -> advance DISPATCHED avec le scan du champ de la maquette, refus tel quel, relecture', async ({ page }) => {
  const writes = [], reads = []; let refuse = true;
  const closed = api => { patch(api); const d = Object.values(api.dossiers).find(x => (x.boxes || []).some(b => b.reference === 'KM-AJ01-M-001')); d.boxes.find(b => b.reference === 'KM-AJ01-M-001').state = 'PACKED'; };
  await mountHub(page, { role: 'agent_hub', seed, writes, reads, patch: closed, onWrite: async () => (refuse ? { status: 409, json: { code: 'HUB_BOX_FINAL_QR_MISMATCH', error: 'QR COMBOX absent ou non associé au carton' } } : { status: 200, json: { ok: true } }) });
  await expect(page.locator('#app .lane').first()).toBeVisible();
  await pack(page);
  const btn = page.locator('[data-do=verify-box][data-id="KM-AJ01-M-001"]');
  await expect(btn).toBeVisible();
  await page.evaluate(() => document.querySelectorAll('details.manual-scan').forEach(d => { d.open = true; }));
  await btn.click();
  await expect(page.locator('#toast')).toHaveText('Scanner l’étiquette définitive de la KOMBOX dans le champ de scan.');
  expect(writes).toEqual([]);
  await page.locator('#boxScan').fill('KQ1_' + 'B'.repeat(32));
  await btn.click();
  await expect(page.locator('#toast')).toHaveText('HUB_BOX_FINAL_QR_MISMATCH · QR COMBOX absent ou non associé au carton');
  expect(writes).toEqual([{ method: 'POST', path: OPS + 'KM/boxes/box-KM-AJ01-M-001/advance', body: { box_qr_scan: 'KQ1_' + 'B'.repeat(32), label_applied_confirmed: true, to_state: 'DISPATCHED' } }]);
  expect(reads.filter(u => u === '/api/hub/board').length).toBe(1);
  await expect(page.locator('#boxScan')).toHaveValue('KQ1_' + 'B'.repeat(32)); // saisie conservée au refus
  refuse = false;
  await btn.click();
  await expect(page.locator('#toast')).toHaveText('Enregistré par le serveur ; lecture rafraîchie.');
  expect(writes.length).toBe(2); expect(reads.filter(u => u === '/api/hub/board').length).toBe(2);
});
test('aucun formulaire manuel pour les gestes portés par la maquette', async ({ page }) => {
  await mountHub(page, { role: 'agent_hub', seed, writes: [], patch, onWrite: async () => ({ status: 200, json: {} }) });
  await expect(page.locator('#app .lane').first()).toBeVisible();
  for (const k of ['authorize', 'confirmPo', 'createBox', 'boxMove', 'boxClose', 'issueArticleLabels', 'submitPo', 'boxAdvance']) await expect(page.locator('[data-wform="' + k + '"]')).toHaveCount(0);
});
test('admin (consultation) : aucun geste d\'écriture, gestes fermés listés', async ({ page }) => {
  const writes = [];
  await mountHub(page, { role: 'admin', seed, writes });
  await expect(page.locator('#app .lane').first()).toBeVisible();
  await expect(page.locator('[data-v43-gestures]')).toHaveCount(0);
  await expect(page.locator('[data-v43-closed]')).toContainText('DECLARATIVE_RECEIVE_CLOSED');
  expect(writes).toEqual([]);
});

test('fermeture KOMBOX : contrôle et poids obligatoires, refus sans perte des champs, état fermé relu',async({page})=>{
  const writes=[],reads=[];let refuse=true;
  const code='KQ1_'+'B'.repeat(32);
  await mountHub(page,{role:'agent_hub',seed,writes,reads,
    patch:api=>{
      patch(api);const d=api.dossiers.KM,b=d.boxes.find(x=>x.reference==='KM-AJ01-M-001');
      if(!b.contents.length){const f=d.fillable.find(x=>x.relais_code==='AJ01'&&x.requested_transport_rail==='SEA')||d.fillable[0];b.contents=[{...f,qty:1,relais_code:'AJ01',requested_transport_rail:'SEA'}];}
      b.state='PICKED';
    },
    onLabel:()=>({status:200,json:{label:{target_type:'COMBOX',physical_unit_id:'box-KM-AJ01-M-001'}}}),
    onWrite:async(path,body,api)=>{
      if(refuse)return {status:409,json:{code:'HUB_BOX_SCAN_MISMATCH',error:'Scan refusé'}};
      const b=api.dossiers.KM.boxes.find(x=>x.reference==='KM-AJ01-M-001');b.state='PACKED';b.gross_weight_kg=body.weight_kg;
      return {status:200,json:{id:b.unit_id,state:'PACKED',already_closed:false}};
    }
  });
  await pack(page);
  await page.evaluate(()=>document.querySelectorAll('details.manual-scan').forEach(d=>d.open=true));
  await page.locator('#boxScan').fill(code);await page.locator('[data-do=identify-box]').click();
  await expect(page.locator('#toast')).toContainText('KOMBOX reconnue');
  const btn=page.locator('[data-do=seal]'),check=page.locator('#sealChecked'),weight=page.locator('#weight');
  await expect(btn).toBeDisabled();await check.check();await expect(btn).toBeDisabled();
  await weight.fill('0');await expect(btn).toBeDisabled();
  await weight.fill('4.5');await expect(btn).toBeEnabled();await btn.click();
  await expect(page.locator('#toast')).toHaveText('HUB_BOX_SCAN_MISMATCH · Scan refusé');
  await expect(check).toBeChecked();await expect(weight).toHaveValue('4.5');await expect(btn).toBeEnabled();
  expect(writes).toEqual([{method:'POST',path:OPS+'KM/boxes/box-KM-AJ01-M-001/close',body:{box_reference_scan:code,weight_kg:4.5}}]);
  await expect(page.locator('[data-kombox-manifest]')).toHaveCount(0);
  refuse=false;await btn.click();await expect(page.locator('#toast')).toHaveText('KOMBOX fermée ; manifeste disponible.');
  const doc=page.getByRole('dialog',{name:'Manifeste · KM-AJ01-M-001'});
  await expect(doc).toBeVisible();await expect(doc).toContainText('4.5 kg');await expect(doc.locator('tbody tr').first()).toBeVisible();
  await page.evaluate(()=>{window.open=()=>{const doc=document.implementation.createHTMLDocument();return {document:doc,opener:window,focus(){},print(){window.__manifestPrinted=doc.body.textContent;}};};});
  await doc.getByRole('button',{name:'Imprimer le manifeste'}).click();
  expect(await page.evaluate(()=>window.__manifestPrinted)).toContain('Manifeste · KM-AJ01-M-001');
  await doc.getByRole('button',{name:'Fermer',exact:true}).click();
  await expect(doc).toHaveCount(0);
  await expect(page.locator('[data-do=seal]')).toHaveCount(0);expect(writes).toHaveLength(2);
  expect(reads.filter(x=>x==='/api/hub/board')).toHaveLength(2);
});

test('réception V3 sur le dossier PO : variantes exactes, quantités et preuve, refus puis relecture',async({page})=>{
  const writes=[],reads=[];let refuse=true,poRef,poId;
  const sku='11111111-1111-4111-8111-111111111111';
  await mountHub(page,{role:'agent_hub',seed,writes,reads,
    patch:api=>{
      patch(api);
      const p=api.board.purchase_orders.find(p=>p.market==='KM'&&p.purchase_step!=='draft'&&p.purchase_step!=='engaged'&&p.confirmed_at&&p.order_lines.some(l=>l.expected>l.received));
      if(!p)throw Error('fixture PO en réception absente');
      poId=p.id;poRef=p.reference;
    },
    onSupply:async(u,api)=>u.pathname.endsWith('/receipt-checks')?
      {status:200,json:{eligible:u.searchParams.get('purchase_order_id')===poId,checks:[]}}:
      {status:200,json:{market:{code:'KM'},supplier_quality_v3_enabled:true,purchase_orders:[{id:poId,lines:[{product_sku_id:sku,product:'Lampe',missing:3}]}]}},
    onWrite:async(path,body)=>refuse?{status:409,json:{code:'HUB_QUALITY_CONFLICT',error:'Contrôle refusé'}}:{status:201,json:{ok:true}}
  });
  await expect(page.locator('#app .lane').first()).toBeVisible();
  await page.evaluate(id=>{const b=document.createElement('button');b.dataset.do='open';b.dataset.id=id;document.querySelector('#app').appendChild(b);b.click();b.remove();},poRef);
  const panel=page.locator('.receipt-work'),submit=panel.locator('[data-quality-submit]');
  await expect(submit).toBeVisible();await expect(submit).toBeDisabled();
  await panel.locator('[data-quality-reference]').fill('SCAN-COLIS-001');
  await panel.locator('[data-quality-good]').fill('4');await panel.locator('[data-quality-bad]').fill('1');
  await expect(panel.locator('[data-quality-totals]')).toHaveText('Quantités à vérifier');
  await expect(submit).toBeDisabled();
  await panel.locator('[data-quality-good]').fill('1');
  await expect(panel.locator('[data-quality-totals]')).toHaveText('1 conformes · 1 en défaut · 1 non reçus');
  await panel.locator('[data-quality-confirmed]').check();
  await panel.locator('[data-quality-physical]').check();
  await expect(submit).toBeDisabled();
  await panel.locator('[data-quality-code]').fill('CODE-PHYSIQUE');
  await expect(submit).toBeEnabled();await submit.click();
  await expect(panel.locator('[data-quality-status]')).toHaveText('HUB_QUALITY_CONFLICT · Contrôle refusé');
  await expect(panel.locator('[data-quality-good]')).toHaveValue('1');
  await expect(panel.locator('[data-quality-code]')).toHaveValue('CODE-PHYSIQUE');
  expect(writes).toEqual([{method:'POST',path:OPS+'KM/supply/receipt-checks',body:{purchase_order_id:poId,reference:'SCAN-COLIS-001',physical_confirmed:true,observations:[{product_sku_id:sku,received_quantity:2,rejected_quantity:1,quantity_confirmed:true,evidence_method:'SCAN',evidence_code:'CODE-PHYSIQUE'}]}}]);
  refuse=false;await submit.click();await expect(page.locator('#toast')).toContainText('Enregistré par le serveur');
  expect(writes).toHaveLength(2);expect(reads.filter(x=>x==='/api/hub/board')).toHaveLength(2);
});

test('C14 : création du dossier vide depuis le poste de constitution, référence générée par le serveur et affichée',async({page})=>{
 const writes=[];let refuse=true;
 await mountHub(page,{role:'agent_hub',seed,writes,onLabel:u=>u.searchParams.get('code')==='QR-C14'?{status:200,json:{label:{target_type:'COMBOX',physical_unit_id:'box-KM-AJ01-M-001'}}}:{status:404,json:{code:'HUB_LABEL_NOT_FOUND'}},patch:api=>{patch(api);const d=api.dossiers.KM;d.open_shipments=[];const b=d.boxes.find(x=>x.reference==='KM-AJ01-M-001');b.state='PACKED';b.shipment_ref=null;b.shipment_stage=null;},onWrite:async(path,body,api)=>{
  if(refuse)return {status:409,json:{code:'SHIPMENT_CONFLICT',error:'Dossier refusé'}};
  const d=api.dossiers.KM,b=d.boxes.find(x=>x.reference==='KM-AJ01-M-001');
  if(path.endsWith('/boxes/shipment'))d.open_shipments=[{reference:body.reference||'EXP-2026-0042',forwarder_name:null,transport_mode:null,box_count:0}];
  else if(path.endsWith('/detach')){b.shipment_ref=null;b.shipment_stage=null;d.open_shipments[0].box_count=0;}
  else if(path.endsWith('/shipment')){b.shipment_ref=body.shipment_reference;b.shipment_stage='hub_ready';d.open_shipments[0].box_count=1;}
  return {status:201,json:{ok:true,result:{reference:body.reference||'EXP-2026-0042',stage:'hub_ready'}}};
 }});
 const ship=page.locator('[data-do=open][data-id="ship:KM|AJ01|SEA"]');
 // Depuis le Kanban opérations, le flux correspondant à la KOMBOX fermée.
 await page.locator('[data-do=hub-review-tab][data-id=operations]').click();
 await ship.first().click();
 await expect(page.locator('.v41-head .title')).toHaveText('Constitution du départ');
 await expect(page.locator('[data-c14="shipment-open"]')).toBeVisible({timeout:5000});
 await expect(page.locator('[data-c14-reference]')).toHaveCount(0);
 await page.locator('[data-c14="shipment-open"]').click();
 await expect(page.locator('[data-c14-status]')).toContainText('SHIPMENT_CONFLICT');
 refuse=false;await page.locator('[data-c14="shipment-open"]').click();
 await expect(page.locator('[data-c14-select] option[value="EXP-2026-0042"]')).toHaveCount(1);
 expect(writes).toEqual([1,2].map(()=>({method:'POST',path:OPS+'KM/boxes/shipment',body:{hub_unit_ids:[]}})));
 await expect(page.locator('[data-c14-select]')).toHaveValue('EXP-2026-0042');
 await expect(page.locator('#toast, [data-c14-status]').filter({hasText:'EXP-2026-0042'}).first()).toContainText('référence générée');
 await page.locator('[data-c14-scan]').fill('INCONNU');await page.locator('[data-c14="shipment-attach"]').click();
 await expect(page.locator('[data-c14-status]')).toContainText('HUB_LABEL_NOT_FOUND');expect(writes).toHaveLength(2);
 await page.locator('[data-c14-scan]').fill('QR-C14');await page.locator('[data-c14="shipment-attach"]').click();
 await expect(page.locator('.dispatch-panel').first()).toContainText('KM-AJ01-M-001');
 expect(writes[2]).toEqual({method:'POST',path:OPS+'KM/boxes/box-KM-AJ01-M-001/shipment',body:{shipment_reference:'EXP-2026-0042'}});
 await expect(page.locator('[data-do=handover]')).toHaveAttribute('href','/dashboards/v43/shipping/index.html?from=hub&market=KM&reference=EXP-2026-0042');
 expect(writes).toHaveLength(3);
 await page.locator('[data-c14-scan]').fill('QR-C14');await page.locator('[data-c14="shipment-detach"]').click();
 await expect(page.locator('.dispatch-panel').first()).not.toContainText('KM-AJ01-M-001');
 expect(writes[3]).toEqual({method:'POST',path:OPS+'KM/boxes/box-KM-AJ01-M-001/detach',body:{}});
});

test('C10 : dossier PO, émission réelle puis contrôle d’identité GET sans attestation fictive',async({page})=>{
 const writes=[],reads=[];let poRef,poId,allocation;
 await mountHub(page,{role:'agent_hub',seed,writes,reads,patch:api=>{
  patch(api);
  const d=api.dossiers.KM, x=d.fillable.find(f=>api.board.purchase_orders.some(p=>p.id===f.purchase_order_id&&p.confirmed_at));
  if(!x)throw Error('fixture sans allocation reçue');
  poId=x.purchase_order_id;allocation=x.allocation_id;poRef=api.board.purchase_orders.find(p=>p.id===poId).reference;
  x.issued_label_count=0;
 },onPrint:()=>({status:200,body:'<section class="ticket"><div class="alias">ABCDEFGH</div><div class="destination">KM · AJ01</div><img class="qr" src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL5sAAAAASUVORK5CYII="></section>'}),onLabel:u=>({status:200,json:{label:{target_type:'ARTICLE',label_id:'LABEL',allocation_id:allocation,purchase_order_id:u.searchParams.get('code')==='ABCDEFGH'?poId:'OTHER',product_sku_id:'sku-1'}}}),
 onWrite:async(path,body,api)=>{for(const f of api.dossiers.KM.fillable)if(f.allocation_id===allocation)f.issued_label_count=1;return {status:201,json:{ok:true,count:1}};}});
 await expect(page.locator('#app .lane').first()).toBeVisible();
 await page.evaluate(id=>{const b=document.createElement('button');b.dataset.do='open';b.dataset.id=id;document.querySelector('#app').appendChild(b);b.click();b.remove();},poRef);
 const panel=page.locator('[data-c10-mounted]');
 const issue=panel.locator('[data-c10="article-issue"][data-allocation="'+allocation+'"]');
 await expect(issue).toBeVisible({timeout:5000});await issue.click();
 await expect(panel.locator('[data-c10="article-print"][data-allocation="'+allocation+'"]')).toBeVisible();
 expect(writes).toEqual([{method:'POST',path:OPS+'KM/labels/articles/'+allocation+'/issue',body:{}}]);
 await panel.locator('[data-c10="article-preview"][data-allocation="'+allocation+'"]').click();
 await expect(panel.locator('[data-c10-preview] img:not(.km-flag)')).toHaveAttribute('alt','QR article ABCDEFGH');
 await page.evaluate(()=>{window.__labelPrint=[];window.open=u=>{window.__labelPrint.push(u);return null;};});
 await panel.locator('[data-c10="article-print"][data-allocation="'+allocation+'"]').click();
 expect(await page.evaluate(()=>window.__labelPrint)).toEqual([OPS+'KM/labels/articles/'+allocation+'/print?format=thermal']);
 expect(writes).toHaveLength(1);
 await panel.locator('#c10LabelScan').fill('BCDEFGHJ');await panel.locator('[data-c10="article-check"]').click();
 await expect(panel.locator('[data-c10-status]')).toContainText('hors du dossier');
 await expect(panel.locator('#c10LabelScan')).toHaveValue('BCDEFGHJ');
 await panel.locator('#c10LabelScan').fill('ABCDEFGH');await panel.locator('[data-c10="article-check"]').click();
 await expect(panel.locator('[data-c10-status]')).toContainText('Preuve de collage non enregistrée');
 expect(writes).toHaveLength(1);expect(reads.filter(x=>x===OPS+'KM/labels/resolve')).toHaveLength(2);
});

test('Retour V3 : remise physique distincte, refus puis lecture de quantité attestée',async({page})=>{
 const writes=[];let poRef,poId,returned=0,refuse=true;
 await mountHub(page,{role:'agent_hub',seed,writes,patch:api=>{
  patch(api);const d=api.dossiers.KM,x=d.fillable.find(f=>api.board.purchase_orders.some(p=>p.id===f.purchase_order_id&&p.confirmed_at));
  if(!x)throw Error('fixture sans allocation reçue');
  poId=x.purchase_order_id;poRef=api.board.purchase_orders.find(p=>p.id===poId).reference;
 },onSupply:u=>u.pathname.endsWith('/receipt-checks')?{status:200,json:{eligible:true,checks:[{line_id:'LINE-RETURN',reference:'REC-1',product_sku_id:'sku-1',rejected_quantity:2,returned_quantity:returned,to_return_quantity:2-returned}]}}:{status:200,json:{purchase_orders:[{id:poId,lines:[]}]}},
 onWrite:async(path,body)=>{if(refuse)return {status:409,json:{code:'HUB_SUPPLIER_RETURN_REFERENCE_CONFLICT',error:'Référence déjà utilisée'}};returned+=body.quantity;return {status:201,json:{ok:true}};}});
 await expect(page.locator('#app .lane').first()).toBeVisible();
 await page.evaluate(id=>{const b=document.createElement('button');b.dataset.do='open';b.dataset.id=id;document.querySelector('#app').appendChild(b);b.click();b.remove();},poRef);
 const panel=page.locator('[data-supplier-returns]'),b=panel.locator('[data-return-submit]');
 await expect(b).toBeVisible({timeout:5000});await expect(b).toBeDisabled();
 await panel.locator('[data-return-ref]').fill('RET-1');await panel.locator('[data-return-qty]').fill('1');await expect(b).toBeDisabled();
 await panel.locator('[data-return-confirm]').check();await expect(b).toBeEnabled();await b.click();
 await expect(panel.locator('[data-return-status]')).toContainText('HUB_SUPPLIER_RETURN_REFERENCE_CONFLICT');
 await expect(panel.locator('[data-return-ref]')).toHaveValue('RET-1');
 refuse=false;await b.click();await expect(page.locator('#toast')).toContainText('Retour physique attesté et relu.');await expect(panel.locator('[data-return-qty]')).toHaveValue('1');
 expect(writes).toEqual([1,2].map(()=>({method:'POST',path:OPS+'KM/supply/receipt-check-lines/LINE-RETURN/returns',body:{reference:'RET-1',quantity:1,physical_confirmed:true}})));
 await expect(panel.locator('[data-return-confirm]')).not.toBeChecked();
});

test('Retour V3 : POST accepté, panne de relecture, récupération GET seul',async({page})=>{
 const writes=[];let poRef,poId,returned=0,readFail=false;
 await mountHub(page,{role:'agent_hub',seed,writes,patch:api=>{
  patch(api);const d=api.dossiers.KM,x=d.fillable.find(f=>api.board.purchase_orders.some(p=>p.id===f.purchase_order_id&&p.confirmed_at));
  if(!x)throw Error('fixture sans allocation reçue');
  poId=x.purchase_order_id;poRef=api.board.purchase_orders.find(p=>p.id===poId).reference;
 },onSupply:u=>u.pathname.endsWith('/receipt-checks')?(readFail?{status:503,json:{code:'READ_UNAVAILABLE',error:'Lecture indisponible'}}:{status:200,json:{eligible:true,checks:[{line_id:'LINE-RETURN',reference:'REC-1',product_sku_id:'sku-1',rejected_quantity:2,returned_quantity:returned,to_return_quantity:2-returned}]}}):{status:200,json:{purchase_orders:[{id:poId,lines:[]}]}},
 onWrite:async(path,body)=>{returned+=body.quantity;readFail=true;return {status:201,json:{ok:true}};}});
 await expect(page.locator('#app .lane').first()).toBeVisible();
 await page.evaluate(id=>{const b=document.createElement('button');b.dataset.do='open';b.dataset.id=id;document.querySelector('#app').appendChild(b);b.click();b.remove();},poRef);
 const panel=page.locator('[data-supplier-returns]');
 await panel.locator('[data-return-ref]').fill('RET-2');await panel.locator('[data-return-qty]').fill('1');await panel.locator('[data-return-confirm]').check();
 await panel.locator('[data-return-submit]').click();
 await expect(panel.locator('[data-return-status]')).toContainText('Ne pas rejouer le POST');
 await expect(panel.locator('[data-return-submit]')).toHaveCount(0);expect(writes).toHaveLength(1);
 readFail=false;await panel.locator('[data-return-reload]').click();
 await expect(panel.locator('[data-return-status]')).toContainText('confirmé par la relecture');
 await expect(panel.locator('[data-return-qty]')).toHaveValue('1');expect(writes).toHaveLength(1);
});

test('Exceptions : responsable Hub, décision réservée et état relu dans le Kanban',async({page})=>{
 const writes=[];let poId,poRef,stage='todo',refuse=true;
 await mountHub(page,{role:'agent_hub',seed,writes,grants:{purchase_commitment:true,supplier_payment:false},patch:api=>{
  patch(api);const p=api.board.purchase_orders.find(p=>p.market==='KM');poId=p.id;poRef=p.reference;
  api.dossiers.KM.purchase_orders.find(p=>p.id===poId).lines[0].line_id='LINE-ANOMALY';
 },onAnomalies:u=>({status:200,json:{can_resolve:true,anomalies:u.pathname.endsWith('/'+poId+'/anomalies')?[{id:'INC-1',status:stage==='todo'?'open':'investigating',workflow_stage:stage,purchase_line_id:'LINE-ANOMALY',description:'Défaut fournisseur',workflow_history:stage==='working'?[{stage:'working',reference:'PREUVE-1'}]:[]}]:[]}}),
 onWrite:async()=>{if(refuse)return {status:409,json:{code:'ANOMALY_NOT_ACTIVE',error:'Décision refusée'}};stage='working';return {status:200,json:{incident:{id:'INC-1',status:'investigating',workflow_stage:stage}}};}});
 await page.locator('[data-do=hub-review-tab][data-id=exceptions]').click();
 await expect(page.locator('[data-anomaly-open="INC-1"]')).toBeVisible({timeout:10000});
 await page.locator('[data-anomaly-open="INC-1"]').click();
 const b=page.locator('[data-anomaly-action="take_charge"]');
 await b.click();await expect(page.locator('[data-anomaly-detail-status]')).toContainText('Justificatif obligatoire');expect(writes).toHaveLength(0);
 await page.locator('[data-anomaly-proof]').fill('PREUVE-1');await b.click();
 await expect(page.locator('[data-anomaly-detail-status]')).toContainText('ANOMALY_NOT_ACTIVE');
 await expect(page.locator('[data-anomaly-proof]')).toHaveValue('PREUVE-1');
 refuse=false;await b.click();await expect(page.locator('[data-anomaly-action="await_supplier"]')).toBeVisible();
 expect(writes).toEqual([1,2].map(()=>({method:'POST',path:'/api/purchasing/po/'+poId+'/anomalies/INC-1/resolve',body:{reference:'PREUVE-1',action:'take_charge'}})));
 await expect(page.locator('.exception-board .lane').nth(1).locator('[data-anomaly-open="INC-1"]')).toBeVisible();
});

test('Exceptions : agent Hub signale la ligne exacte sans notification et ne peut arbitrer',async({page})=>{
 const writes=[];let poId,poRef,reported=false;
 await mountHub(page,{role:'agent_hub',seed,writes,patch:api=>{
  patch(api);const p=api.board.purchase_orders.find(p=>p.market==='KM');poId=p.id;poRef=p.reference;
  api.dossiers.KM.purchase_orders.find(p=>p.id===poId).lines[0].line_id='LINE-ANOMALY';
 },onAnomalies:u=>({status:200,json:{can_resolve:false,anomalies:reported&&u.pathname.endsWith('/'+poId+'/anomalies')?[{id:'INC-1',status:'open',workflow_stage:'todo',purchase_line_id:'LINE-ANOMALY',description:'Défaut constaté'}]:[]}}),
 onWrite:async()=>{reported=true;return {status:201,json:{incident:{id:'INC-1'}}};}});
 await expect(page.locator('#app .lane').first()).toBeVisible();
 await page.evaluate(id=>{const b=document.createElement('button');b.dataset.do='open';b.dataset.id=id;document.querySelector('#app').appendChild(b);b.click();b.remove();},poRef);
 const panel=page.locator('[data-anomaly-report-panel]');
 await panel.locator('[data-anomaly-line]').selectOption('LINE-ANOMALY');
 await panel.locator('[data-anomaly-reason]').fill('Défaut constaté');await panel.locator('[data-anomaly-report]').click();
 await expect(panel.locator('[data-anomaly-report-status]')).toContainText('Anomalie signalée et relue');
 expect(writes).toEqual([{method:'POST',path:'/api/purchasing/po/'+poId+'/lines/LINE-ANOMALY/anomaly',body:{reason:'Défaut constaté',notify_clients:false}}]);
 await page.locator('[data-do=hub-review-tab][data-id=exceptions]').click();
 await page.locator('[data-anomaly-open="INC-1"]').click();
 await expect(page.locator('[data-anomaly-action]')).toHaveCount(0);
});

test('C2–C5 : la PO existante sépare engagement, lancement, transmission, confirmation et règlement', async ({page}) => {
  test.setTimeout(18000);
  const writes = [];
  let po, dossier;
  await mountHub(page, {
    role:'agent_hub', seed, writes, markets:['KM'], grants:{purchase_commitment:true,supplier_payment:true},
    patch:api=>{
      patch(api);
      po=api.board.purchase_orders.find(p=>p.market==='KM');
      dossier=api.dossiers.KM.purchase_orders.find(p=>p.id===po.id);
      Object.assign(po,{purchase_step:'draft', trigger_mode:'whatsapp', sent_at:null, confirmed_at:null, amount:{value:320,currency:'EUR'}});
      Object.assign(dossier,{status:'draft',trigger_mode:'whatsapp',sent_at:null,supplier_order_id:null,authorizations:{}});
    },
    onWrite:async (path, body)=>{
      if(path.endsWith('/authorize-commitment')){dossier.authorizations.commitment={currency:'EUR'};po.purchase_step='validation';}
      if(path.endsWith('/submit')){dossier.status='notified';po.purchase_step='engaged';}
      if(path.endsWith('/sent')){po.sent_at=dossier.sent_at='2026-12-03T10:00:00Z';po.purchase_step='sent';}
      if(path.endsWith('/confirm')){
        if (!body.purchase_proof_ref || body.purchase_proof_ref.length<4) return {status:400,json:{code:'MANUAL_PURCHASE_PROOF_REQUIRED'}};
        if (!body.seller_label) return {status:400,json:{code:'MANUAL_PURCHASE_SELLER_REQUIRED'}};
        po.confirmed_at='2026-12-03T10:05:00Z';dossier.status='confirmed';dossier.supplier_order_id='FOUR-1';}
      if(path.endsWith('/authorize-payment'))dossier.authorizations.payment={currency:'EUR'};
      return {status:200,json:{ok:true}};
    }
  });
  await page.locator('[data-do=hub-review-tab][data-id=operations]').click();
  const ticket=page.locator('#app .ticket[data-id='+JSON.stringify(po.reference)+']');
  await expect(ticket).toBeVisible();
  expect(writes).toEqual([]);
  await expect(page.locator('[data-w=preparePo]')).toHaveCount(0);
  await ticket.click();
  await expect(page.getByText('Confirmer la vérification', { exact: true })).toHaveCount(0);
  const act=id=>page.locator('#app [data-do="'+id+'"]').click();
  await page.locator('#proof').fill('ENGAGEMENT-1'); await act('engage');
  await act('v4-launch');
  await expect(page.locator('#v15Channel')).toHaveValue('whatsapp'); await act('po-sent');
  await page.locator('#v11Ref').fill('FOUR-1');
  await page.locator('#v11Notes').fill('Quantités confirmées');
  await act('v11-confirm');
  await expect(page.locator('#toast')).toContainText('justificatif d’achat');
  expect(writes).toHaveLength(3);
  await page.locator('#v11BuyProof').fill('FACTURE-ACHAT-1');
  await act('v11-confirm');
  await expect(page.locator('#toast')).toContainText('vendeur réel');
  expect(writes).toHaveLength(3);
  await page.locator('#v11Seller').fill('Boutique fournisseur A');
  await act('v11-confirm');
  await expect(page.locator('#toast')).toHaveText('Enregistré par le serveur ; lecture rafraîchie.');
  const purchase = page.locator('#app [data-do=v14-purchase]').first();
  await expect(purchase).toBeVisible(); await purchase.click();
  await page.locator('#v11PayAmount').fill('100');
  await page.locator('#v11PayProof').fill('FACTURE-1'); await act('v11-pay');
  await expect(page.getByText('Règlement autorisé · suivi Finance.',{exact:true})).toBeVisible();
  expect(writes.map(x=>[x.path.split('/').at(-1),x.body])).toEqual([
    ['authorize-commitment',{proof_ref:'ENGAGEMENT-1',amount:320,currency:'EUR'}],
    ['submit',{}], ['sent',{channel:'whatsapp'}],
    ['confirm',{supplier_order_id:'FOUR-1',purchase_proof_ref:'FACTURE-ACHAT-1',seller_label:'Boutique fournisseur A',notes:'Quantités confirmées'}],
    ['authorize-payment',{proof_ref:'FACTURE-1',amount:100,currency:'EUR'}]
  ]);
});
