/**
 * @brief États avancés de la maquette (S muté) et projection en lectures API existantes. Aucune donnée inventée côté app :
 * ce qui n'est pas projetable reste absent (« Non disponible »).
 */
'use strict';
const AT = '2026-11-30T08:30:00.000Z', BY = 'Fixture V42';
const clone = o => JSON.parse(JSON.stringify(o));
const GROUP = 'KM|AJ01|SEA';
const sealed = s => {
  const b = s.boxes.find(x => x.id === 'KM-AJ01-M-001');
  b.state = 'sealed'; b.identified = true; b.weight = 2.5; b.verified = true; b.version = 3;
  return b;
};
const ETATS = {
  'kombox-scellee': s => { sealed(s); },
  'expedition-confiee': s => { const b = sealed(s); s.shipseq = 1; s.ships.push({ id: 'EXP-001', group: GROUP, provider: 'Atlas Transit', providerId: 'atlas-transit', state: 'handed' }); b.ship = 'EXP-001'; },
  'expedition-acceptee': s => {
    const b = sealed(s); s.shipseq = 1; b.ship = 'EXP-001';
    s.ships.push({ id: 'EXP-001', group: GROUP, provider: 'Atlas Transit', providerId: 'atlas-transit', state: 'accepted', carrierAccepted: { [b.id]: { at: AT, by: BY } }, carrierLoaded: { [b.id]: { at: AT, by: BY } } });
  },
  'relais-arrivee': s => {
    const b = sealed(s); s.shipseq = 1; b.ship = 'EXP-001'; b.state = 'departed'; b.arrival = { at: AT, by: BY };
    s.ships.push({ id: 'EXP-001', group: GROUP, provider: 'Atlas Transit', providerId: 'atlas-transit', state: 'accepted', carrierAccepted: { [b.id]: { at: AT, by: BY } }, carrierLoaded: { [b.id]: { at: AT, by: BY } }, carrierDeparted: { [b.id]: { at: AT, by: BY } } });
    s.units.filter(u => u.box === b.id).forEach(u => { u.state = 'dispatched'; });
  },
  'relais-remise': s => {
    ETATS['relais-arrivee'](s);
    const b = s.boxes.find(x => x.id === 'KM-AJ01-M-001'); b.relayReceipt = { at: AT, by: BY }; b.relayDone = true;
    s.units.filter(u => u.box === b.id).forEach(u => { u.relaySorted = true; });
    s.relayTab = 'pickup';
  },
  'exception-ouverte': s => {
    s.exseq = 1;
    s.exceptions.push({ id: 'EX-001', po: 'KM-PO-0090', line: s.pos.find(p => p.id === 'KM-PO-0090').lines[0].id, qty: 1, reason: 'Emballage endommagé', photo: '', state: 'todo', updated: AT, history: [{ by: BY, at: AT, body: 'Défaut signalé et article isolé.' }] });
    s.pos.find(p => p.id === 'KM-PO-0090').lines[0].bad = 1;
  },
};
function applyEtat(seed, etat) { const s = clone(seed); if (etat) ETATS[etat](s); return s; }
module.exports = { ETATS, applyEtat };
