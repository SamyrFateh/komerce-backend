/**
 * @e2e v43-shipping-write.spec.js
 * @feature dashboard
 * @brief Expéditions & douane V43, lot C : gestes de transit (scan carton, étape du dossier, transit d'un colis) sur API SIMULÉE. Vérifie la requête (méthode, route, corps exact),
 * l'anti double-clic, la saisie conservée et le message serveur tel quel en cas de refus, et la RELECTURE (nouveau GET du workspace) après 2xx. Aucune mise à jour locale.
 */
'use strict';
const { test, expect } = require('@playwright/test');
const { mountShipping } = require('./pixel-v43/app-shipping');
async function openShippingActions(page) {
  const panel = page.locator('[data-shipping-actions]');
  await expect(panel).not.toHaveAttribute('open', '');
  await panel.locator('summary').click();
}
const models = { KM: { name: 'Marché KM', currency: 'KMF', rows: [{ ref: 'COL-1', stage: 'FORWARDER', units: 2, health: 'GREEN', cause: null }, { ref: 'EXP-1', stage: 'CUSTOMS', units: 1, health: 'GREEN', cause: null }] } };
const WS = '/api/admin/workspaces/shipping-customs/market/KM';
const onJourney = async (_market, ref) => ({ json: ref
  ? { shipment: { reference: ref, stage: 'forwarder_received' }, box_journey: { boxes: [] } }
  : { shipments: [{ reference: 'INT-77', stage: 'forwarder_received' }] } });
const wsReads = reads => reads.filter(u => u === WS).length;

test('scan carton : refus serveur affiché tel quel, saisie conservée ; puis succès, un seul envoi malgré le double clic, relecture', async ({ page }) => {
  const reads = [], writes = [];
  const onWrite = async (m, p, b, n) => {
    if (n === 1) return { status: 409, json: { error: 'Étape précédente non scannée', code: 'CUSTODY_PREREQUISITE_MISSING' } };
    await new Promise(r => setTimeout(r, 400));
    return { status: 201, json: { ok: true, result: {} } };
  };
  await mountShipping(page, { role: 'admin', markets: ['KM'], models, reads, writes, onJourney, onWrite });
  await openShippingActions(page);
  const box = page.locator('[data-wform="boxScan"]');
  await expect(box).toBeVisible();
  await box.locator('[name=reference]').fill('INT-77');
  await box.locator('[name=event_type]').selectOption('CARRIER_LOADED');
  await box.locator('[name=qr_code]').fill('KB-1');
  await box.locator('[name=proof_ref]').fill('PREUVE-9');
  await box.locator('[name=confirmed]').check();
  await box.locator('[data-w=boxScan]').click();
  await expect(box.locator('[data-w-out]')).toHaveText('CUSTODY_PREREQUISITE_MISSING · Étape précédente non scannée');
  await expect(box.locator('[name=qr_code]')).toHaveValue('KB-1');
  await expect(box.locator('[data-w=boxScan]')).toBeEnabled();
  expect(writes[0]).toEqual({ method: 'POST', path: WS + '/international/INT-77/box-scan', body: { event_type: 'CARRIER_LOADED', qr_code: 'KB-1', confirmed: true, proof_ref: 'PREUVE-9' } });
  const before = wsReads(reads);
  await box.locator('[data-w=boxScan]').dblclick();
  await expect(box.locator('[data-w-out]')).toHaveText('Enregistré par le serveur ; lecture rafraîchie.');
  expect(writes.length).toBe(2);
  expect(wsReads(reads)).toBe(before + 1);
});

