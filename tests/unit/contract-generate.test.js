'use strict';
/** @test-kind unit @test-runner jest @test-requires none */

const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, '..', '..', 'scripts', 'contract-generate.js'), 'utf8');
const contract = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'docs', 'contract', 'openapi.json'), 'utf8'));

test('le contrat généré enregistre Supplier 360 avec sa forme top-level prouvée', () => {
  expect(source).toContain("/api/admin/entities/suppliers/{supplierId}");
  expect(source).toContain("fields: ['supplier','mappings','purchase_orders','execution','payments','data_quality']");
  const operation = contract.paths['/api/admin/entities/suppliers/{supplierId}'].get;
  expect(operation['x-route-file']).toBe('routes/admin-supplier-360.js');
  expect(operation.responses['200'].content['application/json'].schema['x-contract-status']).toBe('test');
  expect(Object.keys(operation.responses['200'].content['application/json'].schema.properties)).toEqual([
    'supplier', 'mappings', 'purchase_orders', 'execution', 'payments', 'data_quality',
  ]);
});


test('le contrat Pilotage marché expose le résumé control_chain', () => {
  expect(source).toContain(
    "fields: ['scope','kpis_global','view_blocks','economic_flow','principles','control_chain','system_alerts','data_quality']"
  );
});


test('la continuité Sourcing expose les quatre opérations et leurs champs observés, sans UNKNOWN', () => {
  const operations = [
    [
      "/api/admin/workspaces/sourcing/offer-continuity/{productRef}/{sku}",
      "get",
      "service-read",
      [
        "approved_current_observation",
        "product_ref",
        "sku",
        "supplier_unit_ref",
        "policy",
        "observed_at",
        "purchase_price",
        "currency",
        "stock_available",
        "review_token",
        "candidate_verdict",
        "continuity"
      ]
    ],
    [
      "/api/admin/workspaces/sourcing/offer-continuity/{productRef}/{sku}/policy",
      "post",
      "route-read",
      [
        "ok",
        "action",
        "result"
      ]
    ],
    [
      "/api/admin/workspaces/sourcing/offer-continuity/{productRef}/{sku}/approve",
      "post",
      "route-read",
      [
        "ok",
        "action",
        "result"
      ]
    ],
    [
      "/api/admin/workspaces/sourcing/offer-continuity",
      "get",
      "service-read",
      [
        "items",
        "next_cursor",
        "evaluated_at",
        "scope",
        "summary_scope",
        "summary"
      ]
    ]
  ];
  for (const [url, method, status, fields] of operations) {
    expect(source).toContain(url);
    const operation = contract.paths[url][method];
    expect(operation['x-route-file']).toBe('routes/admin-sourcing-workspace.js');
    const schema = operation.responses['200'].content['application/json'].schema;
    expect(schema['x-contract-status']).toBe(status);
    expect(Object.keys(schema.properties)).toEqual(fields);
    const params = [...url.matchAll(/\{([^}]+)\}/g)].map(match=>match[1]);
    expect((operation.parameters || []).map(p=>p.name)).toEqual(params);
  }
});

test('D2d: les 17 réponses explicites concordent avec le snapshot, sans faux HTTP 200', () => {
  const marker = '\n  // D2d:';
  const block = source.split('const RESPONSE_OVERRIDES = {')[1].split(marker)[1].split('\n  // End D2d.')[0];
  const entries = block.split('\n').slice(1).filter(line => /^  "/.test(line));
  expect(entries).toHaveLength(17);
  for (const line of entries) {
    const [, key, json] = line.match(/^  "([^"]+)": (.*),$/);
    const [method, url] = key.split(' ');
    const responses = JSON.parse(json);
    const actual = contract.paths[url][method.toLowerCase()].responses;
    for (const [status, response] of Object.entries(responses)) {
      expect(actual[status]).toEqual(response);
    }
    if (!responses['200']) expect(actual['200']).toBeUndefined();
  }
  expect(contract.paths['/api/scan-terminal/logout'].post.responses['204'].content).toBeUndefined();
  expect(contract.paths['/api/public/markets'].get.responses['200'].content['application/json'].schema.properties.markets.type).toBe('array');
});

test('D2e: les quinze contrats des autorités globales distinguent octroi, retrait et lecture', () => {
  const block = source.split('  // D2e: five global authority domains.\n')[1].split('\n  // End D2e.')[0];
  const entries = block.split('\n');
  expect(entries).toHaveLength(15);
  for (const line of entries) {
    const [, key, json] = line.match(/^  "([^"]+)": (.*),$/);
    const [method, url] = key.split(' ');
    const response = JSON.parse(json)['200'];
    expect(contract.paths[url][method.toLowerCase()].responses['200']).toEqual(response);
    const properties = response.content['application/json'].schema.properties;
    if (method === 'GET') {
      expect(properties.users.items.properties.active.type).toBe('boolean');
    } else {
      expect(properties.result.properties.active.const).toBe(method === 'POST');
      expect(properties.result.properties.status.enum).toEqual(method === 'POST' ? ['GRANTED', 'ALREADY_GRANTED'] : ['REVOKED', 'ALREADY_REVOKED']);
    }
  }
});

