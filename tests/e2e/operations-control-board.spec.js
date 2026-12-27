/**
 * @e2e operations-control-board.spec.js
 * @feature dashboard (Operations)
 * @brief Revue déterministe du tableau logistique client → relais.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');

const CANONICAL = path.join(__dirname, '..', '..', 'public', 'dashboards', 'canonical');
const ORIGIN = 'http://komerce.test';
const index = fs.readFileSync(path.join(CANONICAL, 'index.html'), 'utf8');
const CSS = [...index.matchAll(/href="\/dashboards\/canonical\/css\/([^"?]+)\.css/g)].map(m => m[1]);

const stages = [
  ['ORDER','Commande'],['PURCHASING','Achats fournisseurs'],['SUPPLIER','Fournisseur'],
  ['HUB_RECEIVING','Réception HUB'],['HUB_CONTROL','Contrôle HUB'],['FORWARDER','Transitaire'],
  ['TRANSPORT','Transport'],['CUSTOMS','Douane'],['RELAY','Relais'],
];

const order = (reference, health, summary, envelope, lineage) => ({
  order_reference: reference,
  health,
  split: false,
  exceptions: summary ? [{ code: 'cause', summary, owner_role: 'operations' }] : [],
  envelope: envelope || { type: 'ORDER', refs: [reference] },
  lineage: lineage || { purchase_orders: [], hub_units: [], parcels: [] },
  transitions: [{ status: 'confirmed', at: '2026-10-30T09:00:00Z' }, { status: 'paid', at: '2026-10-29T09:00:00Z' }],
});

const payload = {
  kpis: [
    { key:'cmds_aujourdhui', value:4, unit:'count', data_quality:{} },
    { key:'retards_critiques', value:1, unit:'count', data_quality:{} },
  ],
  active_orders: [],
  critical_delays: [],
  work_queues: {
    pending_cash: [{ id: 'o1', reference: 'CMD-CASH-1', status: 'pending', payment_mode: 'cash', total_kmf: 12000 }],
    pending_cash_shown: 1, pending_cash_total: 3,
    ready_for_parcel: [{ id: 'o2', reference: 'CMD-PARCEL-1', status: 'confirmed', payment_mode: 'card', total_kmf: 8000 }],
    ready_for_parcel_shown: 1, ready_for_parcel_total: 1,
    to_order: [{ id: 'o3', reference: 'CMD-ORDER-1', status: 'confirmed', payment_mode: 'card', total_kmf: 5000, next_action: { key: 'order', label: 'À commander', actionable: true } }],
    to_order_shown: 1, to_order_total: 1,
    awaiting_hub_reception: [{ id: 'o4', reference: 'CMD-WAIT-1', status: 'ordered', payment_mode: 'card', total_kmf: 6000, next_action: { key: 'await_hub_reception', label: 'En attente de réception Hub (2/5)', actionable: false } }],
    awaiting_hub_reception_shown: 1, awaiting_hub_reception_total: 1,
  },
  signals: [],
  control_chain: {
    stages: stages.map(([key,label]) => ({ key, label })),
    structural_alerts: [{
      stage:'PURCHASING', health:'RED', reason_code:'supplier_payment_blocked',
      summary:'Paiement fournisseur bloqué', owner_role:'finance',
      order_count:3, order_references:['K-104829','K-104833','K-104840'],
    }],
    by_stage: {
      ORDER:[order('K-104901','GREEN'),order('K-104907','GREEN')],
      PURCHASING:[order('K-104829','RED'),order('K-104833','RED'),order('K-104840','RED'),order('K-104852','GREEN')],
      SUPPLIER:[
        order('K-104812','GREEN'),
        order(
          'K-104816',
          'ORANGE',
          'Confirmation fournisseur à surveiller',
          { type:'PURCHASE_ORDER', refs:['PO-104816'] },
          { purchase_orders:['PO-104816'], hub_units:[], parcels:[] }
        )
      ],
      HUB_RECEIVING:[order('K-104791','GREEN'),order('K-104797','ORANGE')],
      HUB_CONTROL:[
        order(
          'K-104766',
          'RED',
          'Article non conforme au contrôle HUB',
          { type:'HUB_UNIT', refs:['HU-104766'] },
          { purchase_orders:['PO-104766'], hub_units:['HU-104766'], parcels:[] }
        ),
        order('K-104772','GREEN'),
        order('K-104781','GREEN')
      ],
      FORWARDER:[order('K-104744','GREEN'),order('K-104751','GREEN')],
      TRANSPORT:[
        order('K-104701','GREEN'),
        order('K-104709','GREEN'),
        order(
          'K-104715',
          'ORANGE',
          'Transit à surveiller',
          { type:'PARCEL', refs:['P-104715'] },
          { purchase_orders:['PO-104715'], hub_units:['HU-104715'], parcels:['P-104715'] }
        )
      ],
      CUSTOMS:[order('K-104688','UNKNOWN')],
      RELAY:[order('K-104661','GREEN'),order('K-104672','GREEN')],
    },
  },
  data_quality:{ generated_at:'2026-10-08T20:00:00.000Z', warnings:[], scope_enforced:true },
};

async function mount(page) {
  await page.route(`${ORIGIN}/**`, async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/admin/operations') {
      const links = CSS.map(n => `<link rel="stylesheet" href="/dashboards/canonical/css/${n}.css">`).join('');
      return route.fulfill({
        contentType:'text/html',
        body:`<!doctype html><html lang="fr"><head><meta charset="utf-8">${links}</head>
          <body data-admin-generation="canonical"><main id="canonical-admin-root"></main>
          <script>window.KOMERCE_CANONICAL_AUTH_USER={"role":"admin"};</script>
          <script src="/dashboards/canonical/js/primitives.js"></script>
          <script src="/dashboards/canonical/js/decision-primitives.js"></script>
          <script src="/dashboards/canonical/js/cockpit-pattern.js"></script>
          <script src="/dashboards/canonical/js/dashboard-schema.js"></script>
          <script src="/dashboards/canonical/js/dashboard-renderer.js"></script>
          <script src="/dashboards/canonical/js/operations.js"></script>
          <script src="/dashboards/canonical/js/operations-decision.js"></script>
          <script src="/dashboards/canonical/js/navigation-policy-v4.js"></script>
          </body></html>`,
      });
    }
    if (url.pathname.startsWith('/dashboards/canonical/')) {
      const file = path.join(CANONICAL, url.pathname.replace('/dashboards/canonical/',''));
      return fs.existsSync(file) ? route.fulfill({ path:file }) : route.fulfill({ status:404, body:'' });
    }
    if (url.pathname === '/api/admin/dashboard/operations') {
      return route.fulfill({ contentType:'application/json', body:JSON.stringify(payload) });
    }
    return route.fulfill({ status:404, body:'' });
  });

  await page.setViewportSize({ width: 1672, height: 941 });
  await page.goto(`${ORIGIN}/admin/operations`);
  await page.evaluate(async () => {
    window.KomerceCanonicalNavigation.mount({ user:{role:'admin'}, surface:'operations', document });
    await window.KomerceCanonicalOperations.mount({
      root:document.getElementById('canonical-admin-root'),
      document,
      ui:window.KomerceCanonicalUI,
      renderer:window.KomerceDashboardRenderer,
      fetch:window.fetch.bind(window),
      adminContext:{ actor:{role:'admin'}, access:{mode:'global'} },
      contextContract:{ resolveMarketView:() => ({mode:'global'}) },
      user:{role:'admin'},
    });
  });
  await expect(page.locator('[data-dashboard-id="operations"]')).toBeVisible();
}

async function openAll(page) {
  await page.locator('.kmc-operations-all-drill').click();
  await expect(page.locator('[data-operations-drill="ALL"]')).toBeVisible();
}

test.describe('Operations — logistics control board', () => {
  test.beforeEach(async ({ page }) => mount(page));

  test('le hero logistique précède le tableau et porte l’identité Operations', async ({ page }) => {
    const header = page.locator('[data-dashboard-id="operations"] > .kmc-dashboard-header');
    await expect(page.locator('.kmc-dashboard-title')).toHaveText('Où en sont les commandes ?');
    const visual = await header.evaluate(el => {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const primary = el.parentElement.querySelector('[data-dashboard-role="primary"]');
      const title = el.querySelector('.kmc-dashboard-title');
      const t = title.getBoundingClientRect();
      return { height:r.height, minimum:parseFloat(cs.minHeight), clientHeight:el.clientHeight,
        scrollHeight:el.scrollHeight, titleInside:t.top>=r.top && t.bottom<=r.bottom,
        primaryTop:primary.getBoundingClientRect().top, viewportHeight:innerHeight,
        backgroundImage:getComputedStyle(el, '::before').backgroundImage, radius:cs.borderRadius };
    });
    // #5315: the old 150px floor wasted vertical space; the compact hero
    // must still fit its copy and leave the logistics chain in the first viewport.
    expect(visual.minimum).toBe(112);
    expect(visual.height).toBeGreaterThanOrEqual(visual.minimum);
    expect(visual.height).toBeLessThan(150);
    expect(visual.scrollHeight).toBeLessThanOrEqual(visual.clientHeight + 1);
    expect(visual.titleInside).toBe(true);
    expect(visual.primaryTop).toBeLessThan(visual.viewportHeight * .75);
    expect(visual.backgroundImage).toContain('operations-logistics-hero-gold.svg');
    expect(visual.radius).toBe('16px');
  });

  test('la hiérarchie Operations reste essentielle : Hero → résumé couleur → chaîne', async ({ page }) => {
    const order = await page.locator('[data-dashboard-id="operations"] > *').evaluateAll(nodes =>
      nodes.map(n => ({
        cls:n.className,
        id:n.id,
        role:n.getAttribute('data-dashboard-role')
      }))
    );
    const heroIndex = order.findIndex(x => x.role === 'hero');
    const attentionIndex = order.findIndex(x => x.role === 'attention');
    const primaryIndex = order.findIndex(x => x.role === 'primary');
    const secondaryIndex = order.findIndex(x => x.role === 'secondary');

    expect(heroIndex).toBeGreaterThanOrEqual(0);
    expect(attentionIndex).toBeGreaterThan(heroIndex);
    expect(primaryIndex).toBeGreaterThan(attentionIndex);
    // Aucun bloc secondaire : la chaîne est l'unique surface de supervision.
    expect(secondaryIndex).toBe(-1);
  });

  test('les files redondantes sont retirées et le dossier s’ouvre sous le flux', async ({ page }) => {
    await openAll(page);
    for (const id of ['orders-pending-cash', 'orders-to-order', 'orders-awaiting-hub-reception', 'orders-ready-for-parcel']) {
      await expect(page.locator(`#${id}`)).toHaveCount(0);
    }
    await page.locator('.kmc-control-order').first().click();
    const panel = page.locator('.kmc-control-detail-dock:not([hidden]) .kmc-control-order-detail');
    await expect(panel).toBeVisible();
    const bounds = await panel.evaluate(el => {
      const r = el.getBoundingClientRect();
      const board = el.closest('.kmc-control-chain').getBoundingClientRect();
      return { left:r.left, width:r.width, boardLeft:board.left, boardWidth:board.width, position:getComputedStyle(el).position };
    });
    expect(bounds.position).toBe('static');
    expect(Math.abs(bounds.left - bounds.boardLeft)).toBeLessThan(3);
    expect(Math.abs(bounds.width - bounds.boardWidth)).toBeLessThan(3);
    await panel.locator('.kmc-control-panel-close').click();
    await expect(panel).toHaveCount(0);
  });

  test('le récapitulatif couleur est compact et reflète uniquement la santé du tableau', async ({ page }) => {
    const attention = page.locator('.kmc-control-health-summary');
    await expect(attention).toBeVisible();
    await expect(attention.locator('.kmc-control-health-summary-item')).toHaveCount(4);

    const values = await attention.locator('.kmc-control-health-summary-item').evaluateAll(nodes =>
      nodes.map(node => ({
        label: node.querySelector('.kmc-control-health-summary-label')?.textContent?.trim(),
        value: Number(node.querySelector('.kmc-control-health-summary-value')?.textContent?.trim()),
      }))
    );
    expect(values).toEqual([
      { label:'Normal', value:13 },
      { label:'À surveiller', value:3 },
      { label:'Action requise', value:4 },
      { label:'Non déterminé', value:1 },
    ]);
  });

  test('la synthèse du processus expose six phases, sans inventer une remise ni doubler les commandes', async ({ page }) => {
    const overview = page.locator('.kmc-operations-process-overview');
    await expect(overview).toBeVisible();
    await expect(overview).toHaveAttribute('data-process-source', 'control_chain');
    const phases = overview.locator('.kmc-flow-stage');
    await expect(phases).toHaveCount(6);
    expect(await phases.locator('.kmc-flow-stage-label').allTextContents()).toEqual([
      'Commande', 'Achat fournisseur', 'Réception Hub',
      'Transport / Douane', 'Relais', 'Remise client',
    ]);
    const helpers = await phases.locator('.kmc-flow-stage-helper').allTextContents();
    expect(helpers).toEqual([
      '2 commandes positionnées', '6 commandes positionnées',
      '5 commandes positionnées', '6 commandes positionnées',
      '2 commandes positionnées', 'Non disponible ici · voir Order 360',
    ]);
    await expect(phases.nth(1)).toHaveAttribute('href', /stage=PURCHASING/);
    await expect(phases.nth(2)).toHaveAttribute('href', /stage=HUB/);
    await expect(phases.nth(3)).toHaveAttribute('href', /stage=CUSTOMS/);
    await expect(phases.nth(5)).not.toHaveAttribute('href', /./);
    await expect(page.locator('.kmc-control-stage')).toHaveCount(0);
    await expect(page.locator('.kmc-control-order')).toHaveCount(0);
    expect(await phases.locator('.kmc-flow-stage-index').allTextContents()).toEqual(['1','2','3','4','5','6']);
    await expect(overview.locator('[data-compact-phase="HANDOFF"] [data-phase-health]')).toHaveCount(0);
    const badges=await overview.locator('[data-phase-health]').allTextContents();
    expect(badges.every(value=>Number(value)>0)).toBe(true);
    expect(badges.reduce((sum,value)=>sum+Number(value),0)).toBe(21);
    await overview.locator('[data-compact-phase="PURCHASING"] [data-phase-health="RED"]').click();
    await expect(page.locator('[data-operations-drill="PURCHASING"] .kmc-control-order')).toHaveCount(3);
    await expect(page.locator('.kmc-control-order.is-critical')).toHaveCount(3);
    await expect(page.locator('.kmc-control-stage')).toHaveCount(1);
    expect(new URL(page.url()).searchParams.get('health')).toBe('RED');
    await page.locator('.kmc-control-order').first().click();
    const href=await page.locator('.kmc-control-order-open').getAttribute('href');
    expect(new URL(href,ORIGIN).searchParams.get('return_to')).toContain('stage=PURCHASING&health=RED');
    await page.locator('.kmc-operations-stage-filter a').click();
    await expect(page.locator('.kmc-control-order')).toHaveCount(0);
    expect(new URL(page.url()).searchParams.has('health')).toBe(false);
  });

  test('le manifeste distingue le total serveur de la population affichée', async ({ page }) => {
    const updated=JSON.parse(JSON.stringify(payload));
    const shown=Object.values(updated.control_chain.by_stage).reduce((sum,rows)=>sum+rows.length,0);
    updated.control_chain.population={total:shown+12,shown,limit:250,complete:false,clock:'current_active_orders',simulation_scope:'real_only'};
    await page.route(`${ORIGIN}/api/admin/dashboard/operations`, route=>route.fulfill({contentType:'application/json',body:JSON.stringify(updated)}));
    await page.locator('.kmc-operations-refresh').click();
    const label=page.locator('.kmc-operations-process-caption');
    await expect(label).toHaveAttribute('data-population-state','partial');
    await expect(label).toContainText(shown+' sur '+(shown+12)+' commandes actives');
    const badges=await page.locator('[data-phase-health]').allTextContents();
    expect(badges.reduce((sum,value)=>sum+Number(value),0)).toBe(shown);
    updated.control_chain.population.total=shown;
    updated.control_chain.population.complete=true;
    await page.locator('.kmc-operations-refresh').click();
    await expect(label).toHaveAttribute('data-population-state','complete');
    updated.control_chain.population.shown=shown+1;
    await page.locator('.kmc-operations-refresh').click();
    await expect(label).toHaveAttribute('data-population-state','unknown');
    await expect(label).toContainText('total non déterminé');
  });

  test('une phase absente ne produit ni zéro, ni drill, ni santé globale inventée', async ({ page }) => {
    const partial=JSON.parse(JSON.stringify(payload));
    delete partial.control_chain.by_stage.CUSTOMS;
    await page.route(`${ORIGIN}/api/admin/dashboard/operations`, route=>route.fulfill({contentType:'application/json',body:JSON.stringify(partial)}));
    await page.locator('.kmc-operations-refresh').click();
    const phase=page.locator('[data-compact-phase="CUSTOMS"]');
    await expect(phase).toContainText('Position indisponible');
    await expect(phase.locator('a')).toHaveCount(0);
    expect(await page.locator('.kmc-control-health-summary-value').allTextContents()).toEqual(['—','—','—','—']);
    await expect(page.locator('.kmc-operations-all-drill')).toHaveText('Voir les phases disponibles');
  });

  test('sur mobile le parcours est défilable sans retirer la Control Tower canonique', async ({ page }) => {
    await page.setViewportSize({ width:390, height:844 });
    const strip = page.locator('.kmc-operations-process-steps .kmc-flow-strip');
    await expect(strip).toBeVisible();
    const size = await strip.evaluate(el => ({
      clientWidth:el.clientWidth, scrollWidth:el.scrollWidth,
      overflowX:getComputedStyle(el).overflowX,
    }));
    expect(size.scrollWidth).toBeGreaterThan(size.clientWidth);
    expect(size.overflowX).toBe('auto');
    await expect(page.locator('.kmc-control-stage')).toHaveCount(0);
  });

  test('six phases, légende et sous-étapes à la demande', async ({ page }) => {
    await expect(page.locator('[data-compact-phase]')).toHaveCount(6);
    await expect(page.locator('.kmc-control-chain-legend-item')).toHaveCount(4);
    await page.locator('[data-compact-phase="HUB"] .kmc-flow-stage').click();
    await expect(page.locator('.kmc-control-stage')).toHaveCount(1);
    await expect(page.locator('.kmc-control-order')).toHaveCount(5);
    await expect(page.locator('.kmc-control-order-substage').first()).toContainText('Réception HUB');
    await expect(page.locator('.kmc-control-stage-icon')).toHaveCount(0);
  });

  for (const width of [1280,1440,1920]) {
    test(`les six phases tiennent sur un desktop ${width}px`, async ({page})=>{
      await page.setViewportSize({width,height:900});
      const strip=page.locator('.kmc-operations-process-steps .kmc-flow-strip');
      const geometry=await strip.evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth,height:el.getBoundingClientRect().height}));
      expect(geometry.scroll).toBeLessThanOrEqual(geometry.width+2);
      expect(geometry.height).toBeLessThanOrEqual(135);
      await expect(strip.locator('[data-compact-phase]')).toHaveCount(6);
      await expect(page.locator('.kmc-control-order')).toHaveCount(0);
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+2);
    });
  }

  test('les cartes restent compactes puis révèlent l’objet précis au clic', async ({ page }) => {
    await openAll(page);
    const warning = page.locator('.kmc-control-order.is-warning').filter({ hasText:'K-104816' });
    await expect(warning).toBeVisible();
    await expect(warning).toContainText('Point à surveiller');
    const hiddenDetails = page.locator('.kmc-control-order-detail');
    const visibleBeforeClick = await hiddenDetails.evaluateAll(nodes =>
      nodes.filter(node => !node.hidden && getComputedStyle(node).display !== 'none').length
    );
    expect(visibleBeforeClick).toBe(0);

    await warning.click();

    const detail = page.locator('.kmc-control-detail-dock:not([hidden]) .kmc-control-order-detail');
    await expect(detail).toBeVisible();
    await expect(detail).toContainText('Objet en cause');
    await expect(detail).toContainText('PO fournisseur · PO-104816');
    await expect(detail).toContainText('Confirmation fournisseur à surveiller');
    await expect(detail).toContainText('À examiner · Opérations');
    const openHref = await detail.locator('.kmc-control-order-open').getAttribute('href');
    expect(openHref.startsWith('/admin/orders/K-104816')).toBe(true);
    expect(decodeURIComponent(openHref)).toContain('return_to=/admin/operations');

    const unknown = page.locator('.kmc-control-order.is-unknown').filter({ hasText:'K-104688' });
    await expect(unknown).toBeVisible();
    await expect(page.locator('.kmc-control-structural-alert')).toHaveCount(0);
  });

  test('l’encapsulation distingue PO, unité HUB et colis avec le lineage serveur', async ({ page }) => {
    await openAll(page);
    await page.locator('.kmc-control-order.is-critical').filter({ hasText:'K-104766' }).click();
    let detail = page.locator('.kmc-control-detail-dock:not([hidden]) .kmc-control-order-detail');
    await expect(detail).toContainText('Unité HUB · HU-104766');
    await expect(detail).toContainText('PO-104766');
    await expect(detail.locator('[data-order-transitions]')).toContainText('confirmed');
    await expect(detail.locator('[data-order-transitions]')).toContainText('paid');

    await page.locator('.kmc-control-order.is-warning').filter({ hasText:'K-104715' }).click();
    detail = page.locator('.kmc-control-detail-dock:not([hidden]) .kmc-control-order-detail').last();
    await expect(detail).toContainText('Colis · P-104715');
    await expect(detail).toContainText('HU-104715');
    await expect(detail).toContainText('PO-104715');
  });

  test('aucun bloc superflu ne concurrence le tableau', async ({ page }) => {
    await expect(page.getByText('Approfondir', { exact:true })).toHaveCount(0);
    await expect(page.getByText('File d’exécution', { exact:true })).toHaveCount(0);
    await expect(page.getByText('Colis en retard critique', { exact:true })).toHaveCount(0);
    await expect(page.locator('#operations-drill')).toHaveCount(0);
    await expect(page.locator('#operations-orders')).toHaveCount(0);
    await expect(page.locator('#operations-delays')).toHaveCount(0);
    await expect(page.locator('.kmc-control-structural-alert')).toHaveCount(0);
  });


  test('pas de doublons structurels : les alertes restent dans les commandes et les compteurs', async ({ page }) => {
    await openAll(page);
    // La fixture contient un agrégat commun à trois commandes ; pas de ligne
    // supplémentaire, ni d'en-tête avant les cartes de cette phase.
    const purchasing = page.locator('[data-control-phase="PURCHASING"]');
    await expect(purchasing.locator('.kmc-control-structural-alert')).toHaveCount(0);
    await expect(purchasing).not.toContainText('3 commandes · même anomalie');
    await expect(purchasing.locator('.kmc-control-order')).toHaveCount(6);
    await expect(purchasing.locator('.kmc-control-order.is-critical')).toHaveCount(3);
    await expect(purchasing.locator('.kmc-control-stage-count')).toHaveText('6 commandes');
    // Le dossier de l'une de ces commandes reste accessible.
    await purchasing.locator('.kmc-control-order.is-critical').first().click();
    await expect(page.locator('.kmc-control-detail-dock:not([hidden]) .kmc-control-order-detail')).toBeVisible();
  });

  test('la phase conserve la sous-étape et le résumé métier visibles sans ouvrir le dossier', async ({ page }) => {
    await openAll(page);
    const supplier = page.locator('[data-control-phase="PURCHASING"] .kmc-control-order.is-warning');
    await expect(supplier.filter({ hasText:'K-104816' })).toContainText('Point à surveiller');
    await expect(supplier.filter({ hasText:'K-104816' })).toContainText('Fournisseur');
    expect(await page.locator('.kmc-control-stage-health-part').count()).toBeGreaterThan(5);
    await expect(page.locator('.kmc-control-detail-dock:not([hidden])')).toHaveCount(0);
  });

  test('une nouvelle lecture serveur fait évoluer la couleur sans inventer de statut', async ({ page }) => {
    await openAll(page);
    const affected = page.locator('.kmc-control-order').filter({ hasText:'K-104829' });
    await expect(affected).toHaveClass(/is-critical/);
    const updated = JSON.parse(JSON.stringify(payload));
    updated.control_chain.by_stage.PURCHASING[0].health = 'GREEN';
    updated.control_chain.by_stage.PURCHASING[0].exceptions = [];
    await page.route(`${ORIGIN}/api/admin/dashboard/operations`, async route => {
      await route.fulfill({ contentType:'application/json', body:JSON.stringify(updated) });
    });
    await page.locator('.kmc-operations-refresh').click();
    await expect(page.locator('.kmc-control-order').filter({ hasText:'K-104829' })).toHaveClass(/is-positive/);
  });

  test('la vue desktop 1440×900 affiche six phases et les causes lisibles à la demande', async ({ page }, testInfo) => {
    await page.setViewportSize({ width:1440, height:900 });
    await expect(page.locator('[data-compact-phase]')).toHaveCount(6);
    await page.locator('[data-compact-phase="PURCHASING"] .kmc-flow-stage').click();
    await expect(page.locator('.kmc-control-stage')).toHaveCount(1);
    await expect(page.locator('.kmc-control-order.is-warning').filter({hasText:'K-104816'}))
       .toContainText('Point à surveiller');
    await page.screenshot({ path:testInfo.outputPath('operations-living-flow-1440x900.png'), fullPage:false });
  });


  test('les alertes connues affichent le problème métier, le responsable et une preuve repliable', async ({ page }) => {
    await openAll(page);
    const updated = JSON.parse(JSON.stringify(payload));
    updated.control_chain.by_stage.PURCHASING[0].exceptions = [{
      code:'ordered_without_purchase_order',
      summary:'1 item(s) non couvert(s) par une ligne d’achat depuis 11404 min',
      owner_role:'sourcing'
    }];
    updated.control_chain.by_stage.SUPPLIER[1].exceptions = [{
      code:'supplier_payment_review',
      summary:'ambiguous · rapprochement unverified · PAYMENT_AMBIGUOUS_RECONCILIATION_REQUIRED',
      owner_role:'admin'
    }];
    updated.control_chain.by_stage.TRANSPORT[2].exceptions = [{
      code:'parcel_blocked', summary:'Statut "in_transit" depuis 8 jours (cmd K-104715)',
      owner_role:'logistics'
    }];
    await page.route(`${ORIGIN}/api/admin/dashboard/operations`, async route =>
      route.fulfill({contentType:'application/json',body:JSON.stringify(updated)}));
    await page.locator('.kmc-operations-refresh').click();

    const purchasing = page.locator('.kmc-control-order').filter({hasText:'K-104829'});
    await expect(purchasing.locator('.kmc-control-order-issue')).toHaveText('1 article sans achat fournisseur');
    await expect(purchasing.locator('.kmc-control-order-summary')).toContainText('depuis 7 j 22 h');
    await expect(purchasing.locator('.kmc-control-order-next')).toHaveText('Compléter les achats · Sourcing');
    await expect(purchasing).not.toContainText('item(s)');
    await purchasing.click();
    const proof = page.locator('.kmc-control-detail-dock:not([hidden]) .kmc-control-cause-proof');
    await expect(proof).toBeVisible();
    await proof.locator('summary').click();
    await expect(proof.locator('.kmc-control-cause-raw')).toContainText('11404 min');

    const supplier = page.locator('.kmc-control-order').filter({hasText:'K-104816'});
    await expect(supplier.locator('.kmc-control-order-issue')).toHaveText('Paiement fournisseur à vérifier');
    await expect(supplier).not.toContainText('PAYMENT_AMBIGUOUS');
    const transport = page.locator('.kmc-control-order').filter({hasText:'K-104715'});
    await expect(transport.locator('.kmc-control-order-issue')).toHaveText('Suivi transport à vérifier');
    await expect(transport.locator('.kmc-control-order-summary')).toContainText('depuis 8 j');
    await expect(transport).not.toContainText('in_transit');
  });

  test('le détail paginé retrouve toutes les commandes et refuse une population périmée', async ({ page }) => {
    const token='a'.repeat(32);
    const all=Array.from({length:26},(_,i)=>({...order('K-PAGE-'+(i+1),'RED'),stage:'ORDER'}));
    const counts=Object.fromEntries(stages.map(([key])=>[key,{GREEN:0,ORANGE:0,RED:0,UNKNOWN:0}]));
    counts.ORDER.RED=26;
    const empty=Object.fromEntries(stages.map(([key])=>[key,[]]));
    const model=JSON.parse(JSON.stringify(payload));
    model.control_chain={stages:payload.control_chain.stages,by_stage:{...empty,ORDER:all.slice(0,1)},
      population:{total:26,shown:1,limit:1,complete:false,clock:'current_active_orders',simulation_scope:'real_only'},
      population_census:{token,stage_counts:counts}};
    let reject=false;
    await page.route('**/api/admin/dashboard/operations**', async route=>{
      const query=new URL(route.request().url()).searchParams;
      if(!query.has('chain_drill')) return route.fulfill({contentType:'application/json',body:JSON.stringify(model)});
      if(reject) return route.fulfill({status:409,contentType:'application/json',body:JSON.stringify({code:'control_chain_population_changed'})});
      expect(query.get('chain_drill')).toBe('ORDER');
      expect(query.get('health')).toBe('RED');
      expect(query.get('token')).toBe(token);
      const n=Number(query.get('page'));
      const rows=all.slice((n-1)*25,n*25);
      return route.fulfill({contentType:'application/json',body:JSON.stringify({stages:model.control_chain.stages,
        by_stage:{...empty,ORDER:rows},orders:rows,drill:{phase:'ORDER',health:'RED',page:n,page_size:25,total:26,token}})});
    });
    await page.locator('.kmc-operations-refresh').click();
    const counter=page.locator('[data-compact-phase="ORDER"] [data-phase-health="RED"]');
    await expect(counter).toHaveText('26');
    await counter.click();
    await expect(page.locator('[data-chain-pagination]')).toContainText('1–25 sur 26 commandes');
    await expect(page.locator('.kmc-control-order')).toHaveCount(25);
    await page.getByRole('button',{name:'Suivant'}).click();
    await expect(page.locator('[data-chain-pagination]')).toContainText('26–26 sur 26 commandes');
    await expect(page.locator('.kmc-control-order')).toHaveCount(1);
    await expect(page.locator('.kmc-control-order')).toContainText('K-PAGE-26');
    reject=true;
    await page.getByRole('button',{name:'Précédent'}).click();
    await expect(page.locator('#operations-control-chain')).toContainText('Population modifiée ou détail indisponible');
    await expect(page.locator('.kmc-control-order')).toHaveCount(0);
  });

  test('capture de revue 1672×941', async ({ page }, testInfo) => {
    await page.screenshot({ path:testInfo.outputPath('operations-control-board-1672x941.png'), fullPage:false });
  });
});
