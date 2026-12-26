/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @jest-environment jsdom
 */
'use strict';
import { forgetGuest, isKnownGuest, rememberGuest } from '../../js/session-hint.js';

describe('visiteur sans compte', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => jest.restoreAllMocks());

  test('retenu un jour, oublié ensuite, à la connexion ou si une session existe', () => {
    expect(isKnownGuest()).toBe(false);
    rememberGuest();
    expect(isKnownGuest()).toBe(true);
    const now = Date.now();
    jest.spyOn(Date, 'now').mockReturnValue(now + 25 * 3600 * 1000);
    expect(isKnownGuest()).toBe(false);
    Date.now.mockRestore();
    localStorage.setItem('komerce_session', '1');
    expect(isKnownGuest()).toBe(false);
    localStorage.removeItem('komerce_session');
    window.dispatchEvent(new CustomEvent('komerce:identity-authenticated'));
    expect(isKnownGuest()).toBe(false);
  });

  test('stockage refusé : le serveur reste interrogé, sans erreur', () => {
    for (const method of ['getItem', 'setItem', 'removeItem']) {
      jest.spyOn(Storage.prototype, method).mockImplementation(() => { throw new Error('refusé'); });
    }
    expect(() => { rememberGuest(); forgetGuest(); }).not.toThrow();
    expect(isKnownGuest()).toBe(false);
  });
});
