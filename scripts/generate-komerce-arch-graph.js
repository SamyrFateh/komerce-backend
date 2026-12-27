'use strict';

/**
 * Generates a machine-readable and human-readable graph from @komerce-arch headers.
 *
 * Source of truth: file headers.
 * Outputs:
 * - docs/komerce-arch-header-graph.json
 * - docs/KOMERCE_ARCH_HEADER_GRAPH.md
 *
 * This script is intentionally dependency-free so it can run in GitHub Actions
 * without installing the application packages.
 */

const fs = require('fs');
const path = require('path');
const { writeProjection } = require('./lib/write-projection');
const { builtinModules } = require('module');

const ROOT = path.resolve(__dirname, '..');
const DOCS = path.join(ROOT, 'docs');

const SCAN_ROOTS = [
  'server.js',
  'bootstrap',
  'routes',
  'services',
  'middleware',
  'utils',
  'core',
  'validators',
  'public/boutique/js'
];

const EXTENSIONS = new Set(['.js', '.cjs', '.mjs']);
const IGNORE_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'coverage',
  '.cache',
  '.next',
  'tmp',
  'temp'
]);

const FIELD_RE = /^\s*\*\s+@(\S+)\s*(.*)$/;
const ARCH_MARKER = '@komerce-arch';
const ARCH_LITE_MARKER = '@komerce-arch-lite';

function walk(relativePath, out) {
  const full = path.join(ROOT, relativePath);
  if (!fs.existsSync(full)) return;

  const stat = fs.statSync(full);
  if (stat.isFile()) {
    if (EXTENSIONS.has(path.extname(full))) out.push(relativePath.replace(/\\/g, '/'));
    return;
  }

  if (!stat.isDirectory()) return;
  for (const entry of fs.readdirSync(full)) {
    if (IGNORE_DIRS.has(entry)) continue;
    walk(path.join(relativePath, entry), out);
  }
}

