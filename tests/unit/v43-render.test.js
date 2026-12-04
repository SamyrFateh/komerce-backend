/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname,'../../public/dashboards/v43/v43-render.js'),'utf8');

test('la navigation V43 du responsable marché est bornée aux destinations projetées', () => {
 const role='market';
 const rights={market:['users','providers','settings','orders']};
 const menuGuard=source.split('\n').find(line=>line.startsWith('function kmNavAllowed('));
 const allowed=vm.runInNewContext(menuGuard+'\nkmNavAllowed;', {role,rights});
 expect(['users','providers','settings','orders','cash','purchase'].filter(allowed))
  .toEqual(['users','providers','settings','orders']);
});
