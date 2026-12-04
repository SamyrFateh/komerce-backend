'use strict';
/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief V35 R4: per-KOMBOX projection; deferred departure is normal, never "in transit" once received, no invented global departure.
 */
const journey = require('../../services/international-shipment-journey');

const { deriveBoxStatus, summarizeBoxes, loadBoxJourney } = journey;
const ago = '2026-11-30T10:00:00Z';

describe('V35 R4 — projection par KOMBOX', () => {
  test('aucune preuve : gris, non commencé', () => {
    expect(deriveBoxStatus({ custody: {}, shipmentStage: 'handed_over' })).toEqual({ key: 'not_started', color: 'grey' });
  });
  test('remise Hub puis acceptation transitaire : orange', () => {
    expect(deriveBoxStatus({ custody: { HUB_HANDOVER: ago }, shipmentStage: 'handed_over' }).color).toBe('orange');
    expect(deriveBoxStatus({ custody: { HUB_HANDOVER: ago, CARRIER_ACCEPTED: ago }, shipmentStage: 'forwarder_received' }).key)
      .toBe('carrier_accepted');
  });
  test('départ différé : box chargée mais dossier pas parti = orange, jamais « en transit »', () => {
    const s = deriveBoxStatus({ custody: { CARRIER_LOADED: ago }, shipmentStage: 'forwarder_received' });
    expect(s).toEqual({ key: 'loaded_awaiting_departure', color: 'orange' });
  });
  test('en transit seulement si la box est chargée ET le dossier parti', () => {
    expect(deriveBoxStatus({ custody: { CARRIER_LOADED: ago }, shipmentStage: 'in_transit' })).toEqual({ key: 'in_transit', color: 'blue' });
    expect(deriveBoxStatus({ custody: { CARRIER_ACCEPTED: ago }, shipmentStage: 'in_transit' }).key).not.toBe('in_transit');
  });
  test('jamais « en transit » pour une box déjà réceptionnée par le relais', () => {
    for (const stage of ['in_transit', 'arrived', 'local_delivery']) {
      expect(deriveBoxStatus({ custody: { CARRIER_LOADED: ago }, shipmentStage: stage, relayReceived: true }))
        .toEqual({ key: 'relay_received', color: 'green' });
    }
  });
  test('départ partiel normal : agrégat dérivé, jamais un départ global inventé', () => {
    const boxes = [
      { status: deriveBoxStatus({ custody: { CARRIER_LOADED: ago }, shipmentStage: 'in_transit' }) },
      { status: deriveBoxStatus({ custody: { CARRIER_ACCEPTED: ago }, shipmentStage: 'in_transit' }) },
    ];
    expect(summarizeBoxes(boxes)).toMatchObject({ total: 2, in_transit: 1, partial_departure: true });
    expect(summarizeBoxes([boxes[0]]).partial_departure).toBe(false);
  });
  test('lecture par box : preuves datées avec acteur, aucune donnée client ni article, réception par box', async () => {
    const q = { query: jest.fn().mockResolvedValue({ rows: [
      { unit_id: 'u1', reference: 'KB1', event_type: 'CARRIER_LOADED', occurred_at: ago, actor_id: 'a1', proof_ref: 'P-1', items: 2, receipted: 2 },
      { unit_id: 'u2', reference: 'KB2', event_type: 'CARRIER_LOADED', occurred_at: ago, actor_id: 'a1', proof_ref: 'P-2', items: 1, receipted: 0 },
      { unit_id: 'u3', reference: 'KB3', event_type: null, occurred_at: null, actor_id: null, proof_ref: null, items: 1, receipted: 0 },
    ] }) };
    const out = await loadBoxJourney(q, { id: 's1', stage: 'in_transit' });
    expect(out.boxes.map(b => b.status.key)).toEqual(['relay_received', 'in_transit', 'not_started']);
    expect(out.boxes[1].proofs[0]).toEqual({ event_type: 'CARRIER_LOADED', occurred_at: ago, actor_id: 'a1', proof_ref: 'P-2' });
    expect(out.summary).toMatchObject({ total: 3, in_transit: 1, relay_received: 1, partial_departure: true });
    expect(q.query.mock.calls[0][0]).not.toMatch(/o\.reference|recipient|phone|user_id/);
  });
});


test('un départ individuel ne fait pas partir les autres cartons chargés du dossier', () => {
  const stage = 'forwarder_received';
  const one = deriveBoxStatus({ custody: { CARRIER_LOADED: ago, CARRIER_DEPARTED: ago }, shipmentStage: stage });
  const waiting = deriveBoxStatus({ custody: { CARRIER_LOADED: ago }, shipmentStage: stage });
  expect(one.key).toBe('in_transit');
  expect(waiting.key).toBe('loaded_awaiting_departure');
  expect(summarizeBoxes([{status:one}, {status:waiting}])).toMatchObject({ total:2, in_transit:1, partial_departure:true });
});
