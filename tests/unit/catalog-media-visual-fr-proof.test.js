/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const { STATES, inspectOne, inspectMediaSet, localVisualReplayTarget, localVisualReplaySql } = require('../../services/catalog-media-visual-fr-proof');
const IMAGE = {
  supplier_media_id: 'ali:media:7',
  url: 'https://ae01.alicdn.com/kf/example.jpg',
  option_values: { kind: '1PCS-USB A to C' },
};
const REVIEW = {
  source_media_id: IMAGE.supplier_media_id,
  source_url: IMAGE.url,
  option_values: IMAGE.option_values,
  text_presence: 'PRESENT',
  reviewed_by: 'catalog-editor-1',
  reviewed_at: '2026-09-20T08:00:00Z',
  source_transcription: 'USB A to C 1PCS',
  french_translation: 'Un câble USB-A vers USB-C',
  french_presentation: {
    kind: 'caption',
    text: 'Un câble USB-A vers USB-C',
    reviewed: true,
  },
};
test('automated evidence is staging-only, never a human attestation',()=>{
 const review={...REVIEW,reviewed_by:'automation:github-actions:42919260151:00000000-0000-0000-0000-000000000003'};
 for(const runtime of [undefined,'','production','test'])
  expect(inspectOne(IMAGE,review,{runtime})).toMatchObject({ready:false,reason:'AUTOMATED_REVIEW_STAGING_ONLY'});
 expect(inspectOne(IMAGE,review,{runtime:'staging'})).toMatchObject({ready:true,execution_mode:'AUTOMATED_STAGING',human_attestation:false});
 expect(inspectOne(IMAGE,{...review,reviewed_by:'automation:github-actions:fake'},{runtime:'staging'})).toMatchObject({ready:false});
});
test('PostgreSQL TIMESTAMPTZ Date retains reviewed source-media proof without weakening gates', () => {
  const reviewed_at = new Date('2026-09-20T08:00:00.000Z');
  const automated = {
    ...REVIEW,
    reviewed_at,
    reviewed_by: 'automation:github-actions:42919260151:00000000-0000-0000-0000-000000000003',
  };
  expect(inspectOne(IMAGE, automated, { runtime: 'staging' })).toMatchObject({
    ready: true, execution_mode: 'AUTOMATED_STAGING', human_attestation: false,
  });
  expect(inspectOne(IMAGE, automated, { runtime: 'production' })).toMatchObject({
    ready: false, reason: 'AUTOMATED_REVIEW_STAGING_ONLY',
  });
  expect(inspectOne(IMAGE, { ...automated, source_url: IMAGE.url + '?changed' }, { runtime: 'staging' }))
    .toMatchObject({ ready: false, reason: 'SOURCE_IMAGE_OR_VARIANT_CHANGED' });
  for (const invalid of [null, '', 'not-a-timestamp', new Date(NaN), Date.now(), {}]) {
    expect(inspectOne(IMAGE, { ...REVIEW, reviewed_at: invalid }))
      .toMatchObject({ ready: false, reason: 'REVIEWER_OR_TIMESTAMP_MISSING' });
  }
});

test('a source image with an insecure URL can never have a valid visual proof', () => {
  expect(inspectOne({ ...IMAGE, url: 'http://example.test/image.jpg' },
    { ...REVIEW, source_url: 'http://example.test/image.jpg' }))
    .toMatchObject({ state: STATES.BLOCKED_UNREADABLE_OR_UNSUPPORTED, ready: false,
      reason: 'SOURCE_MEDIA_IDENTITY_OR_URL_MISSING' });
});

