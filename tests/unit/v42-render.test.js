/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Les fichiers v42-render propres au Hub hébergé par V43 sont retirés (remplacés par le module Hub de la référence V43).
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('fs');
const path = require('path');
test('plus de copie V42 dans /dashboards/v43/hub/', () => {
  expect(fs.existsSync(path.join(__dirname, '..', '..', 'public', 'dashboards', 'v43', 'hub', 'v42-render.js'))).toBe(false);
});
