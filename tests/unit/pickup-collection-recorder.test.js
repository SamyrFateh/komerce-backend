'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */

jest.mock('../../services/order-mutation-service', () => ({
  finalizePickupCollection: jest.fn(),
  setExceptionalPickupAttemptState: jest.fn(),
}));
jest.mock('../../services/order-status-machine', () => ({ transitionOrderStatus: jest.fn() }));
jest.mock('../../services/pickup-secret-rotation-service', () => ({ rotatePickupSecretAfterPartialCollection: jest.fn() }));
jest.mock('../../utils/parcelSync', () => ({ safeSyncScanToParcels: jest.fn() }));
jest.mock('../../services/scan-engine', () => ({ collectPickupUnits: jest.fn() }));
jest.mock('../../services/order-delivery-wave-service', () => ({ closeWaveWhenFullyHandedOff: jest.fn().mockResolvedValue(true) }));

const {
  recordCanonicalCollection,
  mapCanonicalCollectionError,
} = require('../../services/pickup-collection-recorder');

describe('pickup-collection-recorder — fermeture invisible de vague', () => {
  const { safeSyncScanToParcels } = require('../../utils/parcelSync');
  const { closeWaveWhenFullyHandedOff } = require('../../services/order-delivery-wave-service');

  beforeEach(() => jest.clearAllMocks());

  test('une remise partielle physiquement prouvée clôture l’admission mais conserve la commande disponible', async () => {
    safeSyncScanToParcels.mockResolvedValue({
      synced: true, parcelsUpdated: 1, orderStatus: 'available', parcelId: 'parcel-1', parcelReference: 'KOM-P-1',
    });
    const client = { query: jest.fn().mockResolvedValue({ rows: [{ id: 'scan-1' }] }) };
    const outcome = await recordCanonicalCollection({
      client, order: { id: 'order-1', reference: 'CM-YAO1-B7Q4-X8', status: 'available', relais_id: 'relay-1' },
      agentId: 'agent-1', role: 'agent_relais', pickupMethod: 'PICKUP_CODE', notes: 'remise contrôlée',
    });
    expect(outcome.partial).toBe(true);
    expect(outcome.orderStatus).toBe('available');
    expect(closeWaveWhenFullyHandedOff).toHaveBeenCalledTimes(1);
    expect(closeWaveWhenFullyHandedOff).toHaveBeenCalledWith(client, 'order-1');
  });

  test('une remise exceptionnelle prouvée ferme aussi la vague sans remplacer les preuves nominatives', async () => {
    safeSyncScanToParcels.mockResolvedValue({
      synced: true, parcelsUpdated: 1, orderStatus: 'collected', parcelId: 'parcel-2', parcelReference: 'KOM-P-2',
    });
    const client = { query: jest.fn().mockResolvedValue({ rows: [{ id: 'scan-2' }] }) };
    const outcome = await recordCanonicalCollection({
      client, order: { id: 'order-2', reference: 'CM-YAO1-B7Q4-M2', status: 'available', relais_id: 'relay-1' },
      agentId: 'agent-1', role: 'agent_relais', pickupMethod: 'AUTHORIZED_NAME_ID_CHECK',
      authorizationVersion: 1, documentChecked: true, notes: 'dérogation validée',
    });
    expect(outcome.partial).toBe(false);
    expect(closeWaveWhenFullyHandedOff).toHaveBeenCalledWith(client, 'order-2');
  });
});

describe('pickup-collection-recorder', () => {
  test('exige un client transactionnel', async () => {
    await expect(recordCanonicalCollection({
      client: null,
      order: { id: 'o1', status: 'available' },
      pickupMethod: 'PICKUP_CODE',
    })).rejects.toThrow('client transactionnel requis');
  });

  test('refuse une commande qui n’est pas physiquement disponible', async () => {
    const client = { query: jest.fn() };
    await expect(recordCanonicalCollection({
      client,
      order: { id: 'o1', status: 'shipped' },
      pickupMethod: 'PICKUP_CODE',
    })).rejects.toThrow('commande non disponible');
    expect(client.query).not.toHaveBeenCalled();
  });

  test('exige la preuve nominative complète pour le retrait exceptionnel', async () => {
    const client = { query: jest.fn() };
    await expect(recordCanonicalCollection({
      client,
      order: { id: 'o1', status: 'available' },
      pickupMethod: 'AUTHORIZED_NAME_ID_CHECK',
      authorizationVersion: null,
      documentChecked: false,
    })).rejects.toThrow('preuve nominative incomplète');
  });

  test('échec du synchroniseur sans raison explicite refuse la remise et ne passe pas en fallback legacy', async () => {
    const { safeSyncScanToParcels } = require('../../utils/parcelSync');
    const { transitionOrderStatus } = require('../../services/order-status-machine');
    jest.clearAllMocks();
    safeSyncScanToParcels.mockResolvedValue({ synced:false, parcelsUpdated:0, orderStatus:null });
    const client = { query: jest.fn().mockResolvedValue({ rows:[{ id:'scan-1' }] }) };
    await expect(recordCanonicalCollection({
      client,
      order: { id:'order-1', reference:'E2E-ORDER', relais_id:'relay-1', status:'available' },
      agentId:'agent-1',
      pickupMethod:'PICKUP_CODE',
      notes:'code de retrait valide',
    })).rejects.toThrow('La synchronisation du colis ciblé a échoué');
    expect(transitionOrderStatus).not.toHaveBeenCalled();
    expect(require('../../services/order-delivery-wave-service').closeWaveWhenFullyHandedOff).not.toHaveBeenCalled();
  });

  test('mappe les conflits canoniques en 409 sans masquer les erreurs inconnues', () => {
    const err = new Error('aucun colis');
    err.code = 'NO_PARCEL_AVAILABLE';
    expect(mapCanonicalCollectionError(err)).toEqual({
      status: 409,
      body: { error: 'aucun colis', code: 'NO_PARCEL_AVAILABLE' },
    });
    expect(mapCanonicalCollectionError(new Error('boom'))).toBeNull();
  });
});