test('an untouched image remains NOT_INSPECTED even with a French-looking alt or source locale', () => {
  expect(inspectOne({ ...IMAGE, alt: 'Câble USB-C', source_locale: 'fr' })).toMatchObject({
    state: STATES.NOT_INSPECTED, ready: false, reason: 'VISUAL_REVIEW_MISSING',
  });
});
test('explicit human inspection confirms absence of relevant embedded text', () => {
  expect(inspectOne(IMAGE, { ...REVIEW, text_presence: 'NONE' }))
    .toMatchObject({ state: STATES.NO_RELEVANT_TEXT_REVIEWED, ready: true });
});
test('transcription alone is not the customer-facing French presentation', () => {
  expect(inspectOne(IMAGE, { ...REVIEW, french_presentation: null }))
    .toMatchObject({ state: STATES.TRANSCRIBED_REVIEW_REQUIRED, ready: false });
  expect(inspectOne(IMAGE, { ...REVIEW, french_presentation: {
    kind: 'caption', reviewed: true, text: 'A different, unapproved caption',
  } })).toMatchObject({ state: STATES.TRANSCRIBED_REVIEW_REQUIRED, ready: false });
});
test('reviewed FR caption is accepted only when tied to exact source and variant', () => {
  expect(inspectOne(IMAGE, REVIEW))
    .toMatchObject({ state: STATES.FR_PRESENTATION_REVIEWED, ready: true });
  expect(inspectOne(IMAGE, { ...REVIEW, source_url: IMAGE.url + '?different=1' }))
    .toMatchObject({ state: STATES.NOT_INSPECTED, ready: false, reason: 'SOURCE_IMAGE_OR_VARIANT_CHANGED' });
  expect(inspectOne(IMAGE, { ...REVIEW, option_values: { kind: '2PCS-USB A to C' } }))
    .toMatchObject({ state: STATES.NOT_INSPECTED, ready: false, reason: 'SOURCE_IMAGE_OR_VARIANT_CHANGED' });
});
test('unreadable text, unknown operator and unverified localized image are blocked', () => {
  expect(inspectOne(IMAGE, { ...REVIEW, text_presence: 'UNREADABLE' }))
    .toMatchObject({ state: STATES.BLOCKED_UNREADABLE_OR_UNSUPPORTED, ready: false });
  expect(inspectOne(IMAGE, { ...REVIEW, reviewed_by: null }))
    .toMatchObject({ state: STATES.NOT_INSPECTED, ready: false });
  expect(inspectOne(IMAGE, { ...REVIEW, french_presentation: {
    kind: 'localized_image', url: IMAGE.url, reviewed: true,
  } })).toMatchObject({ state: STATES.TRANSCRIBED_REVIEW_REQUIRED, ready: false });
});
test('an entire source-media set is ready only when every individual image is reviewed', () => {
  const second = { supplier_media_id: 'ali:media:8', url: 'https://ae01.alicdn.com/kf/second.jpg' };
  expect(inspectMediaSet([IMAGE, second], [REVIEW])).toMatchObject({
    ready: false, code: 'VISUAL_FR_REVIEW_PENDING',
    results: [{ ready: true }, { ready: false, state: STATES.NOT_INSPECTED }],
  });
  expect(inspectMediaSet([IMAGE, second], [REVIEW, {
    ...REVIEW, source_media_id: second.supplier_media_id, source_url: second.url,
    option_values: undefined, text_presence: 'NONE',
  }])).toMatchObject({ ready: true, code: 'VISUAL_FR_REVIEWED' });
  expect(inspectMediaSet([], [])).toMatchObject({ ready: false, code: 'SOURCE_MEDIA_MISSING' });
  expect(inspectMediaSet([IMAGE, { ...IMAGE }], [REVIEW]))
    .toMatchObject({ ready: false, code: 'SOURCE_MEDIA_IDENTITY_NOT_UNIQUE' });
});

test('duplicate reviews cannot silently select the first approval', () => {
  expect(inspectMediaSet([IMAGE], [REVIEW, { ...REVIEW, text_presence:'UNREADABLE' }]))
    .toMatchObject({ ready:false, code:'VISUAL_REVIEW_IDENTITY_NOT_UNIQUE' });
});
test('orphaned reviews cannot make a media set certified', () => {
  expect(inspectMediaSet([IMAGE], [REVIEW, { ...REVIEW,
    source_media_id:'ali:orphan:999', source_url:'https://ae01.alicdn.com/kf/orphan.jpg',
  }])).toMatchObject({ready:false, code:'VISUAL_REVIEW_SOURCE_NOT_IN_MEDIA_SET'});
});

test('all visual evidence validation branches remain fail-closed',()=>{
 expect(inspectOne(IMAGE,{...REVIEW,french_presentation:{reviewed:true,kind:'other'}}).ready).toBe(false);
 expect(inspectOne(IMAGE,{...REVIEW,french_presentation:{reviewed:true,kind:'localized_image',url:'https://fr.test/valid.jpg'}}).ready).toBe(true);
 for(const url of ['', 'http://fr.test/image.jpg'])expect(inspectOne(IMAGE,{...REVIEW,french_presentation:{reviewed:true,kind:'localized_image',url}}).ready).toBe(false);
 expect(inspectMediaSet([IMAGE]).ready).toBe(false);
 expect(inspectMediaSet([IMAGE],null).ready).toBe(false);
 expect(inspectMediaSet([IMAGE],[undefined]).ready).toBe(false);
 expect(inspectMediaSet([undefined],[]).ready).toBe(false);
});


