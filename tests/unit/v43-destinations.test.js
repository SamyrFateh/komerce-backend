/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief La table de droits de la maquette (v43-destinations.js) est supprimée : le front ne décide d'aucune destination (serveur = autorité).
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('fs');
const path = require('path');
test('v43-destinations.js n\'existe plus et n\'est référencé nulle part dans le front V43', () => {
  const dir = path.join(__dirname, '../../public/dashboards/v43');
  expect(fs.existsSync(path.join(dir, 'v43-destinations.js'))).toBe(false);
  for (const f of ['index.html', 'v43-boot.js', 'v43-data.js', 'v43-render.js']) expect(fs.readFileSync(path.join(dir, f), 'utf8')).not.toContain('v43-destinations');
});
