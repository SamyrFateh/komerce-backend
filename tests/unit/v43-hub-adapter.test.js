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

test.each(['support', 'agent_relais', 'finance', 'sourcing'])('lecture du tableau Hub sans dossier ni actes pour %s', async role => {
  const adapter = require('../../scripts/v43-front/hub-adapter');
  const views = require('../../scripts/v43-front/hub-views');
  const fetchJson = jest.fn().mockResolvedValueOnce({ role, destinations: ['hub'] })
    .mockResolvedValueOnce({ scope: 'HUB_GLOBAL', markets: ['KM'], orders: [
      { reference: 'K123456', market: 'KM', current_phase: 'Réception Hub', current_status: 'Attente', current_expected: '<Attendu>' },
      { reference: 'K999999', market: 'CM' },
    ] });
  const result = await adapter.load(fetchJson);
  expect(fetchJson.mock.calls).toEqual([['/api/market-delegation/session/capabilities'], ['/api/hub/board']]);
  expect(result).toMatchObject({ boardOnly: true, rows: [{ reference:'K123456', phase:'Réception Hub' }] });
  expect(result.rows).toHaveLength(1);
  const html = views.boardConsultation(result);
  expect(html).toContain('&lt;Attendu&gt;');
  expect(html).toContain('data-hub-consult-refresh');
  expect(html).not.toMatch(/data-hub-(?:write|receive|payment|commit)/);
  expect(views.boardConsultation(result, 'KM', 'absent')).toContain('Aucune commande');
});

test('relecture Support : le rôle est relu, pas de dossier même après changement de rôle',async()=>{
 const adapter=require('../../scripts/v43-front/hub-adapter');
 const fetchJson=jest.fn().mockResolvedValueOnce({role:'admin',destinations:['hub']});
 await expect(adapter.boardConsultation(fetchJson)).resolves.toEqual({denied:true});
 expect(fetchJson.mock.calls).toEqual([['/api/market-delegation/session/capabilities']]);
});
test('détail de consultation limité à la projection du tableau',async()=>{
 const adapter=require('../../scripts/v43-front/hub-adapter'),views=require('../../scripts/v43-front/hub-views');
 const read=async url=>url.endsWith('capabilities')?{role:'support',destinations:['hub']}:{scope:'HUB_GLOBAL',markets:['KM'],orders:[{reference:'K123456',market:'KM',reception:'2/3',supplier_email:'private@example.test',current_detail:'<preuve>',stage_notes:{reception:'<attestation>',labels:'QR non attesté',private:'Ne pas afficher'}}]};
 const state=await adapter.boardConsultation(read);
 expect(state.rows[0]).not.toHaveProperty('supplier_email');
 const html=views.boardConsultation(state,'KM','',{detail:'KM|K123456'});
 expect(html).toContain('2/3');expect(html).toContain('&lt;preuve&gt;');expect(html).not.toContain('private@example.test');
 expect(html).toContain('&lt;attestation&gt;');expect(html).toContain('QR non attesté');expect(html).not.toContain('Ne pas afficher');
});
