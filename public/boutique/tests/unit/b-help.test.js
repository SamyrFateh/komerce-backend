/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @jest-environment jsdom
 */
'use strict';
import { state } from '../../js/b-store.js';
import { openHelp, setupHelp } from '../../js/b-help.js';

describe('Aide et informations', () => {
  beforeAll(() => {
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new Event('close')); };
    setupHelp();
  });
  beforeEach(() => { document.body.innerHTML = '<button data-help="relays">Relais</button><button id="d" data-help>Aide</button><i id="x"></i>'; state.relais = []; });

  test('« Trouver un relais » montre les relais du pays, sans interpréter leur nom', () => {
    state.relais = [
      { name: '<img src=x>', address: 'Akwa', zone: 'Akwa', phone: '+237 600' },
      { nom: 'Relais B' }, {},
    ];
    document.querySelector('[data-help="relays"]').click();
    const items = document.querySelectorAll('.k-help-relays li');
    expect(items[0].textContent).toBe('<img src=x>AkwaAppeler le +237 600');
    expect(items[0].querySelector('a').getAttribute('href')).toBe('tel:+237600');
    expect(items[1].textContent).toBe('Relais B');
    expect(items[2].textContent).toBe('Point de retrait');
    expect(document.activeElement.textContent).toBe('Points de retrait');
  });

  test('sans relais chargé, le dit ; une seule fenêtre à la fois', () => {
    state.relais = null;
    document.getElementById('d').click();
    openHelp();
    expect(document.querySelectorAll('#k-help')).toHaveLength(1);
    expect(document.querySelector('[data-help-topic="relays"]').textContent).toContain('n’est pas disponible');
    expect(document.activeElement.textContent).toBe('Comment ça marche');
    openHelp('inconnue');
    expect(document.getElementById('k-help')).not.toBeNull();
  });

  test('se ferme par la croix, à côté, ou en écrivant à un conseiller', () => {
    openHelp('faq');
    document.querySelector('#k-help h2').click();
    expect(document.getElementById('k-help')).not.toBeNull();
    for (const target of ['.k-help-close', '#k-help', '.k-help-talk']) {
      openHelp('faq');
      document.querySelector(target).click();
      expect(document.getElementById('k-help')).toBeNull();
    }
    document.getElementById('x').click();
    expect(document.getElementById('k-help')).toBeNull();
  });
});
