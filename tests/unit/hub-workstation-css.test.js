/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const fs=require('fs');
const path=require('path');
const css=fs.readFileSync(path.join(__dirname,'../../public/dashboards/canonical/css/hub-workstation.css'),'utf8');
const focusCss=fs.readFileSync(path.join(__dirname,'../../public/dashboards/canonical/css/hub-agent-workspace-focus.css'),'utf8');

describe('Hub — navigation Direction et commentaire d’étape terminée',()=>{
  test('la Direction dispose de toute la largeur, sans réduire le Kanban',()=>{
    expect(css).toContain('[data-hub-active-branch="direction"] .hlc-director-body');
    expect(css).toContain('max-height:none;');
    expect(css).toContain('overflow:visible;');
    expect(css).toContain('.kmc-hub-app-branch[data-hub-branch="direction"]');
  });
  test('la publication reste visible sur étape grisée, avec focus clavier',()=>{
    expect(css).toContain('.kmc-hub-board-menu-action.is-comment');
    expect(css).toContain('is-comment:focus-visible');
    expect(css).toContain('background:#edf7fd');
  });
  test('colonnes du Kanban alignées en haut, identité légèrement élargie',()=>{
    expect(focusCss).toContain('.kmc-hub-app .kmc-hub-global-table th:first-child {width:282px;}');
    expect(focusCss).toContain('.kmc-hub-app .kmc-hub-global-table tbody td {vertical-align:top;}');
    expect(focusCss).toContain('.kmc-hub-app .kmc-hub-global-table tbody td:first-child {padding-top:14px;}');
  });
  test('les trois onglets restent utilisables à 390 px',()=>{
    expect(css).toContain('grid-template-columns:repeat(3,minmax(0,1fr))');
    expect(css).toContain('.kmc-hub-app .kmc-hub-app-branch-copy small {display:none;}');
  });
});

test('Hub H1 : relief, onglet actif et récapitulatif non intrusif',()=>{
  expect(css).toMatch(/\.kmc-hub-po-visual \.hlc-btn\.is-primary \{background-color:#1765ad;background-image:linear-gradient/);
  expect(css).toContain('border-bottom:3px solid #929da7');
  expect(css).toContain('.kmc-hub-po-v8-tab:has(button[aria-pressed=true])');
  expect(css).toContain('.kmc-hub-po-context[hidden]{display:none}');
  expect(css).toContain('.kmc-hub-po-context-toggle[aria-expanded=true]::after');
});

test('Hub focus: la largeur de la navigation est libérée et le tableau reste borné',()=>{
  expect(focusCss).toContain('--kmc-shell-sidebar-width:0px');
  expect(focusCss).toContain('#canonical-admin-root.kmc-hub-app{box-sizing:border-box;width:100%;max-width:none;margin:0;}');
  expect(css).toContain('max-height:min(32vh,300px);overflow:auto');
});

test('le Kanban historique reste masqué sans dérogation CSS',()=>{
  expect(css).toContain('.kmc-hub-board-scroll[hidden][hidden]{display:none}');
  expect(css).not.toContain('display:none!important');
});