test('D2f: huit contrats custody, transport et detach, avec statuts distincts', () => {
  const block = source.split('  // D2f: custody, transport rates and detach.\n')[1].split('\n  // End D2f.')[0];
  const entries = block.split('\n');
  expect(entries).toHaveLength(8);
  for (const line of entries) {
    const [, key, json] = line.match(/^  "([^"]+)": (.*),$/);
    const [method, url] = key.split(' ');
    const expected = JSON.parse(json);
    const actual = contract.paths[url][method.toLowerCase()].responses;
    for (const [status, response] of Object.entries(expected)) expect(actual[status]).toEqual(response);
    if (!expected['200']) expect(actual['200']).toBeUndefined();
  }
  const rates = contract.paths['/api/admin/markets/{marketCode}/transport-sale-rates/{rateKey}'].put.responses;
  expect(rates['200'].content['application/json'].schema.properties.changed.const).toBe(false);
  expect(rates['201'].content['application/json'].schema.properties.changed.const).toBe(true);
});

test('D2g: cinq réponses attestations, preuve visuelle et réconciliation', () => {
  const block = source.split('  // D2g: delivery attestations, visual proof, document reconciliation.\n').pop().split('\n  // End D2g.')[0];
  const entries = block.split('\n');
  expect(entries).toHaveLength(5);
  for (const line of entries) {
    const [, key, json] = line.match(/^  "([^"]+)": (.*),$/);
    const [method, url] = key.split(' ');
    const expected = JSON.parse(json);
    const actual = contract.paths[url][method.toLowerCase()].responses;
    for (const [status, response] of Object.entries(expected)) expect(actual[status]).toEqual(response);
    if (!expected['200']) expect(actual['200']).toBeUndefined();
  }
  expect(contract.paths['/api/admin/catalog/approval-queue/{id}/visual-fr-proof'].get.responses['200'].content['application/json'].schema.properties.publication_performed.const).toBe(false);
});

test('D2h: garde espèces et réseau relais, cinq réponses explicites', () => {
  const block = source.split('  // D2h: cash custody and relay network.\n').pop().split('\n  // End D2h.')[0];
  const entries = block.split('\n');
  expect(entries).toHaveLength(5);
  for (const line of entries) {
    const [, key, json] = line.match(/^  "([^"]+)": (.*),$/);
    const [method, url] = key.split(' ');
    const expected = JSON.parse(json);
    const actual = contract.paths[url][method.toLowerCase()].responses;
    for (const [status, response] of Object.entries(expected)) expect(actual[status]).toEqual(response);
    if (!expected['200']) expect(actual['200']).toBeUndefined();
  }
  const base = '/api/market-delegation/markets/{marketCode}';
  expect(contract.paths[base + '/cash-custody/destinations'].post.responses['201'].content['application/json'].schema.properties.destination.properties.status.const).toBe('PROPOSED');
  expect(contract.paths[base + '/network/relais/{relaisId}/agents'].post.responses['200'].content['application/json'].schema.properties.status.enum).toEqual(['assigned', 'already']);
});

test('D2i: manual costing and simulation scope distinguish replay from creation', () => {
  const block = source.split('  // D2i: manual costing and simulation scope.\n').pop().split('\n  // End D2i.')[0];
  const entries = block.split('\n');
  expect(entries).toHaveLength(3);
  for (const line of entries) {
    const [, key, json] = line.match(/^  "([^"]+)": (.*),$/);
    const [method, url] = key.split(' ');
    const expected = JSON.parse(json);
    const actual = contract.paths[url][method.toLowerCase()].responses;
    for (const [status, response] of Object.entries(expected)) expect(actual[status]).toEqual(response);
    expect(actual['200'].content['application/json'].schema.properties.already.const).toBe(true);
    expect(actual['201'].content['application/json'].schema.properties.ok.const).toBe(true);
  }
});