test('étape du dossier et transit d\'un colis : routes et corps exacts, relecture après 2xx', async ({ page }) => {
  const reads = [], writes = [];
  await mountShipping(page, { role: 'agent_transitaire', markets: ['KM'], models, reads, writes, onJourney, onWrite: async () => ({ status: 200, json: { ok: true, result: {} } }) });
  const tr = page.locator('[data-wform="transition"]');
  await tr.locator('[name=reference]').fill('INT-77');
  await tr.locator('[name=to_stage]').selectOption('in_transit');
  await tr.locator('[data-w=transition]').click();
  await expect(tr.locator('[data-w-out]')).toHaveText('Enregistré par le serveur ; lecture rafraîchie.');
  const ct = page.locator('[data-wform="confirmTransit"]');
  await ct.locator('[name=reference]').fill('P-COL-1');
  await ct.locator('[name=notes]').fill('RAS');
  await ct.locator('[data-w=confirmTransit]').click();
  await expect(ct.locator('[data-w-out]')).toHaveText('Enregistré par le serveur ; lecture rafraîchie.');
  expect(writes).toEqual([
    { method: 'POST', path: WS + '/international/INT-77/transition', body: { to_stage: 'in_transit' } },
    { method: 'POST', path: WS + '/parcels/P-COL-1/confirm-transit', body: { notes: 'RAS' } }]);
  expect(wsReads(reads)).toBe(3);
});

test('C15–C18 : scan en vol, transition concurrente refusée et marché verrouillé', async ({ page }) => {
  const writes=[], reads=[];let release;
  const gate=new Promise(r=>{release=r;});
  await mountShipping(page,{role:'admin',markets:['KM','CM'],models:{...models,CM:{...models.KM,name:'Marché CM',currency:'XAF'}},writes,reads,onWrite:async()=>{await gate;return {status:409,json:{code:'CUSTODY_REFUSED',error:'Refus serveur'}};}});
  await openShippingActions(page);
  const box=page.locator('[data-wform="boxScan"]'),tr=page.locator('[data-wform="transition"]');
  await box.locator('[name=reference]').fill('INT-77');await box.locator('[name=qr_code]').fill('KB-1');await box.locator('[name=confirmed]').check();
  await tr.locator('[name=reference]').fill('INT-77');
  try {
    await box.locator('[data-w=boxScan]').click();await expect.poll(()=>writes.length).toBe(1);
    await expect(page.locator('#market')).toBeDisabled();
    await tr.locator('[data-w=transition]').click();await expect(tr.locator('[data-w-out]')).toHaveText('Un envoi est déjà en cours.');
    expect(writes.length).toBe(1);
  } finally { release(); }
  await expect(box.locator('[data-w-out]')).toHaveText('CUSTODY_REFUSED · Refus serveur');
  await expect(box.locator('[name=qr_code]')).toHaveValue('KB-1');await expect(page.locator('#market')).toBeEnabled();
});

