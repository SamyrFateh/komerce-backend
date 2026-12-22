/** @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const { others } = require('../../scripts/v43-front/shipping-views');

test('aucun panneau secondaire vide en l’absence de dossier ou de gestes', () => {
  expect(others({role:'market_operator', transit:null, customs:null})).toBe('');
});

test('la consultation douane reste dans un panneau fermé et échappe ses données', () => {
  const html = others({role:'market_operator', customs:{candidates:0, shipments:[{ref:'<D1>'}]}});
  expect(html).toMatch(/^<details class="panel" data-shipping-actions>/);
  expect(html).toContain('&lt;D1&gt;');
});

test('la remise contextuelle affiche une référence fixe et masque le transit par colis', () => {
  const { gestures } = require('../../public/dashboards/v43/shipping/shipping-views');
  const html = gestures({ role: 'agent_hub', transit: { ready: [], inTransit: [] } }, { reference: 'INT-77' });
  expect(html).toContain('readonly value="INT-77"');
  expect(html).toContain('HUB_HANDOVER');
  expect(html).not.toContain('data-wform="confirmTransit"');
});

test('le constat des droits se rapporte au dossier arrivé déjà lié et conserve la valeur zéro', () => {
  const { gestures } = require('../../scripts/v43-front/shipping-views');
  const shipment = { reference: 'INT-77', stage: 'arrived', customs_reference: 'D-77' };
  const state = { role: 'admin', transit: { ready: [], inTransit: [] }, journey: { shipment, box_journey: { boxes: [] } } };
  expect(gestures(state, { customs: true })).toContain('data-wform="customsAmount"');
  shipment.customs_paid_kmf = 0;
  const html = gestures(state, { customs: true });
  expect(html).toContain('Droits et taxes 0 KMF');
  expect(html).not.toContain('data-wform="customsAmount"');
});

test.each(["CM","CG"])("V44 partner %s: exact manifest read only", market => { const state={role:"market_operator",market,transit:{ready:[],inTransit:[]},journey:{shipment:{reference:"EXP-"+market,stage:"in_transit"},box_journey:{boxes:[{reference:"BOX-"+market,unit_id:"U1",proofs:[],status:{key:"in_transit"}}]},hub_units:[{unit_id:"U1",reference:"BOX-"+market,gross_weight_kg:2}]}}; for(const views of [require("../../scripts/v43-front/shipping-views"),require("../../public/dashboards/v43/shipping/shipping-views")]){const html=views.gestures(state);expect(html).toContain("BOX-"+market);expect(html).toContain("data-carrier-box");expect(html).not.toMatch(/data-wform|data-w=|<button|<input|<select/);expect(views.gestures({...state,role:"client"})).toBe("");expect(views.gestures({...state,journey:null})).toBe("");expect(views.gestures({...state,transit:null})).toBe("");}});
