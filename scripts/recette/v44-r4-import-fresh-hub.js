/** @komerce-arch-lite
 * @role v44-r4-import-fresh-hub
 * @domain logistics
 * @layer test
 * @owner backend-core
 * @purpose Import only the authenticated fresh Hub departure artifact for R4 qualification.
 * @db-write none
 * @impact-areas staging-only
 */
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { checkpointFromFreshHub } = require('./v44-r4-m01-checkpoint');

const REPO = 'SamyrFateh/komerce-backend';
const WORKFLOW = '.github/workflows/staging-g6-dynamic-fresh-buyer-cash.yml';
const PREFIX = '[staging-op] v44-r4-fresh-M01-KM ';
const hash = data => createHash('sha256').update(data).digest('hex');
const check = (condition, code) => { if (!condition) throw Error('V44_R4_FRESH_IMPORT_' + code); };

function verifySource(run, artifactList, { id, sha, owner }) {
  check(String(run?.id) === id && run.path === WORKFLOW && run.head_sha === sha && run.event === 'issues' &&
    run.status === 'completed' && run.conclusion === 'success' && run.run_attempt === 1 &&
    run.actor?.login === owner && run.repository?.full_name === REPO, 'RUN_DRIFT');
  const matches = (artifactList?.artifacts || []).filter(artifact => artifact.name === 'g6-dynamic-fresh-buyer-cash-' + id);
  const artifact = matches[0];
  check(matches.length === 1 && Number.isSafeInteger(artifact.id) && artifact.id > 0 && !artifact.expired &&
    String(artifact.workflow_run?.id) === id && artifact.workflow_run.head_sha === sha &&
    /^sha256:[a-f0-9]{64}$/.test(artifact.digest || ''), 'ARTIFACT_DRIFT');
  return artifact;
}

// The authenticated K2O7M8Q archive was generated before environment was persisted.
 // Repair only the two missing envelope fields; never replace an explicit conflicting identity.
function normalizeNewHubArchive(record, original, {id, sha, artifact, departureHash}) {
  if (id !== '47688294388') return record;
  check(sha === '9dfe8ef9fc12162592caa8dd19fdcbe334b62f74' &&
    artifact?.id === 16003947557 &&
    artifact.digest === 'sha256:77e881039a118128ba063fe8147d3d7dacfa6cebff33d22c7d726f19146ecf01' &&
    record?.source_run_id === id && record.staging_sha === sha &&
    record.order_id === '0ba599e8-a28e-4b25-a314-7c474a443b59' &&
    record.order_reference === 'K2O7M8Q' &&
    record.evidence_sha256 === departureHash &&
    original?.sha === sha && original.db_fingerprint === record.db_fingerprint &&
    original.order_id === record.order_id && original.reference === record.order_reference &&
    original.po_id === '42195748-82a1-4d1f-a859-18ee926af13d' &&
    record.r4_checkpoint && (record.r4_checkpoint.po_id === undefined || record.r4_checkpoint.po_id === original.po_id) &&
    departureHash === '83402cef70b679d2d6a54302e3c70c24f42a4cd20a181d25f203d1447fb4abe5' &&
    original.provenance === 'SIMULATED / STAGING ONLY' &&
    original.external_supplier_calls === 0 && original.external_payment_executed === false &&
    original.ui_generation === 'v44-r0' &&
    original.verdict === 'G6_V44_R1_HUB_DEPARTURE_CHROMIUM_PG_PASS_NOT_HANDED_OVER' &&
    (record.environment === undefined || record.environment === 'staging'), 'NEW_HUB_ENVELOPE_DRIFT');
  return {...record, environment:'staging', r4_checkpoint:{...record.r4_checkpoint, po_id:original.po_id}};
}

