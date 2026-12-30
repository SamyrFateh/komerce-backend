'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @feature catalog
 */
const fs = require('fs');
const path = require('path');

const read = (name) => fs.readFileSync(path.resolve(__dirname, '../../css', name), 'utf8');
const ACTIVE = /\.k-shelf-rail \.k-cat-cutout\.active\s*\{[^}]*background:\s*var\(--green-alpha-14\)/s;

describe('Rubrique ouverte', () => {
  test.each([
    'category-cutout-navigation.css',
    'critical-home.css',
    'category-cutout-navigation-desktop.css',
  ])('%s : un fond coloré, sans voyant ni soulignement', (name) => {
    const css = read(name);
    expect(css).toMatch(ACTIVE);
    expect(css).not.toMatch(/\.k-cat-cutout\.active \.k-chip-(label|photo)::(before|after)/);
  });
});
