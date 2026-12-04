'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const fs=require('fs');
const path=require('path');
const workspace=fs.readFileSync(path.join(__dirname,'..','..','public','dashboards','canonical','js','sourcing-workspace.js'),'utf8');
const decision=fs.readFileSync(path.join(__dirname,'..','..','public','dashboards','canonical','js','sourcing-workspace-decision.js'),'utf8');
const sourcingWorkspace=require('../../public/dashboards/canonical/js/sourcing-workspace');

test('Sourcing garde Hero + décisions puis ses vrais outils métier',()=>{
  expect(workspace).toContain("data-workspace-kind', 'sourcing");
  expect(workspace).toContain("'SOURCING'");
  expect(workspace).toContain("'Acquisition fournisseurs'");
  expect(workspace).toContain('function renderCandidates(');
  const headerStart=workspace.indexOf('function createHeader');
  const headerSource=workspace.slice(headerStart, workspace.indexOf('function createSection', headerStart));
  expect(headerSource).not.toContain('Cockpit des imports');
  expect(headerSource).not.toContain('Catalogue global');
  expect(headerSource).not.toContain('Diagnostic technique');

  const start=decision.indexOf('function renderMetricOverview');
  const renderSource=decision.slice(start, decision.indexOf('function decorateUi', start));
  expect(fs.readFileSync(path.join(__dirname,'..','..','public','dashboards','canonical','js','import-runtime.js'),'utf8')).toContain("tab('sources', 'Sources'");
  expect(decision).toContain('No artificial source decisions from scanned/WATCH totals');
  expect(renderSource).not.toContain('SummaryCards.render');

  expect(workspace).toContain('renderCandidates(rootNode');
  expect(workspace).toContain('renderImports(rootNode');
  expect(workspace).toContain('renderPortfolio(rootNode');
  expect(workspace).toContain('renderSuppliers(rootNode');
});

test('Sourcing V43 embedded confirms the commercial pair only, and rereads the exact candidate',()=>{
  const start=workspace.indexOf('async function classifyBoutique(');
  const classification=workspace.slice(start,workspace.indexOf('function renderCandidates(',start));
  expect(classification).toContain("path + '/boutique-category-options'");
  expect(classification).toContain('data.candidate_ref !== row.candidate_ref');
  expect(classification).toContain("path + '/confirm-boutique-category'");
  expect(classification).toContain("method:'POST', body:{category:pair.category,subcategory:pair.subcategory}");
  expect(classification).toContain("review?.status !== 'CONFIRMED' || review.category !== pair.category || review.subcategory !== pair.subcategory");
  expect(classification).toContain("ENDPOINT + '?candidate_ref=' + encodeURIComponent(row.candidate_ref)");
  expect(classification).not.toMatch(/customs|douane|tariff/i);
  expect(workspace).toContain("if (context.embedded && !row.product_ref && row.supplier_category");
  expect(workspace).toContain("'/admin/workspaces/catalog?search='");
  expect(workspace).not.toContain('Catégorie Komerce ·');
});

test('commercial or customs classification is not a supplier-data remedy',()=>{
  const row={state:'scanned',purchase_price:10,currency:'EUR',scan_result:{sourcing_decision:'TEST'},supplier_category:'Lights'};
  expect(sourcingWorkspace.sourcingRemedy(row)).toBeNull();
  expect(sourcingWorkspace.sourcingRemedy({...row,purchase_price:null}).key).toBe('update-candidate');
  expect(sourcingWorkspace.sourcingRemedy({...row,scan_result:null}).key).toBe('scan-candidate');
});

test('promotion UI is limited to scanned TEST candidates without an existing product',()=>{
  expect(sourcingWorkspace.candidatePromotionEligible({state:'scanned',scan_result:{sourcing_decision:'TEST'}})).toBe(true);
  expect(sourcingWorkspace.candidatePromotionEligible({state:'scanned',scan_result:{sourcing_decision:'WATCH'}})).toBe(false);
  expect(sourcingWorkspace.candidatePromotionEligible({state:'quarantined',scan_result:{sourcing_decision:'TEST'}})).toBe(false);
  expect(sourcingWorkspace.candidatePromotionEligible({state:'scanned',product_ref:'KPR-000001',scan_result:{sourcing_decision:'TEST'}})).toBe(false);
  expect(sourcingWorkspace.candidatePromotionEligible({state:'scanned',scan_result:{sourcing_decision:'EXCLUDED'}})).toBe(false);
});
