'use strict';
/** Harnais commun des tests de démarrage V43 (eco-boot, finance-boot) : exécute le script de démarrage sur un DOM simulé. */
const fs = require('fs');
const path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '../../public/dashboards/v43/', f), 'utf8');
const el = () => {
  let html = '';
  const node = {
    dataset: {}, children: [], addEventListener: jest.fn(), setAttribute() {},
    get innerHTML() { return html; },
    set innerHTML(value) { html = value; this.children.length = 0; },
    querySelector: () => null,
    append(...children) { this.children.push(...children); },
    contains(child) { return this.children.includes(child); },
  };
  return node;
};

async function boot(file, { adapterKey, adapter, viewsKey, views, ids, standalone = false, extra = {} }) {
  const nodes = Object.fromEntries(ids.map(i => [i, el()]));
  const main = el();
  const document = { querySelector: () => main, getElementById: id => nodes[id] || main, createElement: el, addEventListener: jest.fn() };
  const parent = { postMessage: jest.fn() };
  const window = { [adapterKey]: adapter, [viewsKey]: views, parent, addEventListener: jest.fn(), ...extra };
  const fetch = jest.fn(async () => ({ ok: true, json: async () => ({}) }));
  if (standalone) window.parent = window;
  new Function('window', 'document', 'fetch', 'console', 'location', read(file))(window, document, fetch, { error() {} }, { origin: 'http://x' });
  await new Promise(r => setImmediate(r));
  return { main, nodes, parent, document, fetch, views, window };
}
const ecoCfg = (load, views = { render: jest.fn() }) => ({ adapterKey: 'V43EcoAdapter', adapter: { load, loadBilling: async () => ({}) }, viewsKey: 'V43EcoViews', views, ids: ['scope', 'period'] });
const finCfg = (load, views = { render: jest.fn() }) => ({ adapterKey: 'V43FinanceAdapter', adapter: { load, loadTab: async s => s }, viewsKey: 'V43FinanceViews', views, ids: [] });

const opsCfg = (load, views = { render: jest.fn() }) => ({ adapterKey: 'V43OpsAdapter', adapter: { load, loadDrill: async s => s }, viewsKey: 'V43OpsViews', views, ids: [] });

const shippingCfg = (load, views = { render: jest.fn() }) => ({ adapterKey: 'V43ShippingAdapter', adapter: { load }, viewsKey: 'V43ShippingViews', views, ids: [] });

const pilotCfg = (load, views = { render: jest.fn() }) => ({ adapterKey: 'V43PilotAdapter', adapter: { load }, viewsKey: 'V43PilotViews', views, ids: [] });
const commerceCfg = (load, views = { render: jest.fn() }) => ({ adapterKey: 'V43CommerceAdapter', adapter: { load }, viewsKey: 'V43CommerceViews', views, ids: [] });

const actionCfg = (load, views = { render: jest.fn() }) => ({ adapterKey: 'V43ActionAdapter', adapter: { load }, viewsKey: 'V43ActionViews', views, ids: [] });

module.exports = { boot, actionCfg, ecoCfg, finCfg, opsCfg, shippingCfg, pilotCfg, commerceCfg };
