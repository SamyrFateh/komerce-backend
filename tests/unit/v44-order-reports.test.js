'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const ui = require('../../public/dashboards/v44/bridge/order-reports.js');
// Document minimal : juste ce que le panneau utilise.
class El {
  constructor(tag, doc) { Object.assign(this, { tag, ownerDocument: doc, kids: [], on: {}, dataset: {}, own: '', hidden: false, value: '', className: '', classList: { add: c => { this.className = (this.className + ' ' + c).trim(); } } }); }
  get textContent() { return this.own + this.kids.map(k => k.textContent).join(''); }
  set textContent(v) { this.own = v; this.kids = []; }
  get childElementCount() { return this.kids.length; }
  append(...kids) { for (const k of kids) { k.parent = this; this.kids.push(k); if (this.tag === 'select' && !this.value) this.value = k.value; } }
  replaceChildren(...kids) { this.own = ''; this.kids = []; this.append(...kids); }
  remove() { if (this.parent) this.parent.kids = this.parent.kids.filter(k => k !== this); }
  setAttribute() {}
  addEventListener(name, run) { this.on[name] = run; }
  fire(name) { return this.on[name]?.({ preventDefault() {} }); }
  click() { return this.fire('click'); }
  all(test) { return this.kids.flatMap(k => [...(test(k) ? [k] : []), ...k.all(test)]); }
  tags(...names) { return this.all(k => names.includes(k.tag)); }
  cls(name) { return this.all(k => k.className.split(' ').includes(name))[0]; }
}
function page() { const d = {}; d.head = new El('head', d); d.body = new El('body', d); d.createElement = tag => new El(tag, d); d.getElementById = id => d.head.all(k => k.id === id)[0] || null; return d; }
const row = (x = {}) => ({ id: 'a', order_id: 'o', reference: 'KM-1', type: 'retard', label: 'Retard', description: 'Carton bloqué', urgent: false, status: 'open', handler: 'market', handler_label: 'Responsable du marché', relais_name: 'Port', reporter_name: 'Fatima', taken_by_name: null, created_at: new Date().toISOString(), due_at: '2027-01-04T10:00:00Z', late: false, contact_count: 0, can: {}, ...x });
const tick = () => new Promise(r => setTimeout(r, 0));
let doc, host, rows, sent, answer;
beforeEach(() => {
  doc = page(); host = doc.createElement('section'); doc.body.append(host); rows = []; sent = []; answer = null;
});
const fetch = async (url, options = {}) => {
  if (options.method === 'POST') { sent.push([url, JSON.parse(options.body)]); if (answer) return { ok: false, status: 400, json: async () => answer }; return { ok: true, json: async () => ({ url: 'https://wa.me/1' }) }; }
  sent.push(url); if (answer) return { ok: false, status: answer.status, json: async () => answer }; return { ok: true, json: async () => ({ reports: rows }) };
};
const button = text => doc.body.tags('button').find(b => b.textContent.startsWith(text));
const submit = async () => { doc.body.tags('form')[0].fire('submit'); await tick(); await tick(); };

test('rien à suivre ou accès refusé : le panneau reste caché ; une panne se dit', async () => {
  await ui.mount(host, { fetch, market: 'KM' }).ready;
  expect([host.hidden, sent]).toEqual([true, ['/api/order-reports/?market=KM']]);
  answer = { status: 403 }; await ui.mount(host, { fetch }).ready; expect(host.hidden).toBe(true);
  answer = { status: 500, error: 'Panne' }; await ui.mount(host, { fetch }).ready; expect(host.textContent).toContain('indisponibles. Panne');
  await ui.mount(host, { fetch: async () => { throw Error(); } }).ready; expect(host.textContent).toContain('Pas de connexion');
});

