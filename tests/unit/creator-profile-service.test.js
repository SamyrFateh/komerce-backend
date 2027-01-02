/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Profil Créateur : attribution à un marché actif, retrait sans suppression.
 */
'use strict';
const service = require('../../services/creator-profile-service');
const executor = result => ({ query: jest.fn().mockResolvedValue(result) });

test('attribue à un marché actif ; rien si la cible manque', async () => {
  const ok = executor({ rows: [{ user_id: 'u' }] });
  expect(await service.grant(ok, { userId: 'u', marketCode: ' km ', grantedBy: 'a' })).toEqual({ user_id: 'u' });
  expect(ok.query.mock.calls[0][1]).toEqual(['u', 'KM', 'a']);
  expect(await service.grant(executor({ rows: [] }), { userId: 'u', grantedBy: 'a' })).toBeNull();
});

test('retire sans supprimer, et signale un historique', async () => {
  expect(await service.revoke(executor({ rowCount: 1 }), 'u')).toBe(true);
  expect(await service.revoke(executor({ rowCount: 0 }), 'u')).toBe(false);
  expect(await service.hasHistory(executor({ rows: [{ found: true }] }), 'u')).toBe(true);
  expect(await service.hasHistory(executor({ rows: [] }), 'u')).toBe(false);
});

test('un visa décidé ou reçu compte comme historique', async () => {
  const db = executor({ rows: [{ found: true }] });
  await service.hasHistory(db, 'u');
  expect(db.query.mock.calls[0][0]).toMatch(/creator_supplier_qualifications[\s\S]*decided_by/);
});
