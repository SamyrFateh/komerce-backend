/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const fs=require('fs'),path=require('path');
const ui=require('../../public/dashboards/canonical/js/relay-pickup-session');
test('V42: les contrôles de retrait restent explicites et le refus n efface pas la session',()=>{
  expect(ui.messageFor({code:'PICKUP_SESSION_ITEM_OUT_OF_SCOPE'})).toContain('pas à remettre');
  expect(ui.messageFor({code:'PICKUP_SESSION_ITEM_DUPLICATE'})).toContain('déjà scanné');
  const source=fs.readFileSync(path.join(__dirname,'../../public/dashboards/canonical/js/relay-pickup-session.js'),'utf8');
  expect(source).toContain('scanChain=scanChain.then');
  expect(source).toContain('if(!session||finishing||pendingScans||confirmButton.disabled)return;');
  expect(source).toContain('if(!session||finishing||pendingScans)return;');
});

test('V2 local attestation is an explicit action within the already opened client session',()=>{
  const source=fs.readFileSync(path.join(__dirname,'../../public/dashboards/canonical/js/relay-pickup-session.js'),'utf8');
  expect(source).toContain("queueScan('ARTICLE:'+unit.article_reference)");
  expect(source).toContain('unit.local_unit&&!unit.selected');
  expect(ui.messageFor({code:'PICKUP_V2_RECEIPT_COVERAGE_INVALID'})).toContain('incohérente');
});