test('poste transitaire : dossier et preuve par KomBox, suivi, refus de départ puis fermeture attestée', async ({ page }) => {
  const reads = [], writes = [];
  let tracking, container, stage = 'handed_over';
  const boxes = ['KB-1', 'KB-2'].map(reference => ({ reference, unit_id: 'UNIT-' + reference, status: { key: 'hub_handed_over' }, proofs: [
    { event_type: 'HUB_HANDOVER', proof_ref: 'REMISE-' + reference, actor_id: 'hub-1' }
  ] }));
  const covers = event => boxes.every(box => box.proofs.some(proof => proof.event_type === event));
  const refuse = code => ({ status: 409, json: { code, error: 'Attestation requise' } });
  await mountShipping(page, {
    role: 'agent_transitaire', markets: ['KM'], models, reads, writes,
    onJourney: async (market, ref) => ref ? { json: {
      shipment: { reference: ref, stage, tracking_reference: tracking },
      box_journey: { boxes }, hub_units: boxes.map(box => ({ unit_id: box.unit_id, gross_weight_kg: 12.5 }))
    } } : onJourney(market, ref),
    onWrite: async (_method, path, body) => {
      if (path.endsWith('/box-scan')) {
        const box = boxes.find(item => 'QR-' + item.reference === body.qr_code);
        if (!box || !body.confirmed) return refuse('CUSTODY_QR_INVALID');
        box.status.key = body.event_type === 'CARRIER_ACCEPTED' ? 'carrier_accepted' : 'loaded_awaiting_departure';
        box.proofs.push({ event_type: body.event_type, proof_ref: body.proof_ref, actor_id: 'carrier-1' });
      } else if (path.endsWith('/tracking')) {
        tracking = body.tracking_reference;
        container = body.container_reference;
      } else {
        if (body.to_stage === 'forwarder_received' && !covers('CARRIER_ACCEPTED')) return refuse('CUSTODY_COVERAGE_REQUIRED');
        if (body.to_stage === 'in_transit' && !covers('CARRIER_LOADED')) return refuse('CUSTODY_COVERAGE_REQUIRED');
        if (body.to_stage === 'in_transit' && !container) return refuse('JOURNEY_CONTAINER_REQUIRED');
        if (body.to_stage === 'in_transit' && !body.container_sealed) return refuse('JOURNEY_CONTAINER_SEAL_REQUIRED');
        stage = body.to_stage;
      }
      return { json: { ok: true } };
    }
  });
  const reader = page.locator('[data-wform="readJourney"]');
  await reader.locator('[name=reference]').fill('INT-77');
  await reader.getByRole('button', { name: 'Ouvrir le dossier' }).click();
  await expect(reader).toContainText('REMISE-KB-1 · Acteur hub-1');
  await expect(reader).toContainText('REMISE-KB-2 · Acteur hub-1');
  await expect(reader).not.toContainText('CHARGE-KB-1');
  const manifest = page.locator('#main').getByRole('region', { name: 'Manifeste des KomBox' });
  await expect(manifest.locator('[data-carrier-box]')).toHaveCount(2);
  await expect(manifest.locator('[data-carrier-box="KB-1"]')).toContainText('Poids brut 12.5 kg');
  await expect(page.locator('[name=event_type] option[value=HUB_HANDOVER]')).toHaveCount(0);
  const box = page.locator('[data-wform="boxScan"]');
  async function scan(event, reference, proof) {
    await box.locator('[name=event_type]').selectOption(event);
    await box.locator('[name=qr_code]').fill('QR-' + reference);
    await box.locator('[name=proof_ref]').fill(proof);
    await box.locator('[name=confirmed]').check();
    await box.getByRole('button').click();
    await expect(reader).toContainText(proof + ' · Acteur carrier-1');
  }
  await scan('CARRIER_ACCEPTED', 'KB-1', 'PRISE-KB-1');
  await expect(manifest.locator('[data-carrier-box="KB-1"]')).toContainText('Prise en charge confirmée');
  await expect(manifest.locator('[data-carrier-box="KB-2"]')).toContainText('Remise par le Hub');
  const transition = page.locator('[data-wform="transition"]');
  await transition.locator('[name=proof_ref]').fill('RECU-77');
  await transition.getByRole('button').click();
  await expect(transition.locator('output')).toContainText('CUSTODY_COVERAGE_REQUIRED');
  await expect(transition.locator('[name=proof_ref]')).toHaveValue('RECU-77');
  await scan('CARRIER_ACCEPTED', 'KB-2', 'PRISE-KB-2');
  await transition.locator('[name=proof_ref]').fill('RECU-77');
  await transition.getByRole('button').click();
  await expect(reader).toContainText('forwarder_received');
  for (const reference of ['KB-1', 'KB-2']) await scan('CARRIER_LOADED', reference, 'CHARGE-' + reference);
  await transition.locator('[name=to_stage]').selectOption('in_transit');
  await transition.locator('[name=proof_ref]').fill('DEPART-77');
  await transition.getByRole('button').click();
  await expect(transition.locator('output')).toContainText('JOURNEY_CONTAINER_REQUIRED');
  const fields = page.locator('[data-wform="tracking"]');
  await fields.locator('[name=tracking_reference]').fill('SUIVI-77');
  await fields.locator('[name=container_reference]').fill('CONT-77');
  await fields.locator('[name=proof_ref]').fill('DOC-77');
  await fields.getByRole('button').click();
  await expect(reader).toContainText('SUIVI-77');
  await transition.locator('[name=to_stage]').selectOption('in_transit');
  await transition.locator('[name=proof_ref]').fill('DEPART-77');
  await transition.getByRole('button').click();
  await expect(transition.locator('output')).toHaveText('JOURNEY_CONTAINER_SEAL_REQUIRED · Attestation requise');
  await expect(transition.locator('[name=proof_ref]')).toHaveValue('DEPART-77');
  await transition.locator('[name=container_sealed]').check();
  await transition.getByRole('button').click();
  await expect(transition.locator('output')).toHaveText('Enregistré par le serveur ; lecture rafraîchie.');
  await transition.locator('[name=to_stage]').selectOption('arrived');
  await transition.locator('[name=proof_ref]').fill('ARRIVEE-77');
  await transition.getByRole('button').click();
  await expect(reader).toContainText('arrived');
  expect(writes.filter(w => w.path.endsWith('/box-scan')).map(w => w.body)).toEqual([
    { event_type: 'CARRIER_ACCEPTED', qr_code: 'QR-KB-1', confirmed: true, proof_ref: 'PRISE-KB-1' },
    { event_type: 'CARRIER_ACCEPTED', qr_code: 'QR-KB-2', confirmed: true, proof_ref: 'PRISE-KB-2' },
    { event_type: 'CARRIER_LOADED', qr_code: 'QR-KB-1', confirmed: true, proof_ref: 'CHARGE-KB-1' },
    { event_type: 'CARRIER_LOADED', qr_code: 'QR-KB-2', confirmed: true, proof_ref: 'CHARGE-KB-2' }
  ]);
  expect(reads.filter(r => r === WS + '/international/INT-77')).toHaveLength(9);
});

