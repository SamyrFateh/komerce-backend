/**
 * @komerce-arch
 * @role          lab-external-mocks-fixtures
 * @domain        infrastructure
 * @layer         tooling
 * @criticality   high
 * @inputs        scripts/lab/fixtures/<prestataire>/<scénario>.json, LAB_SCENARIO_<PRESTATAIRE>
 * @outputs       route simulée (statut, corps, délai, hang) pour un appel sortant
 * @depends       scripts/lab/external-mocks/handlers.js
 * @used-by       scripts/lab/external-mocks/index.js, tests/unit/lab-external-mocks.test.js
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      no_real_external_traffic_in_lab, default_deny
 * @impact-areas  developer-workflow, testing
 * @version       2026-12-v1
 */
'use strict';

const fs = require('fs');
const path = require('path');
const handlers = require('./handlers');

const FIXTURES_DIR = path.resolve(__dirname, '..', 'fixtures');
const NAME_RE = /^[a-z0-9_]+$/i;
const cache = new Map();

function scenarioName(provider, env = process.env) {
  return String(env[`LAB_SCENARIO_${provider.toUpperCase().replace(/-/g, '_')}`] || 'nominal').trim();
}

function loadScenario(provider, name, dir = FIXTURES_DIR) {
  if (!NAME_RE.test(name)) return null;
  const file = path.join(dir, provider, `${name}.json`);
  if (!cache.has(file)) {
    try { cache.set(file, JSON.parse(fs.readFileSync(file, 'utf8'))); } catch (_) { cache.set(file, null); }
  }
  return cache.get(file);
}

function pathMatches(pattern, p) {
  if (pattern === '*' || pattern === undefined) return true;
  if (pattern.startsWith('re:')) return new RegExp(pattern.slice(3)).test(p);
  if (pattern.endsWith('*')) return p.startsWith(pattern.slice(0, -1));
  return p === pattern;
}

function routeMatches(route, ctx) {
  if (route.method && route.method !== '*' && route.method.toUpperCase() !== ctx.method) return false;
  if (route.host && route.host !== ctx.host) return false;
  if (!pathMatches(route.path, ctx.path)) return false;
  if (route.bodyIncludes && !String(ctx.rawBody || '').includes(route.bodyIncludes)) return false;
  return true;
}

function lookup(obj, dotted) {
  return String(dotted).split('.').reduce((acc, k) => (acc == null ? undefined : acc[k]), obj);
}

let seq = 0;
function resolveToken(expr, ctx) {
  const [source, asInt] = expr.trim().split('|');
  let value;
  if (source === 'seq') value = ++seq;
  else if (source.startsWith('path.')) value = ctx.segments[Number(source.slice(5))];
  else if (source.startsWith('query.')) value = ctx.query[source.slice(6)];
  else if (source.startsWith('form.')) value = ctx.form[source.slice(5)];
  else if (source.startsWith('body.')) value = lookup(ctx.json, source.slice(5));
  if (asInt === 'int') return Number(value);
  return value === undefined ? '' : value;
}

function render(node, ctx) {
  if (typeof node === 'string') {
    const whole = node.match(/^\{\{([^}]+)\}\}$/);
    if (whole) return resolveToken(whole[1], ctx);
    return node.replace(/\{\{([^}]+)\}\}/g, (_, expr) => String(resolveToken(expr, ctx)));
  }
  if (Array.isArray(node)) return node.map((n) => render(n, ctx));
  if (node && typeof node === 'object') return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, render(v, ctx)]));
  return node;
}

function buildContext({ method, host, path: p, search = '', rawBody = null }) {
  let json = null;
  let form = {};
  if (rawBody) {
    try { json = JSON.parse(rawBody); } catch (_) { try { form = Object.fromEntries(new URLSearchParams(rawBody)); } catch (__) { form = {}; } }
  }
  return {
    method: String(method || 'GET').toUpperCase(), host, path: p, rawBody,
    segments: p.split('/').filter(Boolean),
    query: Object.fromEntries(new URLSearchParams(search)), json, form,
  };
}

/** @returns {{scenario:string, route:object|null, reason?:string}} */
function resolve(provider, ctx, env = process.env, dir = FIXTURES_DIR) {
  const scenario = scenarioName(provider, env);
  const file = loadScenario(provider, scenario, dir);
  if (!file) return { scenario, route: null, reason: 'scenario_unknown' };
  const base = file.extends ? loadScenario(provider, file.extends, dir) : null;
  const routes = [...(file.routes || []), ...((base && base.routes) || [])];
  const route = routes.find((r) => routeMatches(r, ctx)) || null;
  return { scenario, route, reason: route ? undefined : 'no_fixture_for_route' };
}

/** @returns {{status:number, body:any, delayMs:number, hang:boolean}} */
function respond(route, ctx) {
  if (route.hang) return { status: null, body: null, delayMs: 0, hang: true };
  const out = route.handler ? handlers.run(route.handler, ctx) : { status: route.status || 200, body: render(route.body, ctx) };
  return { status: out.status, body: out.body, delayMs: Number(route.delayMs) || 0, hang: false };
}

module.exports = { resolve, respond, buildContext, scenarioName, FIXTURES_DIR };
