'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */

const client360 = require('../../public/dashboards/canonical/js/client-360.js');

function node() {
  return {
    className: '',
    children: [],
    textContent: '',
    appendChild(child) { this.children.push(child); return child; },
    replaceChildren(...children) { this.children = children; },
    setAttribute: jest.fn(),
    addEventListener: jest.fn(),
  };
}

function ui() {
  return {
    UIState: { render: jest.fn() },
    Section: { create: jest.fn(() => ({ element: node(), slot: node() })) },
    DataTable: { render: jest.fn() },
    MetricStrip: { render: jest.fn() },
    AlertPanel: { render: jest.fn() },
  };
}

function payload() {
  return {
    client: {
      name: 'Amina', phone: '+2691234567', email: 'amina@example.test', country: 'KM',
      first_order_at: '2026-06-01T10:00:00Z', last_order_at: '2026-08-20T10:00:00Z', days_since_last_order: 5,
    },
    scope: { mode: 'market', markets: [{ code: 'KM', name: 'Comores', currency: 'KMF' }] },
    summary: { orders_valid: 2, markets: 1, shared_lists: 0, notifications: 0 },
    finance: { ltv_kmf: 150000, average_basket_kmf: 75000, paid_orders: 2, unpaid_orders: 0 },
    orders: [], top_products: [], shared_lists: [], notifications: [], timeline: [],
    security: { visibility: 'restricted' },
  };
}

test('phoneFromPath ne reconnaît que le détail Client 360', () => {
  expect(client360.phoneFromPath('/admin/clients/%2B2691234567')).toBe('+2691234567');
  expect(client360.phoneFromPath('/admin/clients')).toBeNull();
  expect(client360.phoneFromPath('/admin/orders/CMD-1')).toBeNull();
});

test('metricItems ne fait que formatter les valeurs serveur', () => {
  const metrics = client360.metricItems(payload());

  expect(metrics.map(row => row.key)).toEqual(['orders', 'ltv', 'basket', 'silence', 'markets']);
  expect(metrics.find(row => row.key === 'ltv').value).toContain('150');
  expect(metrics.some(row => /passkey|sécurité/i.test(row.label))).toBe(false);
});

function globalContext() {
  return { access: { mode: 'global', allowedMarkets: [], defaultMarket: null, capabilities: [] } };
}

function marketContext(code) {
  return { access: { mode: 'market', allowedMarkets: [code], defaultMarket: code, capabilities: ['client.read'] } };
}

function contract(expectedMode, expectedMarket) {
  return {
    resolveMarketView: jest.fn(() => (expectedMode === 'global'
      ? { mode: 'global', marketCode: null }
      : { mode: 'market', marketCode: expectedMarket })),
  };
}

test('mount admin global charge l’endpoint Entity 360 dérivé du téléphone URL', async () => {
  const root = node();
  const fakeUi = ui();
  const document = { createElement: jest.fn(() => node()) };
  const fetchFn = jest.fn(async url => ({
    ok: true,
    status: 200,
    json: async () => payload(),
    url,
  }));

  const result = await client360.mount({
    root,
    document,
    ui: fakeUi,
    fetch: fetchFn,
    pathname: '/admin/clients/%2B2691234567',
    adminContext: globalContext(),
    contextContract: contract('global'),
  });

  expect(result.endpoint).toBe('/api/admin/entities/clients/%2B2691234567');
  expect(fetchFn).toHaveBeenCalledWith(
    '/api/admin/entities/clients/%2B2691234567',
    expect.objectContaining({ method: 'GET', credentials: 'include' })
  );
  expect(fakeUi.MetricStrip.render).toHaveBeenCalled();
});

test('mount market_operator charge l’endpoint DELEGATION scopé à son marché', async () => {
  const root = node();
  const fakeUi = ui();
  const document = { createElement: jest.fn(() => node()) };
  const fetchFn = jest.fn(async url => ({
    ok: true,
    status: 200,
    json: async () => payload(),
    url,
  }));

  const result = await client360.mount({
    root,
    document,
    ui: fakeUi,
    fetch: fetchFn,
    pathname: '/admin/clients/%2B2691234567',
    adminContext: marketContext('KM'),
    contextContract: contract('market', 'KM'),
  });

  expect(result.endpoint).toBe('/api/market-delegation/markets/KM/clients/%2B2691234567');
  expect(fetchFn).toHaveBeenCalledWith(
    '/api/market-delegation/markets/KM/clients/%2B2691234567',
    expect.objectContaining({ method: 'GET', credentials: 'include' })
  );
});

test('mount sans contextContract refuse plutôt que de fabriquer un endpoint par défaut', async () => {
  const root = node();
  const fakeUi = ui();
  const document = { createElement: jest.fn(() => node()) };
  const fetchFn = jest.fn();

  await expect(client360.mount({
    root,
    document,
    ui: fakeUi,
    fetch: fetchFn,
    pathname: '/admin/clients/%2B2691234567',
    adminContext: globalContext(),
  })).rejects.toThrow('canonical_client_360_admin_context_contract_missing');
  expect(fetchFn).not.toHaveBeenCalled();
});


test('L12a : Client 360 masque les coordonnées jusqu’à une action explicite', () => {
  const root = node();
  const fakeUi = ui();
  const document = { createElement: jest.fn(() => node()) };
  expect(client360.maskPhone('+2691234567')).toBe('•••• 4567');
  expect(client360.maskEmail('amina@example.test')).toBe('•••@example.test');
  client360.renderPayload(root, fakeUi, document, payload());
  const identityRows = fakeUi.DataTable.render.mock.calls[0][1].rows;
  expect(identityRows).toContainEqual({ champ: 'Téléphone', valeur: '•••• 4567' });
  expect(identityRows).toContainEqual({ champ: 'Email', valeur: '•••@example.test' });
  const firstHeader = root.children[0];
  const reveal = firstHeader.children.find(child => child.textContent === 'Afficher les coordonnées');
  expect(reveal).toBeDefined();
  expect(reveal.addEventListener).toHaveBeenCalledWith('click', expect.any(Function));
  fakeUi.DataTable.render.mockClear();
  reveal.addEventListener.mock.calls.find(([event]) => event === 'click')[1]();
  const revealedRows = fakeUi.DataTable.render.mock.calls[0][1].rows;
  expect(revealedRows).toContainEqual({ champ: 'Téléphone', valeur: '+2691234567' });
  expect(revealedRows).toContainEqual({ champ: 'Email', valeur: 'amina@example.test' });
});

test('L2 : Client 360 signale la vue recette dans le source', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '../../public/dashboards/canonical/js/client-360.js'), 'utf8');
  expect(src).toContain('kmc-recette-banner');
});

test('L6 : l’en-tête client-360 ne porte pas de lien « ← » concurrent du retour du shell', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '../../public/dashboards/canonical/js/client-360.js'), 'utf8');
  expect(src).not.toMatch(/'← (Opérations|Commerce)'/);
});

test('Client 360 : la préférence « KMF » enregistrée se lit « Monnaie locale »', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '../../public/dashboards/canonical/js/client-360.js'), 'utf8');
  expect(src).toContain("account.currency_pref === 'KMF' ? 'Monnaie locale' : account.currency_pref");
});