test('C15 depuis le Hub : chargement du dossier, scan de remise, mode et transitaire, puis relecture', async ({ page }) => {
  const reads = [], writes = [];
  let handedOver = false;
  await mountShipping(page, {
    role: 'agent_hub', markets: ['KM'], models, reads, writes,
    query: '?from=hub&market=KM&reference=INT-77',
    onJourney: async (market, ref) => ref ? { json: {
      shipment: { reference: ref, stage: handedOver ? 'handed_over' : 'hub_ready' },
      box_journey: { boxes: [{ reference: 'KB-1', proofs: writes.length ? [
        { event_type: 'HUB_HANDOVER', proof_ref: 'SCAN-77', actor_id: 'hub-1' }
      ] : [] }] }
    } } : onJourney(market, ref),
    onWrite: async (_method, path, body) => {
      if (path.endsWith('/transition')) handedOver = body.to_stage === 'handed_over';
      return { json: { ok: true } };
    }
  });
  await openShippingActions(page);
  const reader = page.locator('[data-wform="readJourney"]');
  const box = page.locator('[data-wform="boxScan"]');
  await expect(box.locator('[name=reference]')).toHaveValue('INT-77');
  await expect(page.locator('[data-wform="tracking"]')).toHaveCount(0);
  await box.locator('[name=qr_code]').fill('KOMBOX-QR-1');
  await box.locator('[name=proof_ref]').fill('SCAN-77');
  await box.locator('[name=confirmed]').check();
  await box.getByRole('button').click();
  await expect(reader).toContainText('SCAN-77 · Acteur hub-1');

  const step = page.locator('[data-wform="transition"]');
  await step.locator('[name=forwarder_name]').fill('Transit Pro');
  await step.locator('[name=transport_mode]').selectOption('sea');
  await step.locator('[name=proof_ref]').fill('REMISE-77');
  await step.getByRole('button').click();
  await expect(reader).toContainText('handed_over');
  expect(writes.map(x => x.body)).toEqual([
    { event_type: 'HUB_HANDOVER', qr_code: 'KOMBOX-QR-1', confirmed: true, proof_ref: 'SCAN-77' },
    { to_stage: 'handed_over', forwarder_name: 'Transit Pro', transport_mode: 'sea', proof_ref: 'REMISE-77' }
  ]);
  expect(reads.filter(r => r === WS + '/international/INT-77')).toHaveLength(3);
});

test('après écriture confirmée, une relecture du dossier en échec retire les écritures de l’écran', async ({ page }) => {
  const writes = [];
  await mountShipping(page, {
    role: 'agent_transitaire', markets: ['KM'], models, writes,
    onJourney: (market, ref) => ref && writes.length ? { status: 503, json: {} } : onJourney(market, ref),
    onWrite: async () => ({ json: { ok: true } })
  });
  const step = page.locator('[data-wform="transition"]');
  await step.locator('[name=reference]').fill('INT-77');
  await step.locator('[name=to_stage]').selectOption('arrived');
  await step.locator('[name=proof_ref]').fill('ARRIVEE-77');
  await step.getByRole('button').click();
  await expect(page.locator('main [role=status]')).toContainText('Enregistré par le serveur');
  await expect(page.locator('[data-w]')).toHaveCount(0);
  expect(writes).toEqual([{ method: 'POST', path: WS + '/international/INT-77/transition',
    body: { to_stage: 'arrived', proof_ref: 'ARRIVEE-77' } }]);
});

