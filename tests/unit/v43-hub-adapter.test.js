/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Hub V43 : l'adaptateur V42 est repris à l'identique dans hub/ (une seule source) ; le détail des tests est dans hub-adapter, hub-boot et hub-render.
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
test('adaptateur V42 repris octet pour octet, anciens fichiers V42 du Hub retirés', () => {
  const hub = path.join(ROOT, 'public', 'dashboards', 'v43', 'hub');
  expect(fs.readFileSync(path.join(hub, 'v42-adapter.js')).equals(fs.readFileSync(path.join(ROOT, 'public', 'dashboards', 'v42', 'v42-adapter.js')))).toBe(true);
  for (const f of ['v42.css', 'v42-render.js', 'v42-boot.js']) expect(fs.existsSync(path.join(hub, f))).toBe(false);
});
