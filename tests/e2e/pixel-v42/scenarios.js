/**
 * @brief Inventaire exécutable écran x rôle x état : chemin de clics maquette et état de l'application (voir INVENTAIRE.md).
 * Chaque scénario : maq(page) amène la maquette dans l'état ; app(page) amène l'application dans le même état (null = pas de chemin).
 */
'use strict';
const clickCard = id => async page => { await page.locator(`[data-hub-po-v8-card="${id}"]`).click({ timeout: 8000 }); };
// Le serveur ne projette pas « bilan physique soldé » (aucun producteur) : ces PO restent dans le tableau (réalité), la maquette les retire.
const clickArchived = id => async page => { await page.getByRole('button', { name: 'Historique PO' }).click({ timeout: 8000 }); await clickCard(id)(page); };
const clickText = (sel, text) => async page => { await page.locator(sel, { hasText: text }).first().click(); };

const HUB = [];
const pos = [
  ['po-engagement', 'CM-PO-0143'], ['po-confirmation', 'CG-PO-027B'], ['po-reception-km0142', 'KM-PO-0142'], ['po-reception-km0090', 'KM-PO-0090'],
  ['po-reception-cm0088', 'CM-PO-0088'], ['po-reception-km0091', 'KM-PO-0091'],
];
for (const role of ['direction', 'agent']) {
  const m = role === 'direction' ? 'direction' : 'amina', r = role === 'direction' ? 'admin' : 'agent_hub';
  HUB.push({ id: `${role}/tableau`, role: r, actor: m, maq: async () => {}, app: async () => {} });
  for (const [sid, id, archived] of pos) HUB.push({ id: `${role}/${sid}`, role: r, actor: m, maq: p => p.evaluate(x => open(x), id), app: archived ? clickArchived(id) : clickCard(id) });
  HUB.push({ id: `${role}/arrivage-groupe`, role: r, actor: m, maq: p => p.evaluate(() => open('delivery:LIV-NOV-2408')), app: clickText('.kmc-hub-po-v8-card, button', 'LIV-NOV-2408') });
  HUB.push({ id: `${role}/atelier-multi-kombox`, role: r, actor: m, maq: p => p.evaluate(() => open('pack:all')), app: p => p.locator('[data-hub-multi-kombox]').click() });
  HUB.push({ id: `${role}/constitution-depart`, role: r, actor: m, maq: p => p.evaluate(() => open('pack:KM|AJ01|SEA')), app: clickText('button', 'KM · AJ01 · M') });
  HUB.push({ id: `${role}/exceptions`, role: r, actor: m, maq: p => p.evaluate(() => setView('exceptions')), app: clickText('button', 'Exceptions') });
  HUB.push({ id: `${role}/historique-po`, role: r, actor: m, maq: p => p.evaluate(() => setView('archive')), app: clickText('button', 'Historique PO') });
}
HUB.push({ id: 'direction/gestion', role: 'admin', actor: 'direction', maq: p => p.evaluate(() => setView('management')), app: p => p.locator('[data-hub-v8-manage]').click() });
HUB.push({ id: 'agent/scanner-actif', role: 'agent_hub', actor: 'amina', maq: p => p.locator('#app').getByText('Activer le scanner').first().click(), app: p => p.locator('[data-hub-scanner] [data-hub-scanner-toggle]').first().click() });
HUB.push({ id: 'relais/reception-tri', mount: 'relay', role: 'agent_relais', actor: 'relay', maq: async () => {}, app: async () => {} });
HUB.push({ id: 'relais/remise-client', mount: 'relay', query: '&tab=handover', role: 'agent_relais', actor: 'relay', maq: p => p.locator('#app').getByText(/^Remise client/).first().click(), app: async () => {} });
HUB.push({ id: 'relais/scanner-actif', mount: 'relay', role: 'agent_relais', actor: 'relay', maq: p => p.locator('#app').getByText('Activer le scanner').first().click(), app: p => p.locator('[data-hub-scanner] [data-hub-scanner-toggle]').first().click() });
HUB.push({ id: 'transitaire/tableau', mount: 'transit', role: 'agent_transitaire', actor: 'transit', maq: async () => {}, app: async () => {} });
HUB.push({ id: 'transitaire/scanner-actif', mount: 'transit', role: 'agent_transitaire', actor: 'transit', maq: p => p.locator('#app').getByText('Activer le scanner').first().click(), app: p => p.locator('[data-hub-scanner] [data-hub-scanner-toggle]').first().click() });
// États avancés : fixture S muté (etats-avances.js) ; l'app reçoit la projection correspondante.
const ADV = [
  ['direction/expedition-kombox-scellee', 'admin', 'direction', 'kombox-scellee', 'hub'],
  ['direction/expedition-confiee', 'admin', 'direction', 'expedition-confiee', 'hub'],
  ['direction/relais-recu', 'admin', 'direction', 'relais-arrivee', 'hub'],
  ['direction/exceptions-ouvertes', 'admin', 'direction', 'exception-ouverte', 'hub', p => p.evaluate(() => setView('exceptions')), clickText('button', 'Exceptions')],
  ['direction/po-anomalie', 'admin', 'direction', 'exception-ouverte', 'hub', p => p.evaluate(() => open('KM-PO-0090')), clickCard('KM-PO-0090')],
  ['relais/kombox-arrivee', 'agent_relais', 'relay', 'relais-arrivee', 'relay'],
  ['relais/remise-client-prete', 'agent_relais', 'relay', 'relais-remise', 'relay', async () => {}, async () => {}, '&tab=handover'],
  ['transitaire/expedition-confiee', 'agent_transitaire', 'transit', 'expedition-confiee', 'transit'],
  ['transitaire/expedition-acceptee', 'agent_transitaire', 'transit', 'expedition-acceptee', 'transit'],
];
for (const [id, role, actor, etat, mount, maq, app, query] of ADV) HUB.push({ id, role, actor, etat, mount, query, maq: maq || (async () => {}), app: app || (async () => {}) });
module.exports = { SCENARIOS: HUB };