test('C18 depuis le Hub : retrouver un dossier après la remise et valider l’acheminement local', async ({ page }) => {
  const writes = [];
  await mountShipping(page, {
    role: 'agent_hub', markets: ['KM'], models, writes,
    query: '?from=hub&market=KM',
    onJourney: async (_market, ref) => ({ json: ref
      ? { shipment: { reference: ref, stage: writes.length ? 'local_delivery' : 'customs_released' }, box_journey: { boxes: [] } }
      : { shipments: [{ reference: 'INT-77', stage: 'customs_released' }] } }),
    onWrite: async () => ({ json: { ok: true } })
  });
  await openShippingActions(page);
  const reader = page.locator('[data-wform="readJourney"]');
  await expect(page.locator('#v43Journeys option[value=INT-77]')).toHaveCount(1);
  await reader.locator('[name=reference]').fill('INT-77');
  await reader.getByRole('button').click();
  await expect(reader).toContainText('customs_released');
  const step = page.locator('[data-wform="transition"]');
  await step.locator('[name=to_stage]').selectOption('local_delivery');
  await step.locator('[name=proof_ref]').fill('LOCAL-77');
  await step.getByRole('button').click();
  await expect(reader).toContainText('local_delivery');
  expect(writes).toEqual([{ method: 'POST', path: WS + '/international/INT-77/transition',
    body: { to_stage: 'local_delivery', proof_ref: 'LOCAL-77' } }]);
});

test('réponse POST perdue : seul le GET rétablit le dossier et affiche le scan déjà enregistré', async ({ page }) => {
  const reads = [], writes = [], proofs = [];
  let refuseRead = true;
  await mountShipping(page, {
    role: 'agent_transitaire', markets: ['KM'], models, reads, writes,
    onJourney: async (market, ref) => !ref ? onJourney(market, ref)
      : writes.length && refuseRead ? { status: 503, json: {} }
      : { json: { shipment: { reference: ref, stage: 'handed_over' }, box_journey: { boxes: [{ reference: 'KB-1', proofs }] } } },
    onWrite: async () => {
      proofs.push({ event_type: 'CARRIER_ACCEPTED', proof_ref: 'PRISE-1', actor_id: 'carrier-1' });
      return null;
    }
  });
  const scan = page.locator('[data-wform="boxScan"]');
  await scan.locator('[name=reference]').fill('INT-77');
  await scan.locator('[name=qr_code]').fill('QR-1');
  await scan.locator('[name=proof_ref]').fill('PRISE-1');
  await scan.locator('[name=confirmed]').check();
  await scan.getByRole('button').click();
  await expect(page.locator('main [role=status]')).toContainText('Résultat non confirmé');
  await expect(page.locator('[data-w]')).toHaveCount(0);
  const retry = page.getByRole('button', { name: 'Relire le dossier' });
  await retry.click();
  await expect(page.locator('main [role=status]')).toContainText('Relecture toujours indisponible');
  await expect(page.locator('[data-w]')).toHaveCount(0);
  refuseRead = false;
  await retry.click();
  await expect(page.locator('[data-wform="readJourney"]')).toContainText('PRISE-1 · Acteur carrier-1');
  expect(writes).toHaveLength(1);
  expect(reads.filter(r => r === WS + '/international/INT-77')).toHaveLength(2);
});