const gh = (...args) => execFileSync('gh', ['api', ...args], { maxBuffer: 64 * 1024 * 1024 });
function main(env = process.env) {
  check(env.GITHUB_REPOSITORY === REPO && env.GITHUB_EVENT_NAME === 'issues' && env.GITHUB_REPOSITORY_OWNER &&
    env.GITHUB_ACTOR === env.GITHUB_REPOSITORY_OWNER && env.GITHUB_RUN_ATTEMPT === '1' &&
    env.R4_ISSUE_TITLE?.startsWith(PREFIX) && /^[a-f0-9]{40}$/.test(env.GITHUB_SHA || ''), 'OWNER_GUARD');
  const body=(env.R4_ISSUE_BODY||'').trim();
  const resume=(env.R4_ISSUE_TITLE===PREFIX+'logistics'&&/^hub_run: 47665642481\r?\nresume_run: (47678281582)$/.exec(body))||
    (env.R4_ISSUE_TITLE===PREFIX+'cash'&&/^hub_run: 47665642481\r?\nresume_run: (47680557564)$/.exec(body));
  const match=resume?['','47665642481']:env.R4_ISSUE_TITLE===PREFIX+'consolidate' ? /^hub_run: ([1-9][0-9]{4,19})\r?\nlogistics: [1-9][0-9]{0,14}\r?\npickup: [1-9][0-9]{0,14}\r?\ncash: [1-9][0-9]{0,14}$/.exec(body) : /^hub_run: ([1-9][0-9]{4,19})$/.exec(body);
  check(match, 'RUN_ID_REQUIRED');
  const id = match[1], sha = env.E2E_EXPECTED_DEPLOY_SHA;
  check(/^[a-f0-9]{40}$/.test(sha || '') && (env.GITHUB_SHA===env.E2E_EXPECTED_DEPLOY_SHA||env.G6_V44_R4_RUNTIME_EQUIVALENT==='1'), 'RUNTIME_SHA_GUARD');
  const base = '/repos/' + REPO + '/actions';
  const run = JSON.parse(gh(base + '/runs/' + id));
  const artifacts = JSON.parse(gh(base + '/runs/' + id + '/artifacts?per_page=100'));
  const artifact = verifySource(run, artifacts, { id, sha, owner: env.GITHUB_REPOSITORY_OWNER });
  const zip = gh(base + '/artifacts/' + artifact.id + '/zip');
  check('sha256:' + hash(zip) === artifact.digest, 'ARTIFACT_HASH_DRIFT');

  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'v44-r4-fresh-'));
  try {
    const file = path.join(temp, 'proof.zip');
    fs.writeFileSync(file, zip, { mode: 0o600 });
    const read = name => execFileSync('unzip', ['-p', file, name], { maxBuffer: 8 * 1024 * 1024 });
    let record = JSON.parse(read('g6-dynamic-checkpoints/HUB_SHIPMENT.json'));
    const departure = read('g6-hub-shipment/report.json');
    const original = JSON.parse(departure);
    const summary = JSON.parse(read('g6-dynamic-buyer-cash/report.json'));
    // This first authenticated departure archive predates the two fields in
    // the R4 envelope. Bind them from its verified staging report.
    if (id === '47665642481' && sha === '1df3fa28d3a581d1619a1e23e2f8f5a3aec09887') {
      check(hash(departure) === 'ae5f159582cc9d292cc360ff58cdddf826942c866f4a31a39232bb9e7a4afd46' &&
        record.evidence_sha256 === hash(departure) && original.po_id === 'f6ba67e5-ada1-4152-816a-f6a615e21b32' &&
        original.sha === sha && original.order_id === record.order_id && original.reference === record.order_reference &&
        original.provenance === 'SIMULATED / STAGING ONLY' && original.external_supplier_calls === 0 &&
        original.external_payment_executed === false && record.environment === undefined &&
        record.r4_checkpoint?.po_id === undefined, 'ARCHIVED_HUB_ENVELOPE_DRIFT');
      record.environment = 'staging';
      record.r4_checkpoint.po_id = original.po_id;
    }
    record = normalizeNewHubArchive(record, original, {id, sha, artifact, departureHash:hash(departure)});
    const checkpoint = checkpointFromFreshHub(record, {
      sha, run_id: id, db_fingerprint: original.db_fingerprint, evidence_sha256: hash(departure),
    });
    check(summary.verdict === 'G6_DYNAMIC_FRESH_HUB_SHIPMENT_CHROMIUM_PG_PASS_NOT_FULL_M01' &&
      summary.order_id === checkpoint.order_id && summary.reference === checkpoint.order_reference &&
      summary.stages?.some(step => step.stage_id === 'HUB_SHIPMENT' && step.evidence_sha256 === record.evidence_sha256) &&
      original.ui_generation === 'v44-r0' && original.sha === sha && original.order_id === checkpoint.order_id &&
      original.api_readback?.shipment_id === checkpoint.shipment_id &&
      original.verdict === 'G6_V44_R1_HUB_DEPARTURE_CHROMIUM_PG_PASS_NOT_HANDED_OVER', 'EVIDENCE_DRIFT');

    const dir = 'test-results/v44-r4-fresh-import';
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'hub-checkpoint.json'), JSON.stringify(record), { mode: 0o600 });
    fs.writeFileSync(path.join(dir, 'hub-departure.json'), departure, { mode: 0o600 });
    fs.appendFileSync(env.GITHUB_ENV, [
      'G6_V44_R4_FRESH_CHECKPOINT=' + dir + '/hub-checkpoint.json',
      'G6_V44_R4_FRESH_DEPARTURE_REPORT=' + dir + '/hub-departure.json',
      'G6_V44_R4_FRESH_SOURCE_RUN=' + id,
      'G6_CANONICAL_DB_FINGERPRINT=' + record.db_fingerprint,
      ...(resume?['G6_V44_R4_RESUME_RUN='+resume[1]]:[]),
      '',
    ].join('\n'));
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
}

if (require.main === module) {
  try { main(); } catch (error) {
    console.error(/^V44_R4_[A-Z0-9_]+$/.test(error.message) ? error.message : 'V44_R4_FRESH_IMPORT_FAILED');
    process.exitCode = 1;
  }
}
module.exports = { verifySource, normalizeNewHubArchive };
