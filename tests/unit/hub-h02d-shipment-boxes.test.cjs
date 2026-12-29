const test = require('node:test');
const assert = require('node:assert/strict');
const { shipmentBoxes } = require('../../public/dashboards/v44/bridge/hub-post.js');
test('association par marché et référence exacte', () => {
  const boxes = [{market:'KM',shipment:'E1',reference:'B1'}, {market:'CM',shipment:'E1',reference:'B2'}, {market:'KM',shipment:'E10',reference:'B3'}];
  assert.deepEqual(shipmentBoxes(boxes,{market:'KM',reference:'E1'}),[boxes[0]]);
});
test('projection absente distincte d’une liste vide', () => {
  assert.equal(shipmentBoxes(null,{market:'KM',reference:'E1'}),null);
  assert.equal(shipmentBoxes([],{market:'KM'}),null);
  assert.deepEqual(shipmentBoxes([],{market:'KM',reference:'E1'}),[]);
});