function parseHeader(src) {
  // Retire un BOM puis un shebang (#!...) eventuel : un script CLI ne doit pas
  // pouvoir echapper au scan simplement parce qu'il commence par #!/usr/bin/env.
  // IMPORTANT : le shebang n'est reconnu que s'il est en TOUTE PREMIERE ligne du
  // fichier (exigence Node elle-meme). 'use strict' ou tout autre code avant le
  // shebang invalide a la fois le shebang et la detection du header qui suit.
  const firstMeaningful = src.replace(/^\uFEFF/, '').replace(/^#![^\n]*\n/, '').trimStart();
  const start = firstMeaningful.indexOf('/**');
  if (start !== 0) {
    // Diagnostic dedie : un header existe plus bas mais n'est pas en position
    // valide (shebang deplace, code avant le bloc, etc.) -> erreur actionnable
    // au lieu d'un simple "sans header" qui laisse croire qu'il faut en creer un.
    if (firstMeaningful.slice(0, 400).includes(ARCH_MARKER) || src.includes(ARCH_MARKER)) {
      return { __headerType: 'misplaced' };
    }
    return null;
  }

  const end = firstMeaningful.indexOf('*/', start);
  if (end < 0) return null;

  const block = firstMeaningful.slice(start, end + 2);
  if (!block.includes(ARCH_MARKER)) return null;

  const fields = {};
  for (const line of block.split(/\r?\n/)) {
    const m = line.match(FIELD_RE);
    if (!m) continue;
    const key = m[1];
    const value = m[2].trim();
    fields[key] = value;
  }
  fields.__headerType = block.includes(ARCH_LITE_MARKER) ? 'lite' : 'full';
  return fields;
}

function splitList(value) {
  if (!value) return [];
  const clean = String(value).trim();
  if (!clean || /^\(?(none|n\/a)\)?$/i.test(clean)) return [];

  // Virgule = séparateur, sauf à l'intérieur d'une précision entre parenthèses.
  return clean
    .split(/,(?![^(]*\))/)
    .map(x => x.trim())
    .filter(Boolean)
    .filter(x => x !== '@unknown')
    .map(normalizeTarget);
}

function normalizeTarget(target) {
  return String(target)
    .replace(/^`|`$/g, '')
    .trim();
}

const RUNTIME_GLOBALS = new Set(['fetch', 'window', 'document', 'localStorage', 'sessionStorage', 'navigator', 'crypto']);

/**
 * Dépendance réelle mais hors du dépôt : module natif Node, paquet npm déclaré,
 * API du navigateur ou variable d'environnement. Rien n'est deviné : un nom
 * inconnu reste un lien non résolu.
 */
function externalTarget(target, packages) {
  const clean = String(target).trim();
  const bare = clean.replace(/^node:/, '');
  if (builtinModules.includes(bare)) return `external:node:${bare}`;
  if (packages.has(clean)) return `external:npm:${clean}`;
  if (RUNTIME_GLOBALS.has(clean) || /^browser\s+\S/.test(clean)) return `external:web:${clean.replace(/^browser\s+/, '')}`;
  const env = clean.match(/^(?:env\s+|process\.env\.)([A-Z][A-Z0-9_]*\*?)$/);
  return env ? `external:env:${env[1]}` : null;
}

/** Chemins candidats d'une cible, du plus exact au plus court (extension, index, relatif au fichier). */
function pathCandidates(target, from) {
  const clean = String(target).replace(/\s*\([^)]*\)?\s*$/, '').replace(/\s+(?:—|–|-)\s.*$/, '').trim();
  const bases = [clean.replace(/^\.\//, '')];
  if (from && /^\.\.?\//.test(target)) bases.unshift(path.posix.normalize(path.posix.join(path.posix.dirname(from), clean)));
  return bases.flatMap(base => [base, `${base}.js`, `${base.replace(/\/$/, '')}/index.js`]);
}

function edgeId(edge) {
  return [edge.from, edge.to, edge.type, edge.label || '', edge.via || ''].join('::');
}

function groupCount(items, keyFn) {
  return items.reduce((acc, item) => {
    const key = keyFn(item) || 'unknown';
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {});
}

function pushSortedList(md, title, rows, empty = '- none') {
  md.push(`## ${title}`);
  md.push('');
  if (!rows.length) {
    md.push(empty);
  } else {
    for (const row of rows) md.push(row);
  }
  md.push('');
}

function main() {
  const files = [];
  for (const root of SCAN_ROOTS) walk(root, files);
  files.sort();

  const nodes = [];
  const rawEdges = [];
  const roleToFile = new Map();
  const fileSet = new Set(files);
  const basenameToFiles = new Map();
  const filesWithoutHeaders = [];
  const filesWithMisplacedHeaders = [];

  for (const file of files) {
    const base = path.basename(file);
    if (!basenameToFiles.has(base)) basenameToFiles.set(base, []);
    basenameToFiles.get(base).push(file);
  }

  for (const file of files) {
    const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
    const fields = parseHeader(src);
    if (!fields) {
      filesWithoutHeaders.push(file);
      continue;
    }
    if (fields.__headerType === 'misplaced') {
      filesWithMisplacedHeaders.push(file);
      continue;
    }

    const isLite = fields.__headerType === 'lite';
    // ING/DB-4 — délégation d'écriture : @db-write-via:<service> liste des
    // tables écrites indirectement (le fichier appelle le service propriétaire
    // au lieu d'écrire lui-même). Le nom du tag porte le service car FIELD_RE
    // capture jusqu'au premier espace (`@db-write-via:refund-service refunds`
    // -> key="db-write-via:refund-service", value="refunds"). Un même fichier
    // peut déléguer à plusieurs services -> plusieurs tags db-write-via:*.
    const dbWriteVia = Object.keys(fields)
      .filter(k => k.startsWith('db-write-via:'))
      .map(k => ({ via: k.slice('db-write-via:'.length), tables: splitList(fields[k]) }))
      .filter(entry => entry.via && entry.tables.length);

    const node = {
      id: file,
      file,
      type: isLite ? 'file-lite' : 'file',
      headerType: fields.__headerType,
      role: fields.role || null,
      domain: fields.domain || null,
      layer: fields.layer || null,
      criticality: fields.criticality || (isLite ? 'low' : null),
      owner: fields.owner ? normalizeTarget(fields.owner) : null,
      purpose: fields.purpose || null,
      inputs: splitList(fields.inputs),
      outputs: splitList(fields.outputs),
      depends: splitList(fields.depends),
      usedBy: splitList(fields['used-by']),
      dbRead: splitList(fields['db-read']),
      dbWrite: splitList(fields['db-write']),
      dbWriteVia,
      dbTxn: splitList(fields['db-txn']),
      doctrine: splitList(fields.doctrine),
      impactAreas: splitList(fields['impact-areas']),
      version: fields.version || null
    };

    // Garde-fou : une table déclarée à la fois en écriture directe (@db-write)
    // et déléguée (@db-write-via:X) est un double-compte — elle fausse le
    // dénombrement des écrivains directs par table (cf. audit monorepo §4,
    // bug trouvé sur parcel-operations.js). On le signale plutôt que de
    // trancher silencieusement dans un sens ou l'autre.
    const delegatedTables = new Set(dbWriteVia.flatMap(e => e.tables));
    const overlap = node.dbWrite.filter(t => delegatedTables.has(t));
    if (overlap.length) {
      node.dbWriteViaOverlapWarning =
        `${file}: table(s) déclarée(s) à la fois en @db-write direct et @db-write-via -> ${overlap.join(', ')}`;
    }

    nodes.push(node);
    if (node.role) roleToFile.set(node.role, file);
  }

  const nodeIds = new Set(nodes.map(n => n.id));
  const tableNodes = new Map();
  const doctrineNodes = new Map();
  const impactNodes = new Map();

  function addTableNode(table) {
    const id = `db:${table}`;
    if (!tableNodes.has(id)) tableNodes.set(id, { id, type: 'db-table', table });
    return id;
  }

  function addDoctrineNode(doctrine) {
    const id = `doctrine:${doctrine}`;
    if (!doctrineNodes.has(id)) doctrineNodes.set(id, { id, type: 'doctrine', doctrine });
    return id;
  }

  function addImpactNode(area) {
    const id = `impact:${area}`;
    if (!impactNodes.has(id)) impactNodes.set(id, { id, type: 'impact-area', area });
    return id;
  }

  // Fichiers et modules réels cités par les en-têtes mais hors périmètre des en-têtes.
  const repoFileNodes = new Map();
  const externalNodes = new Map();
  const packageJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const packages = new Set([
    ...Object.keys(packageJson.dependencies || {}),
    ...Object.keys(packageJson.devDependencies || {}),
    ...Object.keys(packageJson.optionalDependencies || {}),
  ]);

  // Fiches feature : un en-tête peut nommer la feature consommatrice ou l'équipe propriétaire.
  const featureNodes = new Map();
  const featureDir = path.join(ROOT, 'features');
  const declared = new Map();
  for (const file of fs.existsSync(featureDir) ? fs.readdirSync(featureDir).filter(f => f.endsWith('.feature.js')).sort() : []) {
    const card = require(path.join(featureDir, file));
    if (card.owner && !declared.has(card.owner)) declared.set(card.owner, { id: `owner:${card.owner}`, type: 'owner', name: card.owner });
    declared.set(card.name, { id: `feature:${card.name}`, type: 'feature', name: card.name });
  }

  function resolveDeclared(target) {
    const node = declared.get(String(target).replace(/\s+feature$/, '').trim());
    if (!node) return null;
    featureNodes.set(node.id, node);
    return node.id;
  }

  function resolveRepoFile(target, from) {
    for (const candidate of pathCandidates(target, from)) {
      if (nodeIds.has(candidate)) return candidate;
      const full = path.join(ROOT, candidate);
      if (candidate && !candidate.startsWith('..') && !path.isAbsolute(candidate)
        && fs.existsSync(full) && fs.statSync(full).isFile()) {
        if (!repoFileNodes.has(candidate)) repoFileNodes.set(candidate, { id: candidate, type: 'repo-file', file: candidate });
        return candidate;
      }
    }
    return null;
  }

  function resolveCodeTarget(target, from) {
    if (nodeIds.has(target)) return target;
    const external = externalTarget(target, packages);
    if (external) {
      if (!externalNodes.has(external)) externalNodes.set(external, { id: external, type: 'external', name: target });
      return external;
    }
    const repoFile = resolveRepoFile(target, from);
    if (repoFile) return repoFile;
    if (!roleToFile.has(target)) {
      const declaredNode = resolveDeclared(target);
      if (declaredNode) return declaredNode;
    }
    if (fileSet.has(target)) return target;
    if (roleToFile.has(target)) return roleToFile.get(target);

    const clean = normalizeTarget(target);
    const base = path.basename(clean);
    const baseMatches = basenameToFiles.get(base) || [];
    const nodeMatches = baseMatches.filter(file => nodeIds.has(file));

    if (nodeMatches.length === 1) return nodeMatches[0];

    if (baseMatches.length > 1 && !clean.includes('/')) {
      const boutique = baseMatches.filter(file => file.startsWith('public/boutique/js/'));
      if (boutique.length === 1 && nodeIds.has(boutique[0])) return boutique[0];
      const route = baseMatches.filter(file => file.startsWith('routes/'));
      if (route.length === 1 && nodeIds.has(route[0])) return route[0];
      const service = baseMatches.filter(file => file.startsWith('services/'));
      if (service.length === 1 && nodeIds.has(service[0])) return service[0];
    }

    if (!clean.includes('/') && !clean.endsWith('.js')) {
      return roleToFile.get(clean) || clean;
    }

    return clean;
  }

  for (const node of nodes) {
    if (node.owner) {
      rawEdges.push({ from: node.id, to: resolveCodeTarget(node.owner, node.id), type: 'owned-by', label: node.owner });
    }
    for (const dep of node.depends) {
      rawEdges.push({ from: node.id, to: resolveCodeTarget(dep, node.id), type: 'depends', label: dep });
    }
    for (const consumer of node.usedBy) {
      rawEdges.push({ from: resolveCodeTarget(consumer, node.id), to: node.id, type: 'uses', label: consumer });
    }
    for (const table of node.dbRead) {
      rawEdges.push({ from: node.id, to: addTableNode(table), type: 'db-read', label: table });
    }
    for (const table of node.dbWrite) {
      rawEdges.push({ from: node.id, to: addTableNode(table), type: 'db-write', label: table });
    }
    for (const entry of node.dbWriteVia) {
      for (const table of entry.tables) {
        rawEdges.push({ from: node.id, to: addTableNode(table), type: 'db-write-via', label: table, via: entry.via });
      }
    }
    for (const doctrine of node.doctrine) {
      rawEdges.push({ from: node.id, to: addDoctrineNode(doctrine), type: 'doctrine', label: doctrine });
    }
    for (const area of node.impactAreas) {
      rawEdges.push({ from: node.id, to: addImpactNode(area), type: 'impact', label: area });
    }
  }

  const seen = new Set();
  const edges = [];
  for (const edge of rawEdges) {
    if (!edge.from || !edge.to) continue;
    const id = edgeId(edge);
    if (seen.has(id)) continue;
    seen.add(id);
    edges.push(edge);
  }

  const allNodes = [
    ...nodes,
    ...tableNodes.values(),
    ...doctrineNodes.values(),
    ...impactNodes.values(),
    ...repoFileNodes.values(),
    ...externalNodes.values(),
    ...featureNodes.values()
  ];

  const graphNodeIds = new Set(allNodes.map(n => n.id));
  const unresolvedCodeEdges = edges.filter(edge => {
    if (edge.to.startsWith('db:') || edge.to.startsWith('doctrine:') || edge.to.startsWith('impact:')) return false;
    if (edge.from.startsWith('db:') || edge.from.startsWith('doctrine:') || edge.from.startsWith('impact:')) return false;
    return !graphNodeIds.has(edge.to) || !graphNodeIds.has(edge.from);
  });

  const liteWithoutOwner = nodes.filter(n => n.headerType === 'lite' && !n.owner).map(n => n.file);
  const fullNodes = nodes.filter(n => n.headerType === 'full');
  const liteNodes = nodes.filter(n => n.headerType === 'lite');

  const interventionIndex = {};
  for (const node of nodes) {
    const adjacent = edges.filter(edge => edge.from === node.id || edge.to === node.id);
    const ownerTarget = node.owner ? resolveCodeTarget(node.owner) : null;
    interventionIndex[node.id] = {
      role: node.role,
      domain: node.domain,
      criticality: node.criticality,
      headerType: node.headerType,
      owner: ownerTarget,
      purpose: node.purpose,
      directDependsOn: adjacent.filter(e => e.from === node.id && e.type === 'depends').map(e => e.to),
      directUsedBy: adjacent.filter(e => e.to === node.id && e.type === 'uses').map(e => e.from),
      ownedFiles: adjacent.filter(e => e.to === node.id && e.type === 'owned-by').map(e => e.from),
      dbRead: node.dbRead,
      dbWrite: node.dbWrite,
      dbWriteVia: node.dbWriteVia,
      doctrines: node.doctrine,
      impactAreas: node.impactAreas,
      mustCheck: Array.from(new Set([
        ...(ownerTarget ? [ownerTarget] : []),
        ...adjacent
          .filter(e => ['depends', 'uses', 'owned-by'].includes(e.type))
          .map(e => (e.from === node.id ? e.to : e.from))
          .filter(id => graphNodeIds.has(id)),
        ...node.impactAreas.map(area => `impact:${area}`),
        ...node.doctrine.map(doc => `doctrine:${doc}`),
        ...node.dbRead.map(table => `db:${table}`),
        ...node.dbWrite.map(table => `db:${table}`),
        ...node.dbWriteVia.flatMap(entry => entry.tables.map(table => `db:${table}`))
      ])).sort()
    };
  }

  const dbWriteViaOverlapWarnings = nodes
    .map(n => n.dbWriteViaOverlapWarning)
    .filter(Boolean);

  // Multipropriété d'écriture, mesurée sur les seuls écrivains directs
  // (edges type 'db-write') — les délégations ('db-write-via') ne comptent
  // pas comme un écrivain de plus pour la table cible, seul le service
  // délégataire l'est déjà via ses propres edges db-write. Répond
  // directement à l'audit monorepo §4 : distingue enfin W de W-via.
  const directWritersByTable = {};
  for (const edge of edges) {
    if (edge.type !== 'db-write') continue;
    const table = edge.label;
    (directWritersByTable[table] = directWritersByTable[table] || new Set()).add(edge.from);
  }
  const multiWriterTables = Object.entries(directWritersByTable)
    .filter(([, writers]) => writers.size >= 2)
    .map(([table, writers]) => ({ table, writerCount: writers.size, writers: Array.from(writers).sort() }))
    .sort((a, b) => b.writerCount - a.writerCount || a.table.localeCompare(b.table));

  const graph = {
    version: '2026-06',
    source: '@komerce-arch and @komerce-arch-lite headers',
    scanRoots: SCAN_ROOTS,
    totals: {
      scannedCodeFiles: files.length,
      filesWithFullHeaders: fullNodes.length,
      filesWithLiteHeaders: liteNodes.length,
      filesWithAnyHeaders: nodes.length,
      filesWithoutHeaders: filesWithoutHeaders.length,
      filesWithMisplacedHeaders: filesWithMisplacedHeaders.length,
      liteWithoutOwner: liteWithoutOwner.length,
      graphNodes: allNodes.length,
      edges: edges.length,
      dbTables: tableNodes.size,
      doctrines: doctrineNodes.size,
      impactAreas: impactNodes.size,
      unresolvedCodeEdges: unresolvedCodeEdges.length,
      dbWriteViaOverlapWarnings: dbWriteViaOverlapWarnings.length,
      multiWriterTables: multiWriterTables.length
    },
    byDomain: groupCount(nodes, n => n.domain),
    byLayer: groupCount(nodes, n => n.layer),
    byCriticality: groupCount(nodes, n => n.criticality),
    nodes: allNodes,
    edges,
    interventionIndex,
    dbWriteViaOverlapWarnings,
    multiWriterTables,
    unresolvedCodeEdges,
    filesWithoutHeaders,
    filesWithMisplacedHeaders,
    liteWithoutOwner
  };

  fs.mkdirSync(DOCS, { recursive: true });
  writeProjection([path.join(DOCS, 'komerce-arch-header-graph.json'), JSON.stringify(graph, null, 2) + '\n']);

  const criticalFiles = nodes
    .filter(n => ['critical', 'high'].includes(n.criticality))
    .sort((a, b) => (a.criticality === b.criticality ? a.file.localeCompare(b.file) : a.criticality.localeCompare(b.criticality)))
    .map(n => `- ${n.file} — ${n.role || 'no-role'} (${n.domain || 'unknown'}, ${n.criticality || 'unknown'}, ${n.headerType})`);

  const liteRows = liteNodes
    .sort((a, b) => a.file.localeCompare(b.file))
    .slice(0, 160)
    .map(n => `- ${n.file} -> owner ${n.owner || '@missing'} (${n.role || 'no-role'})`);

  const dbWrites = edges
    .filter(e => e.type === 'db-write')
    .sort((a, b) => `${a.label}${a.from}`.localeCompare(`${b.label}${b.from}`))
    .slice(0, 120)
    .map(e => `- WRITE ${e.from} -> ${e.label}`);

  const dbWritesVia = edges
    .filter(e => e.type === 'db-write-via')
    .sort((a, b) => `${a.label}${a.from}`.localeCompare(`${b.label}${b.from}`))
    .slice(0, 120)
    .map(e => `- WRITE ${e.from} -> ${e.label} (via ${e.via})`);

  const multiWriterRows = multiWriterTables
    .slice(0, 60)
    .map(m => `- ${m.table}: ${m.writerCount} écrivains directs — ${m.writers.join(', ')}`);

  const overlapRows = dbWriteViaOverlapWarnings.map(w => `- ${w}`);

  const unresolvedRows = unresolvedCodeEdges
    .sort((a, b) => `${a.from}${a.to}${a.type}`.localeCompare(`${b.from}${b.to}${b.type}`))
    .slice(0, 120)
    .map(e => `- ${e.type}: ${e.from} -> ${e.to} (${e.label})`);

  const uncoveredRows = filesWithoutHeaders
    .slice(0, 160)
    .map(file => `- ${file}`);

  const misplacedRows = filesWithMisplacedHeaders
    .slice(0, 160)
    .map(file => `- ${file} — header @komerce-arch present mais shebang/code place avant le bloc. Fix : shebang en ligne 1, header juste apres, 'use strict' apres le header.`);

  const md = [];
  md.push('# Komerce Architecture Header Graph');
  md.push('');
  md.push(`Version: ${graph.version} (artefact deterministe — fonction pure des headers)`);
  md.push('');
  md.push('This graph is generated from `@komerce-arch` and `@komerce-arch-lite` headers. Do not edit it by hand; update headers, then regenerate.');
  md.push('');
  md.push('## Totals');
  md.push('');
  md.push(`- Scanned code files: ${graph.totals.scannedCodeFiles}`);
  md.push(`- Files with full headers: ${graph.totals.filesWithFullHeaders}`);
  md.push(`- Files with lite headers: ${graph.totals.filesWithLiteHeaders}`);
  md.push(`- Files with any headers: ${graph.totals.filesWithAnyHeaders}`);
  md.push(`- Files without headers: ${graph.totals.filesWithoutHeaders}`);
  md.push(`- Files with misplaced headers (shebang/code before block): ${graph.totals.filesWithMisplacedHeaders}`);
  md.push(`- Lite headers without owner: ${graph.totals.liteWithoutOwner}`);
  md.push(`- Graph nodes: ${graph.totals.graphNodes}`);
  md.push(`- Edges: ${graph.totals.edges}`);
  md.push(`- DB tables: ${graph.totals.dbTables}`);
  md.push(`- Doctrines: ${graph.totals.doctrines}`);
  md.push(`- Impact areas: ${graph.totals.impactAreas}`);
  md.push(`- Unresolved code edges: ${graph.totals.unresolvedCodeEdges}`);
  md.push(`- Tables multi-écrivains directs (>=2): ${graph.totals.multiWriterTables}`);
  md.push(`- Avertissements db-write / db-write-via en chevauchement: ${graph.totals.dbWriteViaOverlapWarnings}`);
  md.push('');

  pushSortedList(md, 'Domains', Object.entries(graph.byDomain).sort().map(([domain, count]) => `- ${domain}: ${count}`));
  pushSortedList(md, 'Layers', Object.entries(graph.byLayer).sort().map(([layer, count]) => `- ${layer}: ${count}`));
  pushSortedList(md, 'Critical And High Files', criticalFiles);
  pushSortedList(md, 'Lite Aggregated Files', liteRows);
  pushSortedList(md, 'DB Write Edges', dbWrites);
  pushSortedList(md, 'DB Write-Via Edges (délégation déclarée)', dbWritesVia);
  pushSortedList(md, 'Multi-Writer Tables (>=2 écrivains directs, hors délégations)', multiWriterRows);
  pushSortedList(md, 'DB Write / Write-Via Overlap Warnings', overlapRows);
  pushSortedList(md, 'Unresolved Code Edges', unresolvedRows);
  pushSortedList(md, 'Files Still Without Headers Or Aggregation', uncoveredRows);
  pushSortedList(md, 'Files With Misplaced Headers (Shebang/Code Before Block)', misplacedRows);

  md.push('## Intervention Rule');
  md.push('');
  md.push('Before modifying a structural file, open `docs/komerce-arch-header-graph.json`, read `interventionIndex["<file>"]`, then check every `mustCheck` target before editing.');
  md.push('');
  md.push('For a lite file, follow its `owner` edge first. If no owner exists, stop and classify the file before editing.');
  md.push('');
  md.push('When a file starts reading/writing DB tables, update `@db-read`, `@db-write`, and `@db-txn` before regenerating this graph.');
  md.push('');

  writeProjection([path.join(DOCS, 'KOMERCE_ARCH_HEADER_GRAPH.md'), md.join('\n')]);

  console.log(`Generated graph: ${fullNodes.length} full, ${liteNodes.length} lite, ${edges.length} edges, ${filesWithoutHeaders.length} uncovered, ${filesWithMisplacedHeaders.length} misplaced`);
}

main();
