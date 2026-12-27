/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';

const { canOperate, scopedFetch, toolDestination, mutationJournal } =
  require('../../public/dashboards/v43/sourcing/sourcing-tools');
const origin = 'https://komerce.test';
const api = '/api/admin/workspaces/sourcing';
const source = api + '/sources/api%3Acj';
const run = 'KIR-000123';
const user = { role: 'sourcing', actor: 'actor-1' };
const authority = (actor = user.actor, role = user.role) => Response.json({ role, actor });
const post = { method: 'POST', body: '{}' };
const ack = (action, result) => Response.json({ ok: true, action, result });
const importAck = () => ack('import_source_now', { source_ref: 'api:cj', run_ref: run, pipeline_status: 'CANONICAL_RESOLVED' });
const runRead = (sourceRef = 'api:cj') => Response.json({
  run_ref: run, source_ref: sourceRef, diagnostics: { pipeline_status: 'CANONICAL_RESOLVED' },
});

function setup() {
  let held = false;
  const values = new Map();
  const storage = {
    getItem: key => values.get(key),
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
  const locks = {
    async request(_key, _options, callback) {
      if (held) return callback(null);
      held = true;
      try { return await callback({}); } finally { held = false; }
    },
  };
  const fetch = jest.fn();
  const mount = (actor = user) => scopedFetch(fetch, origin, actor, mutationJournal(storage), locks);
  return { fetch, send: mount(), mount, stored: () => JSON.parse([...values.values()][0] || 'null') };
}

test('le grant est explicite et borné aux rôles canoniques', () => {
  expect(canOperate({ role: 'sourcing', destinations: ['sourcing'], sourcingWrite: true })).toBe(true);
  expect(canOperate({ role: 'admin', destinations: ['sourcing'] })).toBe(false);
  expect(canOperate({ role: 'market_operator', destinations: ['sourcing'], sourcingWrite: true })).toBe(false);
});

test.each([['révocation', () => Response.json({}, { status: 403 })], ['autre acteur, même rôle', () => authority('actor-2')]])(
  '%s refuse avant le POST', async (_, result) => {
    const { fetch, send, stored } = setup();
    fetch.mockResolvedValueOnce(result());
    expect((await send(source + '/activate', post)).status).toBe(403);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(stored()).toBeNull();
  }
);

test('les secrets restent réservés à l’administration', async () => {
  const { fetch, send } = setup();
  expect((await send(source + '/credentials/rotate', post)).status).toBe(403);
  expect(fetch).not.toHaveBeenCalled();
});

test('la relecture du KIR et de la source précède une seconde écriture', async () => {
  const { fetch, send, stored } = setup();
  fetch.mockResolvedValueOnce(authority()).mockResolvedValueOnce(importAck()).mockResolvedValueOnce(runRead());
  expect((await send(source + '/import-now', post)).ok).toBe(true);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    api + '/operation-actor', origin + source + '/import-now', origin + api + '/import-runs/' + run,
  ]);
  expect(fetch.mock.calls[1][1].headers.get('X-Sourcing-Actor')).toBe(user.actor);
  expect(fetch.mock.calls[2][1].headers['X-Sourcing-Actor']).toBe(user.actor);
  expect(stored()).toBeNull();
});

test.each([404, 409])('un refus HTTP %i conserve la preuve sans réémettre le POST', async status => {
  const { fetch, send, stored, mount } = setup();
  fetch.mockResolvedValueOnce(authority()).mockResolvedValueOnce(Response.json({
    error: 'Refus canonique', details: { run_ref: run },
  }, { status }));
  const response = await send(source + '/import-now', post);
  expect(response.status).toBe(status);
  expect(stored()).toMatchObject({ actor: user.actor, action: 'import_source_now', target: 'api:cj', resultRef: run, status });
  expect((await mount()(source + '/import-now', post)).status).toBe(409);
  expect(fetch).toHaveBeenCalledTimes(2);
});

test('un refus décidé avant toute écriture libère le poste : source non certifiée', async () => {
  const { fetch, send, stored } = setup();
  fetch.mockResolvedValueOnce(authority()).mockResolvedValueOnce(Response.json({
    error: 'Source non certifiée', code: 'sourcing_source_not_certified',
  }, { status: 409 }));
  expect((await send(source + '/activate', post)).status).toBe(409);
  expect(stored()).toBeNull();
});

