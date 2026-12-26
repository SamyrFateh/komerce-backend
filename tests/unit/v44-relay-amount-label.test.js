/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Montant à encaisser du poste relais V44 : devise réelle, jamais [object Object].
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const src = fs.readFileSync(path.join(__dirname, '../../public/dashboards/v44/bridge/relay.js'), 'utf8');
const sandbox = { window: {}, Intl };
vm.runInNewContext(src, sandbox);
const label = sandbox.window.KomerceV44RelayAmountLabel;

describe('V44 relais : montant à encaisser', () => {
  test('affiche le montant dans la devise réelle du marché, jamais [object Object]', () => {
    const out = label({ amount: 12500, currency: 'KMF' });
    expect(out.replace(/\s/g, ' ')).toBe('12 500 KMF');
    expect(label({ amount: 30, currency: 'EUR' })).toContain('EUR');
    expect(out).not.toContain('[object Object]');
  });
  test('montant absent = « Non disponible »', () => {
    expect(label(null)).toBe('Non disponible');
    expect(label({ amount: null, currency: 'KMF' })).toBe('Non disponible');
  });
  test('les trois points de rendu passent par le formateur', () => {
    expect(src).not.toMatch(/textContent = (order|selected)\.amount;/);
    expect(src).not.toMatch(/esc\(row\.amount\)/);
  });
  test('aucun rendu V44/V43 ne reçoit un objet montant brut (garde [object Object])', () => {
    const root = path.join(__dirname, '../..');
    const files = [
      ...fs.readdirSync(path.join(root, 'public/dashboards/v44/bridge')).filter(f => f.endsWith('.js')).map(f => 'public/dashboards/v44/bridge/' + f),
      ...fs.readdirSync(path.join(root, 'scripts/v43-front')).filter(f => f.endsWith('.js')).map(f => 'scripts/v43-front/' + f),
    ];
    const bad = /(textContent|innerHTML)\s*\+?=\s*[\w.$]+\.(amount|montant)\s*;|esc\(\s*[\w.$]+\.(amount|montant)\s*\)|\$\{\s*[\w.$]+\.(amount|montant)\s*\}/;
    const hits = files.filter(f => bad.test(fs.readFileSync(path.join(root, f), 'utf8')));
    expect(hits).toEqual([]);
  });
});

describe('V44 suivi par commande (#5795)',()=>{
 const facts=sandbox.window.KomerceV44RelayTrackingFacts;
 const status=sandbox.window.KomerceV44RelayTrackingStatus;
 test('une arrivée partielle ne devient jamais disponible intégralement',()=>{
  const order={status:'available',payment_status:'paid',items:[{quantity:2,ready:1,handed:0,received:1},{quantity:1,ready:0,handed:0,received:0}]};
  expect(facts(order)).toEqual({total:3,ready:1,handed:0,received:1});
  expect(status(order)).toBe('Disponibilité partielle');
 });
 test('aucune disponibilité sans preuve physique et aucune donnée absente inventée',()=>{
  expect(status({status:'available',items:[]})).toBe('Situation physique à vérifier');
  expect(facts({items:[{quantity:1,ready:null}]}).ready).toBeNull();
 });
});

describe('V44 comptoir unique : tâche issue du dossier opérationnel',()=>{
 const task=sandbox.window.KomerceV44RelayCounterTask;
 test('uniquement cash éligible ou remise payée et disponible dans le marché',()=>{
  expect(task({market:'KM',state:'pending',cashPending:true,paid:false,rail:'cash'},'KM')).toBe('cash');
  expect(task({market:'KM',state:'available',paid:true,facts:{ready:2}},'KM')).toBe('pickup');
  for(const order of [
    {market:'KM',cashPending:false,paid:false,rail:'cash'},
    {market:'KM',cashPending:true,paid:false,rail:'online'},
    {market:'CG',paid:true,facts:{ready:2}},
    {market:'KM',state:'cancelled',paid:true,facts:{ready:2}},
    {market:'KM',paid:true,facts:{ready:null}},
    {market:'KM',paid:true,facts:{ready:0}},
  ])expect(task(order,'KM')).toBeNull();
 });
});