describe('pickup-collection-recorder — V35 remise atomique d’une liste d’unités', () => {
  const { safeSyncScanToParcels } = require('../../utils/parcelSync');
  const { collectPickupUnits } = require('../../services/scan-engine');
  const { finalizePickupCollection } = require('../../services/order-mutation-service');
  const { rotatePickupSecretAfterPartialCollection } = require('../../services/pickup-secret-rotation-service');
  const base = { agentId: 'agent-1', role: 'agent_relais', pickupMethod: 'PICKUP_CODE', notes: 'session V35' };
  const units = [{ order_item_id: 'it1', quantity: 2 }];
  beforeEach(() => jest.clearAllMocks());

  test('partiel : aucun colis complet, la commande reste ouverte, nouveau secret, pas de sync colis', async () => {
    collectPickupUnits.mockResolvedValue({ touchedParcelIds: ['p1'], completedParcelIds: [] });
    const client = { query: jest.fn().mockResolvedValue({ rows: [{ id: 'scan-1' }] }) };
    const out = await recordCanonicalCollection({ ...base, client, units,
      order: { id: 'o1', status: 'in_transit', relais_id: 'r1' } }); // statut commande non filtré
    expect(collectPickupUnits).toHaveBeenCalledWith(client, units);
    expect(safeSyncScanToParcels).not.toHaveBeenCalled();
    expect(out).toMatchObject({ partial: true, orderStatus: 'available' });
    expect(rotatePickupSecretAfterPartialCollection).toHaveBeenCalledTimes(1);
    expect(finalizePickupCollection).not.toHaveBeenCalled();
  });

  test('dernier colis complet : sync ciblée, commande collectée, finalisation', async () => {
    collectPickupUnits.mockResolvedValue({ touchedParcelIds: ['p1'], completedParcelIds: ['p1'] });
    safeSyncScanToParcels.mockResolvedValue({ synced: true, parcelsUpdated: 1, orderStatus: 'collected', parcelId: 'p1', parcelReference: 'P1' });
    const client = { query: jest.fn().mockResolvedValue({ rows: [{ id: 'scan-2' }] }) };
    const out = await recordCanonicalCollection({ ...base, client, units, order: { id: 'o1', status: 'available', relais_id: 'r1' } });
    expect(safeSyncScanToParcels).toHaveBeenCalledWith(expect.objectContaining({ target_parcel_id: 'p1', target_one_available: true }), client);
    expect(out).toMatchObject({ partial: false, orderStatus: 'collected' });
    expect(finalizePickupCollection).toHaveBeenCalledTimes(1);
  });

  test('commande annulée refusée même en mode unités', async () => {
    await expect(recordCanonicalCollection({ ...base, client: { query: jest.fn() }, units,
      order: { id: 'o1', status: 'cancelled', relais_id: 'r1' } })).rejects.toThrow('non disponible');
  });
});

describe('V2 canonical collection proof',()=>{
  const order={id:'o1',reference:'KM-MO01-B7Q4X00',status:'available',relais_id:'r1',user_id:'buyer'};
  const base={order,agentId:'agent-1',role:'agent_relais',pickupMethod:'PICKUP_CODE',notes:'V2'};
  const {collectPickupUnits}=require('../../services/scan-engine');
  beforeEach(()=>jest.clearAllMocks());
  test('rejects legacy order-level collection before a scan is written',async()=>{
    const client={query:jest.fn()};
    await expect(recordCanonicalCollection({...base,client})).rejects.toMatchObject({code:'PICKUP_V2_EXACT_UNIT_REQUIRED'});
    expect(client.query).not.toHaveBeenCalled();
  });
  test('binds exact ordinal 02 to the real scan before canonical partial quantity write',async()=>{
    collectPickupUnits.mockResolvedValue({touchedParcelIds:['p1'],completedParcelIds:[]});
    const client={query:jest.fn().mockResolvedValueOnce({rows:[{id:'scan-1'}]}).mockResolvedValueOnce({rows:[{order_item_id:'it1',reference_ordinal:2}]})};
    const units=[{order_item_id:'it1',quantity:1}];
    const out=await recordCanonicalCollection({...base,client,units,pickupSessionId:'s1'});
    expect(out).toMatchObject({partial:true,article_references:[{article_reference:'KM-MO01-B7Q4X02',article_short_reference:'B7Q4X02'}]});
    expect(client.query.mock.calls[1][1]).toEqual(['s1','o1','scan-1','buyer','r1']);
    expect(collectPickupUnits).toHaveBeenCalledWith(client,units);
  });
  test('missing proof rolls back in caller without quantity writer',async()=>{
    const client={query:jest.fn().mockResolvedValueOnce({rows:[{id:'scan-1'}]}).mockResolvedValueOnce({rows:[]})};
    await expect(recordCanonicalCollection({...base,client,units:[{order_item_id:'it1',quantity:1}],pickupSessionId:'s1'})).rejects.toMatchObject({code:'PICKUP_V2_COLLECTION_PROOF_REQUIRED'});
    expect(collectPickupUnits).not.toHaveBeenCalled();
  });
});
