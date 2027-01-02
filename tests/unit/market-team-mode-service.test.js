'use strict';
/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Réglage « Seul / En équipe » : deux personnes par défaut, direction seulement, journal à chaque changement, relecture unique.
 */
jest.mock('../../db', () => ({ query: jest.fn() }));
jest.mock('../../services/market-delegation-service', () => ({ audit: jest.fn() }));
const team = require('../../services/market-team-mode-service');
const { audit } = require('../../services/market-delegation-service');
const boss = { id: 'a1', role: 'admin' }, ref = '00000000-0000-4000-8000-000000000001';
const base = answers => ({ query: jest.fn(async sql => ({ rows: (Object.entries(answers).find(([word]) => sql.includes(word)) || [, []])[1] })) });
const code = work => work.then(() => 'accepté', error => error.code);
beforeEach(() => jest.clearAllMocks());

test('sans réglage lisible, deux personnes restent exigées', async () => {
  expect(await team.isSolo(base({}), 'm')).toBe(false); expect(await team.isSolo(base({ market_solo: [{ solo: true }] }), 'm')).toBe(true);
});
test('changer le réglage : écrit et journalisé une fois, rien si inchangé, refusé hors direction', async () => {
  const db = base({ 'FROM markets': [{ id: 'm', code: 'CM' }], market_solo: [{ solo: false }] }), set = (mode, actor = boss, q = db) => team.setMode(q, { marketCode: 'cm', mode, actor });
  expect(await set('solo')).toEqual({ market_code: 'CM', team_mode: 'SOLO' }); expect(audit).toHaveBeenCalledWith(db, expect.objectContaining({ before: { team_mode: 'TEAM' }, after: { team_mode: 'SOLO' } }));
  expect(await set('TEAM')).toMatchObject({ unchanged: true }); expect(audit).toHaveBeenCalledTimes(1);
  expect(await code(set('SOLO', { id: 'x', role: 'market_operator' }))).toBe('MARKET_TEAM_MODE_FORBIDDEN'); expect(await code(set('X'))).toBe('MARKET_TEAM_MODE_INVALID'); expect(await code(set('SOLO', boss, base({})))).toBe('MARKET_NOT_FOUND');
});
test('relire : une fois, rejouable, jamais pour une opération inconnue', async () => {
  const read = (answers, more = {}) => team.review(base(answers), { kind: 'CASH_REFUND', refId: ref, actor: boss, ...more });
  expect(await read({ 'INSERT INTO': [{ reviewed_at: 'J' }] })).toEqual({ kind: 'CASH_REFUND', ref_id: ref, reviewed_at: 'J' }); expect(await read({ 'SELECT reviewed_at': [{ reviewed_at: 'J' }] })).toMatchObject({ replayed: true });
  expect(await code(read({}))).toBe('SOLO_OPERATION_NOT_FOUND'); expect(await code(read({}, { kind: 'X' }))).toBe('SOLO_REVIEW_INVALID'); expect(await code(read({}, { actor: { role: 'hub' } }))).toBe('SOLO_REVIEW_FORBIDDEN');
  expect(await team.overview(base({ 'AS team_mode': [{ market_code: 'CM' }], v_solo_operations: [{ kind: 'CASH_REFUND' }] }))).toEqual({ markets: [{ market_code: 'CM' }], operations: [{ kind: 'CASH_REFUND' }] });
});
