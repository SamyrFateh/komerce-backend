'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Annulation d'une pièce : placement fermé et tracé, unité vidée remplacée, unité figée refusée. PLEIN : fait de custody, sans changement d'état.
 */
const { voidPieceReceipt, setBoxFull, closeBox } = require('../../services/hub-piece-custody');

const unit = (over = {}) => ({ id: 'u1', unit_type: 'SUPPLIER_PACKAGE', state: 'LOCATED', ...over });
function executor(routes) {
  const calls = [];
  return { calls, query: jest.fn(async (sql, params) => { calls.push({ sql, params }); const hit = routes.find(([re]) => re.test(sql)); return { rows: hit ? hit[1] : [] }; }) };
}

test('la pièce sort par un placement fermé, jamais effacé, et l’unité vidée devient SUPERSEDED', async () => {
  const db = executor([[/SELECT .*hub_physical_units.*FOR UPDATE/s, [unit()]], [/UPDATE hub_physical_unit_placements/, [{ id: 'p1' }]], [/COUNT\(\*\)/, [{ n: 0 }]], [/UPDATE hub_physical_units/, [unit({ state: 'SUPERSEDED' })]], [/INSERT INTO hub_custody_events/, [{ id: 'e' }]]]);
  await voidPieceReceipt(db, { unitId: 'u1', allocationId: 'a1', actorId: 'x', reason: 'ANNULER au poste' });
  expect(db.calls.some((c) => /DELETE/.test(c.sql))).toBe(false);
  const events = db.calls.filter((c) => /INSERT INTO hub_custody_events/.test(c.sql)).map((c) => c.params);
  expect(events[0]).toEqual(expect.arrayContaining(['PLACEMENT_OUT', 'a1', 1])); expect(events[0].join()).toContain('ANNULER au poste');
  expect(events[1]).toEqual(expect.arrayContaining(['STATE_TRANSITION', 'SUPERSEDED']));
});
test.each([['expédiée', unit({ state: 'DISPATCHED' })], ['une KOMBOX', unit({ unit_type: 'MARKET_PARCEL' })]])('unité %s : refus sans écriture', async (_name, row) => {
  const db = executor([[/SELECT .*hub_physical_units.*FOR UPDATE/s, [row]]]);
  await expect(voidPieceReceipt(db, { unitId: 'u1', allocationId: 'a1', reason: 'motif' })).rejects.toMatchObject({ code: 'HUB_PHYSICAL_UNIT_CONTENT_FROZEN' });
  expect(db.calls.some((c) => /^\s*(UPDATE|INSERT)/.test(c.sql))).toBe(false);
});
test('motif obligatoire', async () => {
  await expect(voidPieceReceipt(executor([]), { unitId: 'u1', allocationId: 'a1', reason: ' ' })).rejects.toMatchObject({ code: 'HUB_PIECE_VOID_REASON_REQUIRED' });
});
test('PLEIN ne change pas l’état de la KOMBOX et laisse une trace', async () => {
  const db = executor([[/UPDATE hub_physical_units SET full_at/, [{ id: 'b1', state: 'RECEIVED', full_at: new Date() }]], [/INSERT INTO hub_custody_events/, [{ id: 'e' }]]]);
  await setBoxFull(db, { unitId: 'b1', full: true, actorId: 'x' });
  expect(db.calls[1].params.join()).toContain('"box_full":true'); expect(db.calls[1].params.filter((v) => v === 'RECEIVED')).toHaveLength(2);
  await expect(setBoxFull(executor([]), { unitId: 'b1', full: true })).rejects.toMatchObject({ code: 'HUB_PHYSICAL_UNIT_NOT_FOUND' });
});

describe('fermeture de KOMBOX', () => {
  const box = (content, state = 'RECEIVED') => executor([[/SELECT id, reference, state/, [{ id: 'b1', state }]], [/hub_box_effective_placements/, [content]], [/SELECT \* FROM hub_physical_units/, [{ id: 'b1', unit_type: 'MARKET_PARCEL', state }]], [/UPDATE hub_physical_units/, [{ id: 'b1' }]], [/INSERT INTO hub_custody_events/, [{ id: 'e' }]]]);
  const wrote = (db) => db.calls.some((c) => /^\s*(UPDATE|INSERT)/.test(c.sql));
  test('aérien ou transports mêlés sans poids : refus sans écriture ; maritime : le poids reste facultatif', async () => {
    for (const rails of [['AIR_EXPRESS'], ['AIR_EXPRESS', 'SEA_STANDARD']]) {
      const db = box({ pieces: 1, rails }); await expect(closeBox(db, { boxId: 'b1' })).rejects.toMatchObject({ code: 'HUB_BOX_WEIGHT_REQUIRED' }); expect(wrote(db)).toBe(false);
    }
    const sea = box({ pieces: 1, rails: ['SEA_STANDARD'] }); await expect(closeBox(sea, { boxId: 'b1' })).resolves.toMatchObject({ state: 'PACKED', already_closed: false });
    expect(sea.calls.some((c) => /gross_weight_kg/.test(c.sql))).toBe(false);
  });
  test('vide, déjà partie ou absente : refus ; déjà fermée : aucun second effet', async () => {
    await expect(closeBox(box({ pieces: 0, rails: null }), { boxId: 'b1', weightKg: 2 })).rejects.toMatchObject({ code: 'HUB_BOX_EMPTY' });
    await expect(closeBox(box({ pieces: 1 }, 'DISPATCHED'), { boxId: 'b1', weightKg: 2 })).rejects.toMatchObject({ code: 'HUB_BOX_NOT_CLOSABLE' });
    await expect(closeBox(executor([]), { boxId: 'b1', weightKg: 2 })).rejects.toMatchObject({ code: 'HUB_PHYSICAL_UNIT_NOT_FOUND' });
    const again = box({ pieces: 1 }, 'PACKED'); expect((await closeBox(again, { boxId: 'b1' })).already_closed).toBe(true); expect(wrote(again)).toBe(false);
  });
});
