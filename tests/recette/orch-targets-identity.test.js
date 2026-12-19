'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const reg=require('../../scripts/recette/local/orchestrator/target-registry.cjs');
const idn=require('../../scripts/recette/local/orchestrator/identity.cjs');
const cli=require('../../scripts/recette/local/orchestrator/orch-cli.cjs');
const good=id=>{const t=reg.getTarget(id);return {httpHost:'127.0.0.1',httpPort:t.http.port,pgHost:'127.0.0.1',pgPort:5433,pgDatabase:t.pg.database,sha:t.sha,healthFingerprint:t.fingerprint,pgFingerprint:t.fingerprint,pgReadOnly:true,komerceEnv:'test',nodeEnv:'test',railway:false,listenersLoopbackOnly:true,networkGuard:true,envFilePresent:false,v44Generation:'v44-r0',supervisor:'RUNNING'};};

test('B2 les deux cibles valides sont acceptees', () => {
  for (const id of reg.ids()) assert.deepEqual(reg.validateObserved(id, good(id)), { ok: true, violations: [], warnings: ['RUNTIME_DIGEST_NOT_PINNED'] });
});
test('B2 refus croise M06/P16 sur port, base, empreinte', () => {
  const m = good('M06'); const p = good('P16');
  assert.ok(reg.validateObserved('P16', { ...p, httpPort: 3917 }).violations.includes('CROSS_TARGET_HTTP_PORT'));
  assert.ok(reg.validateObserved('M06', { ...m, httpPort: 3918 }).violations.includes('CROSS_TARGET_HTTP_PORT'));
  assert.ok(reg.validateObserved('P16', { ...p, pgDatabase: 'komerce_m06_test' }).violations.includes('CROSS_TARGET_DATABASE'));
  assert.ok(reg.validateObserved('M06', { ...m, pgDatabase: 'komerce_p16_test' }).violations.includes('CROSS_TARGET_DATABASE'));
  const f = reg.validateObserved('P16', { ...p, healthFingerprint: reg.getTarget('M06').fingerprint, pgFingerprint: reg.getTarget('M06').fingerprint });
  assert.ok(f.violations.includes('CROSS_TARGET_FINGERPRINT'));
});
test('B2 controles individuels : 5432, sha, railway, env, garde reseau, superviseur', () => {
  const p = good('P16');
  assert.ok(reg.validateObserved('P16', { ...p, pgPort: 5432 }).violations.includes('PG_PORT_5432_FORBIDDEN'));
  assert.ok(reg.validateObserved('P16', { ...p, sha: 'a'.repeat(40) }).violations.includes('SHA_DRIFT'));
  assert.ok(reg.validateObserved('P16', { ...p, railway: true }).violations.includes('RAILWAY_FORBIDDEN'));
  assert.ok(reg.validateObserved('P16', { ...p, komerceEnv: 'staging' }).violations.includes('ENV_NOT_TEST'));
  assert.ok(reg.validateObserved('P16', { ...p, networkGuard: false }).violations.includes('NETWORK_GUARD_MISSING'));
  assert.ok(reg.validateObserved('P16', { ...p, v44Generation: 'v43' }).violations.includes('V44_NOT_ACTIVE'));
  assert.ok(reg.validateObserved('P16', { ...p, pgReadOnly: false }).violations.includes('PG_SESSION_NOT_READ_ONLY'));
  assert.ok(reg.validateObserved('P16', { ...p, healthFingerprint: 'c'.repeat(24) }).violations.includes('FINGERPRINT_NOT_ACCEPTED_INSTANCE'));
  // superviseur : bloquant pour M06, reserve (avertissement) pour P16
  assert.ok(reg.validateObserved('M06', { ...good('M06'), supervisor: 'ABSENT' }).violations.includes('SUPERVISOR_NOT_READY'));
  const w = reg.validateObserved('P16', { ...p, supervisor: 'ABSENT' });
  assert.ok(w.ok && w.warnings.includes('P16_SUPERVISOR_NOT_PERSISTENT'));
  assert.equal(reg.validateObserved('P16', { ...p, v44Generation: null }).ok, true);
});
test('B2 adaptateurs lies a leur cible et garde reseau par cible', () => {
  assert.throws(() => reg.assertAdapterScope('M06', 'P16'), { code: 'LOCAL_ADAPTER_SCOPE_MISMATCH' });
  assert.throws(() => reg.assertAdapterScope('P16', 'M06'), { code: 'LOCAL_ADAPTER_SCOPE_MISMATCH' });
  assert.equal(reg.assertAdapterScope('P16', 'P16'), true);
  assert.equal(reg.allowedConnect('P16', '127.0.0.1', 3918), true);
  assert.equal(reg.allowedConnect('P16', '127.0.0.1', 5433), true);
  assert.equal(reg.allowedConnect('P16', '127.0.0.1', 3917), false);
  assert.equal(reg.allowedConnect('P16', '127.0.0.1', 5432), false);
  assert.equal(reg.allowedConnect('P16', '10.0.0.1', 3918), false);
  assert.throws(() => reg.getTarget('M07'), { code: 'LOCAL_TARGET_UNKNOWN' });
});
test('B2 aucun remplacement global : sources M06 sans litteraux P16, sources P16 sans litteraux M06', () => {
  assert.deepEqual(cli.scanBound(), []);
  assert.deepEqual(reg.foreignLiterals('const u="http://127.0.0.1:3918"', 'M06'), ['3918']);
  assert.deepEqual(reg.foreignLiterals('db=komerce_m06_test', 'P16'), ['komerce_m06_test']);
});
test('B3 identite durable stable apres redemarrage, instance differente', () => {
  const parts = { name: 'n', oid: 'o', sysid: 's', started: 'a' };
  const o1 = idn.observe({ database: 'komerce_p16_test', fingerprint: 'f'.repeat(24), parts, codeSha: 'x', runtimeDigest: 'r' });
  const o2 = idn.observe({ database: 'komerce_p16_test', fingerprint: 'e'.repeat(24), parts: { ...parts, started: 'b' }, codeSha: 'x', runtimeDigest: 'r' });
  assert.equal(o1.durable, o2.durable); assert.notEqual(o1.instance, o2.instance);
  const pin = idn.firstPin(o1, 't0');
  assert.equal(idn.classify(null, o1).state, 'FIRST_QUALIFICATION');
  assert.equal(idn.classify(pin, o1).state, 'SAME');
  assert.equal(idn.classify(pin, o2).state, 'INSTANCE_CHANGED');
  assert.equal(idn.classify(pin, o2).accept, false);
});
test('B3 requalification explicite uniquement ; autre base ou autre code refuses', () => {
  const parts = { name: 'n', oid: 'o', sysid: 's', started: 'a' };
  const o1 = idn.observe({ database: 'd', fingerprint: 'f'.repeat(24), parts, codeSha: 'x' });
  const o2 = idn.observe({ database: 'd', fingerprint: 'e'.repeat(24), parts, codeSha: 'x' });
  const pin = idn.firstPin(o1, 't0');
  assert.throws(() => idn.requalify(pin, o2, { acceptInstance: 'd'.repeat(24), at: 't1' }), { code: 'REQUALIFY_INSTANCE_NOT_CONFIRMED' });
  assert.throws(() => idn.requalify(pin, o2, { acceptInstance: undefined, at: 't1' }), { code: 'REQUALIFY_INSTANCE_NOT_CONFIRMED' });
  const np = idn.requalify(pin, o2, { acceptInstance: o2.instance, at: 't1' });
  assert.equal(idn.classify(np, o2).state, 'SAME');
  assert.equal(idn.classify(np, o1).state, 'KNOWN_INSTANCE');
  const other = idn.observe({ database: 'd', fingerprint: 'a'.repeat(24), parts: { ...parts, oid: 'zz' }, codeSha: 'x' });
  assert.equal(idn.classify(pin, other).state, 'DURABLE_CHANGED');
  assert.throws(() => idn.requalify(pin, other, { acceptInstance: other.instance, at: 't' }), { code: 'REQUALIFY_NOT_APPLICABLE' });
  assert.equal(idn.classify(pin, { ...o1, codeSha: 'y' }).state, 'CODE_CHANGED');
});
test('B3 checkpoint : utilisable seulement avec identite durable + preuve relue identique', () => {
  const pin = { durable: 'D', instance: 'I2', instanceHistory: [{ instance: 'I1' }] };
  const legacy = { target: { fingerprint: 'I1' }, business: { ref: 'R' }, proof: { hash: 'h' } };
  assert.equal(idn.checkpointUsable(legacy, pin, 'R', 'h'), true);
  assert.equal(idn.checkpointUsable(legacy, pin, 'R', 'other'), false);
  assert.equal(idn.checkpointUsable({ ...legacy, target: { fingerprint: 'ZZ' } }, pin, 'R', 'h'), false);
  assert.equal(idn.checkpointUsable({ ...legacy, target: { durable: 'D', fingerprint: 'ZZ' } }, pin, 'R', 'h'), true);
  assert.equal(idn.checkpointUsable({ ...legacy, target: { durable: 'OTHER' } }, pin, 'R', 'h'), false);
});