test('deux KomBox chargées peuvent partir séparément sans faire avancer le dossier au premier départ', async ({ page }) => {
  const writes = [];
  let stage = 'forwarder_received';
  const boxes = ['KB-1', 'KB-2'].map(reference => ({
    reference, status: { key: 'loaded_awaiting_departure' }, proofs: []
  }));
  await mountShipping(page, {
    role: 'agent_transitaire', markets: ['KM'], models, writes,
    onJourney: async (market, ref) => ref ? { json: {
      shipment: { reference: ref, stage, transport_mode: 'sea' },
      box_journey: { boxes }
    } } : onJourney(market, ref),
    onWrite: async (_method, path, body) => {
      if (path.endsWith('/box-scan')) {
        const box = boxes.find(b => 'QR-' + b.reference === body.qr_code);
        box.status.key = 'in_transit';
        box.proofs.push({ event_type: body.event_type, actor_id: 'carrier-1', proof_ref: body.proof_ref,
          transport: { tracking_reference: 'SUIVI-1', container_reference: 'CONT-1' } });
      } else {
        if (boxes.some(b => b.status.key !== 'in_transit')) {
          return { status: 409, json: { code: 'CUSTODY_MANIFEST_INCOMPLETE', error: 'Un carton attend encore.' } };
        }
        stage = body.to_stage;
      }
      return { json: { ok: true } };
    }
  });
  const scan = page.locator('[data-wform="boxScan"]');
  async function depart(reference) {
    await scan.locator('[name=reference]').fill('INT-77');
    await scan.locator('[name=event_type]').selectOption('CARRIER_DEPARTED');
    await scan.locator('[name=qr_code]').fill('QR-' + reference);
    await scan.locator('[name=proof_ref]').fill('DEPART-' + reference);
    await scan.locator('[name=confirmed]').check();
    await scan.locator('[name=container_sealed]').check();
    await scan.getByRole('button').click();
    await expect(page.locator('[data-carrier-box="' + reference + '"]')).toContainText('DEPART-' + reference);
  }
  await depart('KB-1');
  await expect(page.locator('[data-carrier-box="KB-1"]')).toContainText('En transit');
  await expect(page.locator('[data-carrier-box="KB-2"]')).toContainText('Chargée · départ du dossier à confirmer');
  const step = page.locator('[data-wform="transition"]');
  await step.locator('[name=to_stage]').selectOption('in_transit');
  await step.locator('[name=proof_ref]').fill('CLOTURE-1');
  await step.getByRole('button').click();
  await expect(step.locator('output')).toContainText('CUSTODY_MANIFEST_INCOMPLETE');
  await depart('KB-2');
  await step.locator('[name=to_stage]').selectOption('in_transit');
  await step.locator('[name=proof_ref]').fill('CLOTURE-1');
  await step.getByRole('button').click();
  await expect(page.locator('[data-wform="readJourney"]')).toContainText('in_transit');
  expect(writes.filter(w => w.path.endsWith('/box-scan')).map(w => w.body)).toEqual([
    { event_type:'CARRIER_DEPARTED', qr_code:'QR-KB-1', confirmed:true, proof_ref:'DEPART-KB-1', container_sealed:true },
    { event_type:'CARRIER_DEPARTED', qr_code:'QR-KB-2', confirmed:true, proof_ref:'DEPART-KB-2', container_sealed:true }
  ]);
});

test('recette G08 : ouvre la KomBox de la commande exacte sans mutation', async ({page}) => {
  const reads=[],writes=[];
  const recipe='?recette=G08&market=KM&order=K000001&shipment=INT-77&box=KB-1';
  const exact=async (_market, ref)=>({json:ref?{
    shipment:{reference:ref,stage:'in_transit'},
    hub_units:[{unit_id:'unit-1',reference:'KB-1',contents:[{order_ref:'K000001'}]}],
    box_journey:{boxes:[{unit_id:'unit-1',reference:'KB-1',status:{key:'in_transit'},proofs:[]}]},
  }:{shipments:[{reference:'INT-77',stage:'in_transit'}]}});
  await mountShipping(page,{role:'agent_transitaire',markets:['KM'],models,reads,writes,onJourney:exact,query:recipe});
  await expect(page.locator('[data-carrier-box="KB-1"]')).toBeVisible();
  expect(reads).toContain(WS+'/international/INT-77');
  expect(writes).toEqual([]);
  await page.goto(page.url().replace('order=K000001','order=K000002'));
  await expect(page.locator('[data-v43-denied]')).toBeVisible();
  expect(writes).toEqual([]);
});