describe('read-only local replay of staging TEST evidence', () => {
  const validEnv = {
    NODE_ENV: 'test',
    KOMERCE_ENV: 'test',
    KOMERCE_LOCAL_VISUAL_REPLAY: '1',
    KOMERCE_DISABLE_CRONS: 'true',
    KOMERCE_SKIP_STARTUP_MIGRATIONS: 'true',
    KOMERCE_SKIP_BOOT_ENSURE: 'true',
    DATABASE_URL: 'postgresql://test@127.0.0.1:5433/komerce_example_test',
    FRONTEND_URL: 'http://127.0.0.1:3917',
  };
  const automated = {
    ...REVIEW, reviewed_by: 'automation:github-actions:42919260151:00000000-0000-0000-0000-000000000003',
  };

  test('SQL binds replay to actual loopback PostgreSQL, exact test DB, and imported TEST candidate', () => {
    expect(localVisualReplayTarget(validEnv)).toEqual({ databaseName: 'komerce_example_test', port: 5433 });
    const sql = localVisualReplaySql('p.id', validEnv);
    expect(sql).toContain("current_database() = 'komerce_example_test'");
    expect(sql).toContain("inet_server_addr() = '127.0.0.1'::inet");
    expect(sql).toContain('inet_server_port() = 5433');
    expect(sql).toContain('replay_candidate.product_id=p.id');
    expect(sql).toContain("replay_candidate.state='imported_to_catalog'");
    expect(sql).toContain("UPPER(replay_candidate.scan_result->>'sourcing_decision')='TEST'");
    expect(sql).toContain('), FALSE)');
    expect(localVisualReplaySql('cm.product_id', validEnv)).toContain('replay_candidate.product_id=cm.product_id');
    expect(() => localVisualReplaySql('p.id OR TRUE', validEnv)).toThrow('LOCAL_VISUAL_REPLAY_INVALID_PRODUCT_COLUMN');
  });

  test.each([
    { NODE_ENV: 'production' },
    { KOMERCE_ENV: 'production' },
    { KOMERCE_ENV: 'staging' },
    { KOMERCE_ENV: '' },
    { KOMERCE_LOCAL_VISUAL_REPLAY: '0' },
    { KOMERCE_DISABLE_CRONS: 'false' },
    { KOMERCE_SKIP_STARTUP_MIGRATIONS: 'false' },
    { KOMERCE_SKIP_BOOT_ENSURE: 'false' },
    { RAILWAY_ENVIRONMENT_NAME: 'production' },
    { RAILWAY_PROJECT_ID: 'cloud' },
    { DATABASE_URL: 'postgres://test@db.example.org:5433/komerce_example_test' },
    { DATABASE_URL: 'postgres://test@127.0.0.1:5433/komerce_production' },
    { DATABASE_URL: 'postgres://test@127.0.0.1/komerce_example_test' },
    { DATABASE_URL: 'postgres://test@127.0.0.1:5433/komerce_example_test?host=remote' },
    { DATABASE_URL: 'postgres://test@127.0.0.1:5433/komerce_x%27_test' },
    { FRONTEND_URL: 'https://store.example.org' },
    { FRONTEND_URL: 'http://0.0.0.0:3917' },
    { FRONTEND_URL: 'http://127.0.0.1' },
    { FRONTEND_URL: 'http://127.0.0.1:3917/other' },
  ])('fails closed outside the explicit isolated target: %j', change => {
    const env = { ...validEnv, ...change };
    expect(localVisualReplayTarget(env)).toBeNull();
    expect(localVisualReplaySql('p.id', env)).toBe('FALSE');
  });

  test('read replay preserves provenance and requires independently proven SQL eligibility', () => {
    const saved = process.env;
    try {
      process.env = { ...validEnv };
      expect(inspectOne(IMAGE, automated)).toMatchObject({ ready: false });
      expect(inspectMediaSet([IMAGE], [automated])).toMatchObject({ ready: false });
      expect(inspectOne(IMAGE, automated, { localReplayEligible: 'true' })).toMatchObject({ ready: false });
      const options = { localReplayEligible: true };
      expect(inspectOne(IMAGE, automated, options)).toMatchObject({
        ready: true, execution_mode: 'AUTOMATED_STAGING', human_attestation: false, replayed_locally: true,
      });
      for (const review of [
        { ...automated, source_url: IMAGE.url + '?different' },
        { ...automated, option_values: { kind: 'different' } },
        { ...automated, reviewed_by: 'automation:github-actions:fake' },
        { ...automated, reviewed_at: null },
        { ...automated, text_presence: 'UNREADABLE' },
        { ...automated, french_presentation: null },
      ]) expect(inspectOne(IMAGE, review, options).ready).toBe(false);
      for (const runtime of ['production', 'live', '']) {
        expect(inspectOne(IMAGE, automated, { ...options, runtime }).ready).toBe(false);
      }
      process.env = { ...validEnv, KOMERCE_ENV: 'production', NODE_ENV: 'production' };
      expect(inspectOne(IMAGE, automated, { localReplayEligible: true, runtime: 'test' }).ready).toBe(false);
      process.env = { ...validEnv, KOMERCE_LOCAL_VISUAL_REPLAY: '0' };
      expect(inspectOne(IMAGE, automated, options).ready).toBe(false);
    } finally { process.env = saved; }
  });
});
