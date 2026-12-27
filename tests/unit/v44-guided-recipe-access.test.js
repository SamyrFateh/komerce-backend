'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const fs = require('fs');
const path = require('path');
const read = (f) => fs.readFileSync(path.join(__dirname, '../..', f), 'utf8');
test('les trois entrées de la recette guidée respectent le refus du serveur', () => {
  for (const f of ['public/dashboards/v44/bridge/guided-journey.js', 'public/dashboards/v44/bridge/post-navigation.js', 'public/dashboards/v43/records/records-read.js']) {
    expect(read(f)).toMatch(/guidedRecipe===false/);
  }
});