test('D2j: structure charges and sourcing classification preserve distinct outcomes', () => {
  const block = source.split('  // D2j: structure charges and sourcing classification.\n').pop().split('\n  // End D2j.')[0];
  const entries = block.split('\n');
  expect(entries).toHaveLength(4);
  for (const line of entries) {
    const [, key, json] = line.match(/^  "([^"]+)": (.*),$/);
    const [method, url] = key.split(' ');
    const expected = JSON.parse(json);
    const actual = contract.paths[url][method.toLowerCase()].responses;
    for (const [status, response] of Object.entries(expected)) expect(actual[status]).toEqual(response);
    if (!expected['200']) expect(actual['200']).toBeUndefined();
  }
  const base = '/api/admin/workspaces/sourcing/candidates/{candidateRef}';
  const outcomes = contract.paths[base + '/confirm-boutique-category'].post.responses['200'].content['application/json'].schema.properties.result.oneOf;
  expect(outcomes.map(x => x.properties.draft_created.const)).toEqual([true, false]);
  expect(contract.paths[base + '/resolve-category'].post.responses['200'].content['application/json'].schema.properties.result.properties.scan.properties.economics.properties.market_price_decided.const).toBe(false);
});

test('D2k: margin projections, Golden evidence and local receipts preserve proof boundaries', () => {
  const block = source.split('  // D2k: margin projections, Golden evidence and local receipts.\n').pop().split('\n  // End D2k.')[0];
  const entries = block.split('\n');
  expect(entries).toHaveLength(5);
  for (const line of entries) {
    const [, key, json] = line.match(/^  "([^"]+)": (.*),$/);
    const [method, url] = key.split(' ');
    const actual = contract.paths[url][method.toLowerCase()].responses;
    for (const [status, response] of Object.entries(JSON.parse(json))) expect(actual[status]).toEqual(response);
  }
  const upstream = contract.paths['/api/admin/entities/golden-upstream'].get.responses['200'].content['application/json'].schema;
  expect(upstream.properties.dossier.properties.complete.const).toBe(false);
  const receipt = contract.paths['/api/markets/{marketCode}/local-stock/receipts'].post.responses;
  expect(receipt['200'].content['application/json'].schema.properties.replayed.const).toBe(true);
  expect(receipt['201'].content['application/json'].schema.properties.replayed.const).toBe(false);
  expect(receipt['200'].content['application/json'].schema.properties.stock).toBeUndefined();
});

test('D2l: purchasing authorizations and reconciliation preserve replay and creation', () => {
  const block = source.split('  // D2l: purchasing authorizations and reconciliation.\n').pop().split('\n  // End D2l.')[0];
  const entries = block.split('\n');
  expect(entries).toHaveLength(7);
  for (const line of entries) {
    const [, key, json] = line.match(/^  "([^"]+)": (.*),$/);
    const [method, url] = key.split(' ');
    const actual = contract.paths[url][method.toLowerCase()].responses;
    for (const [status, response] of Object.entries(JSON.parse(json))) expect(actual[status]).toEqual(response);
    if (actual['201']) {
      expect(actual['200'].content['application/json'].schema.properties.idempotent_replay.const).toBe(true);
      expect(actual['201'].content['application/json'].schema.properties.idempotent_replay).toBeUndefined();
    }
  }
});

test('D2m: international shipment and customs actions preserve statuses and evidence boundaries', () => {
  const block = source.split('  // D2m: international shipment and customs actions.\n').pop().split('\n  // End D2m.')[0];
  const entries = block.split('\n');
  expect(entries).toHaveLength(11);
  for (const line of entries) {
    const [, key, json] = line.match(/^  "([^"]+)": (.*),$/);
    const [method, url] = key.split(' ');
    const expected = JSON.parse(json);
    const actual = contract.paths[url][method.toLowerCase()].responses;
    for (const [status, response] of Object.entries(expected)) expect(actual[status]).toEqual(response);
    if (!expected['200']) expect(actual['200']).toBeUndefined();
  }
  const base = '/api/admin/workspaces/shipping-customs/market/{marketCode}/international/{reference}';
  const costs = contract.paths[base + '/costs'].post.responses['201'].content['application/json'].schema.properties.result;
  expect(costs.properties.idempotent.type).toBe('boolean');
  const reconciliation = contract.paths[base + '/reconcile-costs'].post.responses['200'].content['application/json'].schema.properties.result;
  expect(reconciliation.properties.allocation_rows.const).toBe(0);
  expect(reconciliation.properties.freight_kmf.type).toEqual(['string', 'null']);
});

test('D2n-o: catalogue and physical projections preserve response contracts', () => {
  const block = source.split('  // D2n-o: catalogue and physical projections.\n').pop().split('\n  // End D2n-o.')[0];
  const entries = block.split('\n');
  expect(entries).toHaveLength(18);
  for (const line of entries) {
    const [, key, json] = line.match(/^  "([^"]+)": (.*),$/);
    const [method, url] = key.split(' ');
    const expected = JSON.parse(json);
    const actual = contract.paths[url][method.toLowerCase()].responses;
    for (const [status, response] of Object.entries(expected)) expect(actual[status]).toEqual(response);
    if (!expected['200']) expect(actual['200']).toBeUndefined();
  }
  const base = '/api/admin/workspaces/catalog';
  const classification = contract.paths[base + '/products/{productRef}/classify'].post.responses['200'].content['application/json'].schema.properties.result;
  expect(classification.properties.approved.const).toBe(false);
  expect(classification.properties.market_exposure_changed.const).toBe(false);
  const relay = '/api/admin/workspaces/operations/market/{marketCode}/relay-shipments';
  expect(contract.paths[relay + '/{reference}/receive'].post.responses['200']).toBeUndefined();
});

