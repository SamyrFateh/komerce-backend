/** @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '../..', file), 'utf8');
const IMPORT = '@import url("/dashboards/v43/canon-navigation.css");';

test('les onglets ont une seule définition, importée par les deux socles', () => {
  for (const file of ['public/dashboards/v43/v43-compact.css', 'public/dashboards/v44/bridge/transaction-forms.css']) {
    const css = read(file);
    expect(css.startsWith(IMPORT)).toBe(true);
    // Un écran peut citer .tabs dans une condition, jamais en redéfinir l'apparence.
    const styled = [...css.matchAll(/([^{}]*)\{[^{}]*\}/g)].map(match => match[1].split(/:has\([^)]*\)/).join(''))
      .filter(selector => /\.(tabs|tv-tabs|relay-tabs)\b[^,]*$/.test(selector.trim()));
    expect(styled).toEqual([]);
  }
});
