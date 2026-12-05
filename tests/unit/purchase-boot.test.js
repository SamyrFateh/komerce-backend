/** @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../../public/dashboards/v43/purchase/purchase-boot.js'), 'utf8');

test.each([{role:'market_operator',contextual:['purchase']}, {role:'admin',contextual:[]}])(
  'refuse les achats sans le rôle et la capacité contextuelle (%j)', async caps => {
    const main = {};
    const window = { V43B5LegacyFrame: jest.fn() };
    const fetch = jest.fn(async () => ({ ok:true, json:async () => caps }));
    await vm.runInNewContext(source, { window, fetch, document:{getElementById:() => main} });
    expect(main.textContent).toMatch(/Accès aux achats administratifs indisponible/);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(window.V43B5LegacyFrame).not.toHaveBeenCalled();
  },
);

test('le poste Achats garde sa lecture sans installer un cadre historique',()=>{
 expect(source).toContain("fetchSession('/api/purchasing')");
 expect(source).not.toMatch(/V43B5LegacyFrame|createElement\('details'\)/);
});