test('réponse perdue : journal partagé, pas de rejeu depuis un autre onglet', async () => {
  const { fetch, send, mount, stored } = setup();
  fetch.mockResolvedValueOnce(authority()).mockRejectedValueOnce(Error('connection'));
  expect((await send(api + '/import-runs/replay', { ...post, body: '{"csv_text":"privé"}' })).status).toBe(502);
  const reopened = mount();
  expect((await reopened(api + '/import-runs/replay', post)).status).toBe(409);
  expect(JSON.stringify(stored())).not.toContain('privé');
  fetch.mockResolvedValueOnce(authority());
  expect(await reopened.recheck()).toBe(false);
  expect(stored().state).toBe('uncertain');
  expect(fetch.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(1);
});

test('verrou inter-onglets acquis avant la vérification d’identité', async () => {
  const { fetch, send, mount } = setup();
  let resolve;
  fetch.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  const first = send(source + '/import-now', post);
  expect((await mount()(source + '/import-now', post)).status).toBe(409);
  resolve(authority());
  fetch.mockResolvedValueOnce(importAck()).mockResolvedValueOnce(runRead());
  expect((await first).ok).toBe(true);
});

test('accusé, lecture refusée, lecture divergente puis preuve exacte sans POST de reprise', async () => {
  const { fetch, send, mount, stored } = setup();
  fetch.mockResolvedValueOnce(authority()).mockResolvedValueOnce(importAck())
    .mockResolvedValueOnce(Response.json({}, { status: 403 }));
  expect((await send(source + '/import-now', post)).status).toBe(502);
  expect(stored()).toMatchObject({ state: 'acknowledged', resultRef: run });
  const reopened = mount();
  fetch.mockResolvedValueOnce(authority()).mockResolvedValueOnce(runRead('api:other'));
  expect(await reopened.recheck()).toBe(false);
  expect(stored().resultRef).toBe(run);
  fetch.mockResolvedValueOnce(authority()).mockResolvedValueOnce(runRead());
  expect(await reopened.recheck()).toBe(true);
  expect(stored()).toBeNull();
  expect(fetch.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(1);
});

test('la relecture fournisseur contrôle les champs du fournisseur exact sans enregistrer le contact', async () => {
  const { fetch, send, stored } = setup();
  const result = { supplier_id: '7f0f2c1e-0d58-4c55-9f0b-0a6c1f3f1a11', name: 'Fournisseur', contact_name: 'Contact privé' };
  const data = { ...result, contact_name: 'Autre contact' };
  fetch.mockResolvedValueOnce(authority()).mockResolvedValueOnce(ack('create_supplier', result))
    .mockResolvedValueOnce(Response.json({ suppliers: [data] }));
  expect((await send(api + '/suppliers', { ...post, body: JSON.stringify({ name: result.name, contact_name: result.contact_name }) })).status).toBe(502);
  expect(stored()).toMatchObject({ target: result.supplier_id, state: 'acknowledged' });
  expect(JSON.stringify(stored())).not.toContain('Contact privé');
  fetch.mockResolvedValueOnce(authority()).mockResolvedValueOnce(Response.json({ suppliers: [result] }));
  expect(await send.recheck()).toBe(true);
});

test('les liens des deux contrôleurs restent dans le cadre Sourcing', () => {
  expect(toolDestination('/admin/import-runtime?run=KIR-000123#source', origin))
    .toBe('/dashboards/v43/sourcing/tools-legacy.html?run=KIR-000123#source');
  expect(toolDestination('/admin/workspaces/sourcing?candidate_ref=KSC-01', origin))
    .toBe('/dashboards/v43/sourcing/tools-legacy.html?candidate_ref=KSC-01');
  expect(toolDestination('/dashboards/v43/sourcing/tools.html?mode=manual', origin))
    .toBe('/dashboards/v43/sourcing/tools-legacy.html?mode=manual');
  expect(toolDestination('https://outside.test/admin/import-runtime', origin)).toBeNull();
});

test('une preuve d’un ancien import ne clôture pas un nouvel import incertain de la même source', async () => {
  const { fetch, send, mount, stored } = setup();
  const secondTab = mount();
  fetch.mockResolvedValueOnce(authority()).mockResolvedValueOnce(importAck())
    .mockResolvedValueOnce(Response.json({}, { status: 403 }));
  expect((await send(source + '/import-now', post)).status).toBe(502);
  const oldId = stored().id;
  fetch.mockResolvedValueOnce(authority()).mockResolvedValueOnce(runRead());
  expect(await secondTab.recheck(oldId)).toBe(true);
  fetch.mockResolvedValueOnce(authority()).mockRejectedValueOnce(Error('connection'));
  expect((await secondTab(source + '/import-now', post)).status).toBe(502);
  const uncertain = stored();
  expect(uncertain.id).not.toBe(oldId);
  expect(uncertain.state).toBe('uncertain');
  const before = fetch.mock.calls.length;
  expect(await send.recheck(oldId)).toBe(false);
  expect(await send.recheck()).toBe(false);
  expect(stored()).toEqual(uncertain);
  expect(fetch).toHaveBeenCalledTimes(before);
});

test.each([
  ['update', 'update_candidate', { purchase_price: 12 }, { purchase_price: 99 }],
  ['reject', 'reject_candidate', { reason: ' Produit incomplet ' }, { state: 'rejected', rejected_reason: 'Autre motif' }],
])('un accusé divergent pour %s ne permet aucune reprise', async (verb, action, body, result) => {
  const { fetch, send, stored } = setup();
  fetch.mockResolvedValueOnce(authority()).mockResolvedValueOnce(ack(action, result))
    .mockResolvedValueOnce(Response.json({ candidates: [{ candidate_ref: 'KSC-01', ...result }] }));
  expect((await send(api + '/candidates/KSC-01/' + verb, { ...post, body: JSON.stringify(body) })).status).toBe(502);
  expect(stored()).toMatchObject({ state: 'uncertain', target: 'KSC-01' });
  expect(stored().proofs).toBeUndefined();
  expect(await send.recheck()).toBe(false);
  expect(fetch).toHaveBeenCalledTimes(2);
});

test('la relecture du rejet compare le motif soumis après le trim canonique', async () => {
  const { fetch, send, stored } = setup();
  fetch.mockResolvedValueOnce(authority())
    .mockResolvedValueOnce(ack('reject_candidate', { state: 'rejected', rejected_reason: 'Produit incomplet' }))
    .mockResolvedValueOnce(Response.json({ candidates: [
      { candidate_ref: 'KSC-01', state: 'rejected', rejected_reason: 'Autre motif' },
    ] }));
  expect((await send(api + '/candidates/KSC-01/reject', { ...post, body: '{"reason":" Produit incomplet "}' })).status).toBe(502);
  expect(stored().state).toBe('acknowledged');
  fetch.mockResolvedValueOnce(authority()).mockResolvedValueOnce(Response.json({ candidates: [
    { candidate_ref: 'KSC-01', state: 'rejected', rejected_reason: 'Produit incomplet' },
  ] }));
  expect(await send.recheck()).toBe(true);
});

test('effacer le libellé personnalisé relit sa valeur nulle même si le libellé affiché a un repli', async () => {
  const { fetch, send, stored } = setup();
  fetch.mockResolvedValueOnce(authority())
    .mockResolvedValueOnce(ack('update_source', { source_ref: 'api:cj', label: null }))
    .mockResolvedValueOnce(Response.json({ source_controls: [
      { source_ref: 'api:cj', label: 'CJ', display_name: null },
    ] }));
  expect((await send(source, { method: 'PATCH', body: '{"label":"  "}' })).ok).toBe(true);
  expect(stored()).toBeNull();
});

test('refus connu sur une source : libération après relecture, jamais de réémission ; réponse perdue : non libérable', async () => {
  const { fetch, send, stored } = setup();
  fetch.mockResolvedValueOnce(authority()).mockResolvedValueOnce(Response.json({ error: 'Import refusé' }, { status: 409 }));
  await send(source + '/import-now', post);
  const entry = stored();
  expect(send.canRelease(entry)).toBe(true);
  expect(send.canRelease({ ...entry, status: undefined })).toBe(false);
  expect(send.canRelease({ ...entry, status: 502 })).toBe(false);
  expect(send.canRelease({ ...entry, actor: 'actor-2' })).toBe(false);
  expect(await send.release('autre-id')).toBe(false);
  fetch.mockResolvedValueOnce(authority()).mockResolvedValueOnce(Response.json({ source_controls: [{ source_ref: 'api:cj' }] }));
  expect(await send.release(entry.id)).toBe(true);
  expect(stored()).toBeNull();
  expect(fetch.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(1);
});
