/**
 * @jest-environment jsdom
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';
import { displayAxisLabel, displayOption, optionSwatch, orderedOptions, supplierColourRef } from '../../js/modal-option-display.js';

const axis = (key, ...values) => ({ key, display_name: key, values: values.map(value => ({ value })) });
const colour = axis('Color');

test('couleurs du fournisseur en français, taille à part, pastille réelle', () => {
  expect(displayOption(colour, 'Black Large')).toBe('Noir, grand');
  expect(displayOption(colour, 'Blue  Large')).toBe('Bleu, grand');
  expect(displayOption(colour, 'Black Orange')).toBe('Noir et orange');
  expect(displayOption(colour, 'Upgrade light blue')).toBe('Bleu clair, version améliorée');
  expect(optionSwatch('Black Large')).toBe('#1a1a1a');
  expect(optionSwatch('Black Orange')).toContain('linear-gradient');
});

test('valeur inconnue : le mot du fournisseur, jamais un rond gris ni une traduction inventée', () => {
  expect(displayOption(colour, 'Tie')).toBe('Tie');
  expect(optionSwatch('Tie')).toBeNull();
  expect(optionSwatch('City')).toBeNull();
  expect(supplierColourRef(colour, '2')).toBe(true);
  expect(displayOption(colour, '2')).toBe('Réf. 2');
});

test('téléphones : même écriture, rangés par génération', () => {
  const phones = axis('Compatibility by Model', 'iPhone17 Pro Max', 'iphone 11', 'iPhone 13 Pro', 'iPhone 13', 'iPhone17', 'iPhone 16 Plus');
  expect(displayAxisLabel(phones)).toBe('Modèle compatible');
  expect(orderedOptions(phones).map(o => displayOption(phones, o.value))).toEqual(
    ['iPhone 11', 'iPhone 13', 'iPhone 13 Pro', 'iPhone 16 Plus', 'iPhone 17', 'iPhone 17 Pro Max']);
});

test('tailles et lots rangés ; une valeur inconnue garde l’ordre du fournisseur', () => {
  expect(orderedOptions(axis('Size', 'XL', 'S', '2XL', 'M', 'L')).map(o => o.value)).toEqual(['S', 'M', 'L', 'XL', '2XL']);
  expect(orderedOptions(axis('Size', 'XL', '11 oz', 'S')).map(o => o.value)).toEqual(['XL', '11 oz', 'S']);
  const packs = axis('Length', '20PCS', '10PCS', '50PCS');
  expect(displayAxisLabel(packs)).toBe('Quantité');
  expect(orderedOptions(packs).map(o => displayOption(packs, o.value))).toEqual(['10 pièces', '20 pièces', '50 pièces']);
  expect(displayOption(axis('Color'), '6 Yards')).toBe('5,5 m (6 yards)');
});
