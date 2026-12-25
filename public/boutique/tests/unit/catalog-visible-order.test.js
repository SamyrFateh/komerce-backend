'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires jsdom
 */

const { state } = require('../../js/b-store.js');
const { getModalNavList } = require('../../js/catalog-visible-order.js');

describe('ordre de la fiche produit', () => {
  beforeEach(() => {
    state.products = ['a', 'b', 'c'].map(id => ({ id }));
    state.filtered = [...state.products];
    state.activeCat = 'Tech';
    document.body.innerHTML = '<div id="k-grid">' +
      '<div class="k-cat-section" data-cat="all"><div class="k-card" data-id="c"></div><div class="k-card" data-id="a"></div><div class="k-card" data-id="b"></div></div>' +
      '<div class="k-cat-section" data-cat="Tech"><div class="k-card" data-id="b"></div><div class="k-card" data-id="a"></div></div></div>';
  });
  const ids = id => getModalNavList(id).map(p => p.id);

  it('suit le rayon ouvert', () => expect(ids('a')).toEqual(['b', 'a']));
  it('suit la page Tout', () => { state.activeCat = 'all'; expect(ids('a')).toEqual(['c', 'a', 'b']); });
  it('revient à la liste complète pour un produit hors écran', () => expect(ids('c')).toEqual(['a', 'b', 'c']));
  it('fonctionne sans grille', () => { document.body.innerHTML = ''; expect(ids('a')).toEqual(['a', 'b', 'c']); });
});
