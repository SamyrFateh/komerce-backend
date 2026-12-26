'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */

const { searchProducts, arrangeProducts, normalizeSearchText } = require('../../js/catalog-search.js');

const products = [
  { id: 1, product_ref: 'KPR-000253', name: 'Mug à motif damier', category: 'Créations personnelles', created_at: '2026-11-16' },
  { id: 2, product_ref: 'KPR-000165', name: 'Robe mi-longue verte femme', category: 'Mode & Beauté', created_at: '2026-11-10' },
  { id: 3, product_ref: 'KPR-000166', name: 'Robe longue fleurie', category: 'Mode & Beauté', created_at: '2026-11-12' },
  { id: 4, product_ref: 'KPR-000232', name: 'Support de téléphone moto', category: 'Auto', created_at: '2026-11-14' },
  { id: 5, product_ref: 'KPR-000242', name: "Vélo d'appartement pliable", category: 'Sport', created_at: '2026-11-15' },
  { id: 6, product_ref: 'KPR-000900', name: 'Lampe', category: 'Maison', description: 'Pour hôtel et téléphone', created_at: '2026-11-01' },
];
const ids = query => searchProducts(products, query).map(p => p.id);

describe('recherche catalogue', () => {
  it('ignore les accents et la casse', () => {
    expect(ids('telephone')).toEqual([4, 6]);
    expect(ids('Téléphone')).toEqual([4, 6]);
    expect(ids('velo')).toEqual([5]);
  });
  it('accepte le pluriel', () => expect(ids('robes')).toEqual([2, 3]));
  it("accepte un début de mot, jamais le milieu d'un mot court", () => {
    expect(ids('tel')).toEqual([4, 6]);
    expect(ids('ampe')).toEqual([6]);
    expect(ids('amp')).toEqual([]);
  });
  it('trouve par référence', () => {
    expect(ids('KPR-000253')).toEqual([1]);
    expect(ids('000253')).toEqual([1]);
  });
  it('exige tous les mots', () => expect(ids('robe fleurie')).toEqual([3]));
  it('ne renvoie rien pour une saisie vide ou inconnue', () => {
    expect(ids('  ')).toEqual([]);
    expect(ids('zzzz')).toEqual([]);
  });
  it('normalise ponctuation et ligatures', () => expect(normalizeSearchText("Œuf d'été")).toBe('oeuf d ete'));
});

describe('ordre stable du catalogue', () => {
  it('place les nouveautés en tête en alternant les rayons, sans hasard ni perte', () => {
    const first = arrangeProducts(products).map(p => p.id);
    expect(first).toEqual([1, 5, 4, 3, 6, 2]);
    expect(arrangeProducts([...products].reverse()).map(p => p.id)).toEqual(first);
    expect(arrangeProducts([])).toEqual([]);
  });
});