test('D2p-q: refund contracts and retired bag writes preserve status boundaries', () => {
  const block = source.split('  // D2p-q: refund contracts and retired bag writes.\n').pop().split('\n  // End D2p-q.')[0];
  const entries = block.split('\n');
  expect(entries).toHaveLength(20);
  for (const line of entries) {
    const [, key, json] = line.match(/^  "([^"]+)": (.*),$/);
    const [method, url] = key.split(' ');
    const expected = JSON.parse(json);
    const actual = contract.paths[url][method.toLowerCase()].responses;
    for (const [status, response] of Object.entries(expected)) expect(actual[status]).toEqual(response);
    if (!expected['200']) expect(actual['200']).toBeUndefined();
  }
  const base = '/api/admin/workspaces/operations/market/{marketCode}';
  for (const suffix of ['/bags', '/bags/{unitId}/deposit', '/bags/{unitId}/close', '/boxes/{unitId}/bags']) {
    const responses = contract.paths[base + suffix].post.responses;
    expect(responses['410'].content['application/json'].schema.properties.code.const).toBe('HUB_CUSTOMER_BAG_RETIRED');
    expect(responses['200']).toBeUndefined();
  }
  const refund = contract.paths['/api/admin/orders/{id}/items/{itemId}/refund-reservations/{reservationId}/execute'].post.responses;
  expect(refund['202'].content['application/json'].schema.oneOf[1].properties.paid.type).toBe('null');
});

test('D2r-s: final response contracts preserve status and read-only boundaries', () => {
  const block = source.split('  // D2r-s: final response contracts.\n').pop().split('\n  // End D2r-s.')[0];
  const entries = block.split('\n');
  expect(entries).toHaveLength(22);
  for (const line of entries) {
    const [, key, json] = line.match(/^  "([^"]+)": (.*),$/);
    const [method, url] = key.split(' ');
    const expected = JSON.parse(json);
    const actual = contract.paths[url][method.toLowerCase()].responses;
    for (const [status, response] of Object.entries(expected)) expect(actual[status]).toEqual(response);
    if (!expected['200']) expect(actual['200']).toBeUndefined();
  }
  expect(contract['x-contract-debt'].unknown_responses).toBe(0);
  const retired = contract.paths['/api/hub-dash/parcels/{id}/reassign-item'].post.responses;
  expect(retired['410'].content['application/json'].schema.properties.code.const).toBe('HUB_LEGACY_WRITER_CLOSED');
  const scan = contract.paths['/api/scan-terminal'].post.responses;
  expect(scan['201'].content['application/json'].schema.properties.result.properties.confirmed.const).toBe(true);
  const pricing = contract.paths['/api/admin/workspaces/pricing/market/{marketCode}/products/{productRef}/forecast-preview'].post.responses['200'];
  expect(pricing.content['application/json'].schema.properties.writes.const).toBe(false);
});

test('routes V44 #5858 : présentes au contrat, statuts distincts, compteur égal aux inconnues écrites', () => {
  const at = (route, method) => contract.paths[route][method];
  const keys = (operation, status) => Object.keys(operation.responses[status].content['application/json'].schema.properties);
  const pricing = '/api/admin/workspaces/pricing/market/{marketCode}';
  expect(keys(at(pricing + '/eco-journey', 'get'), '200')).toEqual(['market_code', 'steps', 'progress', 'next_action', 'availability', 'cost_centers', 'activation_control', 'evidence']);
  expect(keys(at(pricing + '/eco-validations', 'post'), '201')).toEqual(['ok', 'action', 'result']);
  expect(at(pricing + '/eco-validations', 'post').responses['200']).toBeUndefined();
  expect(keys(at('/api/admin/workspaces/sourcing/candidate-registry', 'get'), '200')).toEqual(['scope', 'state', 'offset', 'limit', 'has_more', 'candidates']);
  const offers = at('/api/market-delegation/markets/{marketCode}/local-offer/physical-offers', 'post');
  expect(keys(offers, '200')).toEqual(keys(offers, '201'));
  expect(at('/api/admin/users/{id}/catalog-access', 'post')['x-route-file']).toBe('routes/admin/users.js');
  const written = Object.values(contract.paths).flatMap(item => Object.values(item)).filter(operation =>
    Object.values(operation.responses || {}).some(r => r.content?.['application/json']?.schema?.['x-contract-status'] === 'UNKNOWN')).length;
  expect(contract['x-contract-debt'].unknown_responses).toBe(written);
});
