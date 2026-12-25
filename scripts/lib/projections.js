/**
 * @komerce-arch
 * @role          projection-preparation-registry
 * @domain        infrastructure
 * @layer         tooling
 * @criticality   high
 * @inputs        sources canoniques du dépôt
 * @outputs       projections versionnées régénérées dans l'ordre de leurs dépendances
 * @depends       générateurs listés dans PROJECTIONS
 * @used-by       scripts/pr-preflight.js
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      AGENTS.md
 * @impact-areas  governance, developer-workflow
 * @version       2026-12-v1
 *
 * On prépare avant, on vérifie pendant, on certifie après. Aucun générateur n'est appelé avec --save :
 * une baseline de tolérance n'est jamais actualisée ici.
 */
'use strict';

const LIVE = 'public/boutique/docs/BOUTIQUE_';
const pair = name => [`docs/${name}.json`, `docs/${name}.md`];

// reads : projections consommées (constaté par trace système), donc à régénérer avant.
// steps : libellés du plan canonique qui rejouent exactement cette génération.
const PROJECTIONS = Object.freeze([
  { id: 'architecture-graph', argv: ['scripts/generate-komerce-arch-graph.js'], reads: [],
    outputs: ['docs/komerce-arch-header-graph.json', 'docs/KOMERCE_ARCH_HEADER_GRAPH.md'], steps: ['Architecture graph refresh'] },
  { id: 'route-registry', argv: ['scripts/gen-route-registry.js'], reads: [],
    outputs: ['docs/_generated/route-registry.json'], steps: ['Route registry hydration'] },
  { id: 'security-360', argv: ['scripts/run-security-360.js'], reads: [], outputs: pair('SECURITY_360') },
  { id: 'dashboards-360-legacy', argv: ['scripts/gen-dashboards-360.js'], reads: [], outputs: pair('DASHBOARDS_360') },
  { id: 'dashboards-360-canonical', argv: ['scripts/gen-dashboards-360-canonical.js'], reads: [], outputs: pair('DASHBOARDS_360_CANONICAL') },
  { id: 'boutique-360', argv: ['scripts/gen-boutique-360.js'], reads: [], outputs: pair('BOUTIQUE_360') },
  { id: 'boutique-architecture-live', argv: ['public/boutique/scripts/gen-boutique-arch-live.js'], reads: [],
    outputs: [LIVE + 'ARCHITECTURE_LIVE.md'], steps: ['Boutique static: audit:arch:live'] },
  { id: 'boutique-ownership-live', argv: ['public/boutique/scripts/gen-ownership.js'], reads: [],
    outputs: [LIVE + 'OWNERSHIP_LIVE.md'], steps: ['Boutique static: audit:ownership'] },
  { id: 'feature-e2e-matrix', argv: ['scripts/gen-feature-e2e-matrix.js'], reads: [],
    outputs: ['docs/testing/FEATURE_E2E_MATRIX.json', 'docs/testing/FEATURE_E2E_MATRIX.md'] },
  { id: 'multi-writer-report', argv: ['scripts/generate-multi-writer-report.js', '--write'], reads: ['architecture-graph'],
    outputs: ['docs/doctrine/MULTI_WRITER_TABLES.md'] },
  { id: 'meta-graph', argv: ['scripts/gen-meta-graph.js'],
    reads: ['architecture-graph', 'dashboards-360-legacy', 'dashboards-360-canonical', 'boutique-360'], outputs: pair('META_GRAPH') },
  { id: 'business-feature-graph', argv: ['scripts/business-graph-gen.js', '--dash-root', 'public', '--boutique-root', 'public/boutique'],
    reads: ['architecture-graph', 'meta-graph'], outputs: [...pair('BUSINESS_FEATURE_GRAPH'), 'docs/O6_INVENTORY.md'], steps: ['Governance projections hydration'] },
  { id: 'feature-360', argv: ['scripts/gen-feature-360.js'], reads: ['business-feature-graph'], outputs: pair('FEATURE_360') },
  { id: 'agent-remediation-index', argv: ['scripts/gen-agent-remediation-index.js'], reads: ['dashboards-360-legacy'],
    outputs: ['docs/AGENT_REMEDIATION_INDEX.json'] },
]);

// Dérivés volontairement hors préparation.
const EXCLUDED = Object.freeze({
  'scripts/gen-gate-findings.js': 'rapport d’exécution : lance les gates, dépend du poste ; npm run feature:360:refresh-global',
  'scripts/gen-backend-arch-live.js': 'document local, non versionné',
  'scripts/gen-governance-units.js': 'artefact temporaire, non versionné',
  'scripts/contract-generate.js': 'enchaîne une synchronisation de dette (--write) : décision humaine',
  'scripts/gen-data-ownership.js': 'inopérant : sa source schema_railway.sql n’est plus dans le dépôt ; registre arbitré à la main',
  'scripts/generate-golden-product-svg-fixtures.js': 'fixtures graphiques, pas une projection des sources',
  'scripts/v42-front-build.js': 'build applicatif, contrôlé par ses tests de déterminisme',
  'scripts/v43-front-build.js': 'build applicatif, contrôlé par ses tests de déterminisme',
});

/** Ordre topologique ; une dépendance inconnue ou circulaire est une erreur. */
function orderProjections(list = PROJECTIONS) {
  const byId = new Map(list.map(p => [p.id, p]));
  const state = new Map();
  const out = [];
  const visit = id => {
    if (!byId.has(id)) throw new Error('projection inconnue : ' + id);
    if (state.get(id) === 'fini') return;
    if (state.get(id)) throw new Error('dépendance circulaire : ' + id);
    state.set(id, 'en cours');
    byId.get(id).reads.forEach(visit);
    state.set(id, 'fini');
    out.push(byId.get(id));
  };
  list.forEach(p => visit(p.id));
  return out;
}

const OUTPUTS = Object.freeze(PROJECTIONS.flatMap(p => p.outputs));
/** Étapes du plan déjà réalisées par la préparation du même passage, sur le même arbre. */
const PREPARED_STEPS = Object.freeze(new Set(PROJECTIONS.flatMap(p => p.steps || [])));

module.exports = { PROJECTIONS, EXCLUDED, OUTPUTS, PREPARED_STEPS, orderProjections };