test('seuls les gestes permis par le serveur s’affichent, et chacun part au bon endroit', async () => {
  rows = [row({ late: true, can: { take: true, assign: true, resolve: true } })];
  await ui.mount(host, { fetch }).ready;
  expect(host.tags('h2')[0].textContent).toBe('Signalements (1) · 1 en retard');
  expect(host.tags('button').map(b => b.textContent)).toEqual(['Je m’en occupe', 'C’est réglé', 'Confier à…']);
  button('Je m’en').click(); await tick(); await tick();
  button('Confier').click(); expect(doc.body.tags('option').map(o => o.value)).toEqual(['hub', 'relay']); await submit();
  expect(doc.body.tags('dialog')).toEqual([]);
  button('C’est').click(); answer = { error: 'Dites comment le problème a été réglé.' }; await submit();
  expect(doc.body.tags('dialog')[0].cls('v44-report-error').textContent).toBe('Dites comment le problème a été réglé.');
  button('Annuler').click(); expect(doc.body.tags('dialog')).toEqual([]);
  expect(sent.filter(Array.isArray)).toEqual([['/api/order-reports/a/take', {}], ['/api/order-reports/a/assign', { handler: 'hub' }], ['/api/order-reports/a/resolve', { note: '' }]]);
  button('Je m’en').click(); await tick(); await tick(); expect(host.cls('v44-report-error').textContent).toContain('réglé');
});

test('client pas encore venu : WhatsApp ou appel, le lien vient du serveur', async () => {
  const opened = []; rows = [row({ type: 'client_absent', label: 'Client pas encore venu', description: null, due_at: null, can: { contact: true } })];
  await ui.mount(host, { fetch, open: url => opened.push(url) }).ready;
  button('WhatsApp').click(); await tick(); await tick(); await tick(); button('Appeler').click(); await tick(); await tick();
  expect(opened).toHaveLength(2); expect(sent.filter(Array.isArray).map(([, b]) => b.channel)).toEqual(['whatsapp', 'call']);
});

test('signaler : « pas encore venu » seulement si la commande attend au relais', async () => {
  let done = 0; const order = { id: 'o', reference: 'KM-1', status: 'preparation' };
  ui.report({ order, doc, fetch }); expect(doc.body.tags('option').map(o => o.value)).not.toContain('client_absent'); button('Annuler').click();
  ui.report({ order: { ...order, status: 'available' }, doc, fetch, done: () => { done++; } });
  const select = doc.body.tags('select')[0], urgent = doc.body.cls('check'); expect(urgent.hidden).toBe(true);
  select.value = 'retard'; select.fire('change'); expect(urgent.hidden).toBe(false);
  urgent.tags('input')[0].checked = true; doc.body.tags('textarea')[0].value = 'Bloqué'; await submit();
  expect([done, sent]).toEqual([1, [['/api/order-reports/', { order_id: 'o', type: 'retard', description: 'Bloqué', urgent: true }]]]);
});

test('commande prête : on dit ce qui est prouvé, jamais plus', () => {
  const at = '2027-01-02T10:00:00Z', say = (state, channel = 'whatsapp') => ui.readyText({ state, channel, at });
  expect(ui.readyText(null)).toMatch(/^Rien ne prouve .* appelez-le\.$/);
  expect(say('seen', 'app')).toMatch(/a vu .* dans l’application le /);
  expect(say('received')).toMatch(/reçu .* pas encore lu/);
  expect(say('failed')).toMatch(/pas arrivé .* appelez le client/);
  expect(say('sent')).toMatch(/réception non confirmée/);
  expect(say('waiting', 'app')).toMatch(/pas encore ouvert/);
  expect(say('autre')).toBe('');
});
test('situation et ancienneté en clair', () => {
  expect(ui.situation(row())).toMatch(/^À prendre en charge : Responsable du marché · À régler avant le 04\/01/);
  expect(ui.situation(row({ taken_by_name: 'Omar', late: true }))).toMatch(/^Omar s’en occupe \(Responsable du marché\) · En retard, prévu le /);
  expect(ui.situation(row({ type: 'client_absent', contact_count: 2, last_contact_at: '2027-01-02T10:00:00Z' }))).toMatch(/^Relancé 2 fois/);
  const now = Date.parse('2027-01-10T00:00:00Z'); expect([0, 1, 3].map(n => ui.since(now - n * 864e5, now))).toEqual(['aujourd’hui', 'depuis hier', 'depuis 3 jours']);
});
