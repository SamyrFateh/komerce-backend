/**
 * @test-kind e2e
 * @test-runner playwright
 * @test-requires webapp
 */
/**
 * @e2e   mobile-gestures.spec.js
 * @feature boutique-mobile
 * @brief Toute la boutique jouée au doigt, sur les tailles des téléphones Android et iPhone courants.
 *        Aucune écriture : tout envoi est refusé avant de partir, la commande n'est jamais confirmée.
 */
'use strict';
const { test, expect } = require('@playwright/test');
const { BASE_URL, IS_REMOTE, waitForGrid } = require('./helpers/boutique.helpers');
const { isChromium, swipe, tap, scrollBlockers } = require('./helpers/touch.helpers');

const PHONES = {
  chromium: [
    ['Android d’entrée de gamme', 320, 568], ['Galaxy S', 360, 640], ['Galaxy A, barres visibles', 384, 620],
    ['Redmi / Tecno', 393, 760], ['Pixel 7', 412, 839], ['Galaxy couché', 740, 340],
  ],
  webkit: [['iPhone SE', 375, 553], ['iPhone 14', 390, 664], ['iPhone 15 Pro Max', 430, 739], ['iPhone couché', 750, 342]],
};
const NAV = (label) => `#k-bnav button:has-text("${label}")`;
const TABS = [['Commandes', '#k-track-view'], ['Partages', '#k-track-view'], ['Favoris', '#k-fav-view'], ['Komerce', '#k-komerce-view']];

for (const engine of Object.keys(PHONES)) for (const [name, width, height] of PHONES[engine]) {
  test.describe(`${name} (${width} × ${height}, ${engine})`, () => {
    test.use({ viewport: { width, height } });
    const mid = { x: width / 2, y: height / 2 };
    const landscape = width > height;
    const up = (page, dy = -Math.round(height * 0.35), y = Math.round(height * 0.68)) => swipe(page, { x: mid.x, y, dy });
    const errors = [];
    test.describe.configure({ timeout: 240000 });

    test.beforeEach(async ({ page, browserName }) => {
      test.skip(!IS_REMOTE, 'Nécessite le catalogue réel');
      test.skip(browserName !== engine, `Taille jouée sur ${engine}`);
      errors.length = 0;
      page.on('pageerror', (e) => errors.push(e.message));
      await page.route('**/*', (route) => (['GET', 'HEAD', 'OPTIONS'].includes(route.request().method())
        ? route.fallback() : route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"recette_lecture_seule"}' })));
      await page.goto(BASE_URL);
      await waitForGrid(page);
      await page.waitForTimeout(900);
    });
    test.afterEach(() => { expect(errors, 'aucune erreur JavaScript').toEqual([]); });

    const cards = (page) => page.locator('#k-grid .k-cat-section').first().locator('.k-card[data-id]');
    const openCard = async (page, index) => {
      await tap(page, cards(page).nth(index).locator('.k-card-img-wrap'));
      await expect(page.locator('#k-modal-overlay')).toHaveClass(/open/);
      await page.waitForTimeout(1500);
    };
    const modalTop = (page) => page.evaluate(() => document.querySelector('.k-modal-scroll')?.scrollTop || 0);

    test('Boutique : défiler jusqu’en bas, puis passer d’un rayon à l’autre', async ({ page }) => {
      const section = page.locator('#k-grid .k-cat-section').first();
      const room = await section.evaluate((el) => el.scrollHeight - el.clientHeight);
      if (isChromium(page) && room > 20) {
        for (let i = 0; i < 9; i += 1) await up(page);
        expect(await section.evaluate((el) => el.scrollTop)).toBeGreaterThan(room - 4);
        const last = await cards(page).last().boundingBox();
        const nav = await page.locator('#k-bnav').boundingBox();
        expect(last.y + last.height, 'le dernier produit reste au-dessus du menu').toBeLessThanOrEqual(nav.y + 1);
      } else {
        expect(await scrollBlockers(page, mid.x, mid.y)).toEqual([]);
      }
      if (landscape) return;
      const chips = page.locator('#k-cats .k-cat-cutout');
      const names = await chips.allInnerTexts();
      if (isChromium(page)) {
        for (let i = 1; i < names.length; i += 1) {
          await swipe(page, { x: width * 0.85, y: mid.y + 40, dx: -width * 0.7, settle: 900 });
          await expect(chips.nth(i), `rayon ${names[i].trim()}`).toHaveClass(/active/);
        }
        await swipe(page, { x: width * 0.15, y: mid.y + 40, dx: width * 0.7, settle: 900 });
        await expect(chips.nth(names.length - 2)).toHaveClass(/active/);
      }
      await tap(page, chips.nth(1));
      await expect(chips.nth(1)).toHaveClass(/active/);
    });

    test('Carte : cœur, « + », quantité, retrait', async ({ page }) => {
      const heart = cards(page).nth(0).locator('.k-card-fav');
      await tap(page, heart); await expect(heart).toHaveClass(/liked/);
      await tap(page, heart); await expect(heart).not.toHaveClass(/liked/);
      let direct = -1;
      for (let i = 0; i < await cards(page).count() && direct < 0; i += 1) {
        const add = cards(page).nth(i).locator('.k-card-add');
        await tap(page, add.locator('.k-card-add-trigger')); await page.waitForTimeout(1500);
        if (await add.evaluate((el) => el.classList.contains('in-cart'))) direct = i;
        else if (await page.locator('#k-modal-overlay.open').count()) await tap(page, '#k-modal-close'); // options à choisir
      }
      test.skip(direct < 0, 'Aucun produit sans option dans ce catalogue');
      const add = cards(page).nth(direct).locator('.k-card-add');
      await tap(page, add.locator('.k-add-plus-ic')); await expect(add.locator('.k-add-qty')).toHaveText('2');
      await tap(page, add.locator('.k-add-minus')); await expect(add.locator('.k-add-qty')).toHaveText('1');
      await tap(page, add.locator('.k-add-minus')); await expect(add).not.toHaveClass(/in-cart/);
    });

    test('Recherche : saisir, voir les résultats, ouvrir le produit', async ({ page }) => {
      const wanted = (await cards(page).nth(1).locator('.k-card-name').innerText()).trim();
      await tap(page, '#k-search');
      await page.locator('#k-search-input').fill(wanted.split(' ')[0]);
      const result = page.locator('.k-search-item').first();
      await expect(result).toBeVisible();
      await tap(page, result);
      await expect(page.locator('#k-modal-overlay')).toHaveClass(/open/);
    });

    test('Fiche : photos, plein écran, options, lecture, fermetures', async ({ page }) => {
      await openCard(page, 1);
      const title = await page.locator('#k-modal-name').innerText();
      const total = await page.locator('.k-modal-slide').count();
      const box = await page.locator('.k-modal-img-wrap').boundingBox();
      const photo = { x: box.x + box.width / 2, y: Math.min(box.y + box.height / 2, height - 90) };
      const shift = Math.min(150, box.width * 0.4);
      const offset = () => page.evaluate(() => document.querySelector('#k-modal-carousel-track').style.transform);
      if (total > 1) {
        for (let i = 1; i < total; i += 1) { await swipe(page, { ...photo, x: photo.x + shift / 2, dx: -shift }); expect(await offset()).toContain(`-${i * 100}%`); }
        await swipe(page, { ...photo, x: photo.x + shift / 2, dx: -shift });
        expect(await offset(), 'la dernière photo résiste').toContain(`-${(total - 1) * 100}%`);
        expect(await page.locator('#k-modal-name').innerText(), 'le produit ne change pas').toBe(title);
        await swipe(page, { ...photo, x: photo.x - shift / 2, dx: shift }); expect(await offset()).toContain(`-${(total - 2) * 100}%`);
      }
      await page.touchscreen.tap(photo.x, photo.y); await page.waitForTimeout(700);
      const fs = page.locator('.k-modal-fullscreen.is-open, .k-fs.is-open, [class*=fullscreen][class*=open]').first();
      await expect(fs).toBeVisible();
      await page.goBack(); await page.waitForTimeout(700);
      await expect(fs).toBeHidden();
      await expect(page.locator('#k-modal-overlay'), 'quitter le plein écran garde la fiche').toHaveClass(/open/);

      const options = page.locator('#k-modal .k-sku:visible, #k-modal .k-vp:visible');
      if (await options.count()) { await tap(page, options.first()); }
      if (isChromium(page)) {
        const room = await page.evaluate(() => { const e = document.querySelector('.k-modal-scroll'); return e.scrollHeight - e.clientHeight; });
        for (let i = 0; i < 12; i += 1) await up(page, -Math.round(height * 0.3), Math.round(height * 0.7));
        expect(await modalTop(page), 'lecture jusqu’en bas').toBeGreaterThan(Math.min(room, 1e6) - 6);
        const before = await modalTop(page);
        if (before > 200) { await swipe(page, { x: mid.x, y: height * 0.35, dy: 90 }); await expect(page.locator('#k-modal-overlay'), 'remonter la lecture ne ferme pas').toHaveClass(/open/); }
      }
      await tap(page, '#k-modal-close');
      await expect(page.locator('#k-modal-overlay')).not.toHaveClass(/open/);

      await openCard(page, 0);
      if (!landscape) {
        await swipe(page, { ...photo, y: box.y + 60, dy: 180 });
        await expect(page.locator('#k-modal-overlay'), 'tirer vers le bas ferme').not.toHaveClass(/open/);
        await openCard(page, 0);
      }
      await page.goBack(); await page.waitForTimeout(800);
      await expect(page.locator('#k-modal-overlay'), 'le retour du téléphone ferme').not.toHaveClass(/open/);
      await waitForGrid(page);
    });

    test('Onglets : défiler jusqu’en bas, menu et en-tête en place, retour', async ({ page }) => {
      for (let i = 0; i < 6; i += 1) { const h = cards(page).nth(i).locator('.k-card-fav'); if (await h.count()) await tap(page, h); }
      for (const [label, view] of [...TABS, ...TABS.slice().reverse()]) {
        await tap(page, NAV(label)); await page.waitForTimeout(1300);
        await expect(page.locator(view)).toBeVisible();
        const room = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
        expect(await scrollBlockers(page, mid.x, mid.y), `${label} : rien n'arrête le geste`).toEqual([]);
        if (isChromium(page) && room > 4) {
          for (let i = 0; i < 9; i += 1) await up(page);
          expect(await page.evaluate(() => scrollY), `${label} défile`).toBeGreaterThan(room - 40);
        } else if (room > 4) { await page.evaluate(() => scrollTo(0, 1e6)); await page.waitForTimeout(700); }
        const state = await page.evaluate((sel) => {
          const nav = document.querySelector('#k-bnav').getBoundingClientRect().top;
          const items = [...document.querySelectorAll(`${sel} button, ${sel} a, ${sel} .k-card`)].filter((e) => e.offsetParent);
          return { hidden: items.filter((e) => e.getBoundingClientRect().bottom > nav + 1).map((e) => `${e.id || e.className} ${Math.round(e.getBoundingClientRect().bottom)}>${Math.round(nav)} y=${scrollY}`), over: document.documentElement.scrollWidth - innerWidth,
            header: getComputedStyle(document.querySelector('.k-header')).backgroundColor };
        }, view);
        expect(state.hidden, `${label} : rien sous le menu`).toEqual([]);
        expect(state.over, `${label} : pas de débordement`).toBeLessThanOrEqual(0);
        expect(state.header, `${label} : en-tête opaque`).not.toMatch(/, 0\)$|transparent/);
      }
      await tap(page, NAV('Boutique')); await waitForGrid(page); await page.waitForTimeout(700);
      expect(await scrollBlockers(page, mid.x, mid.y)).toEqual([]);
      await tap(page, NAV('Favoris')); await page.goBack(); await page.waitForTimeout(900);
      await expect(page.locator('#k-catalog-section'), 'le retour ramène à la Boutique').toBeVisible();
    });

    test('Favoris → fiche → panier → commande : la page ne bouge pas derrière', async ({ page }) => {
      for (let i = 0; i < 6; i += 1) { const h = cards(page).nth(i).locator('.k-card-fav'); if (await h.count()) await tap(page, h); }
      await tap(page, NAV('Favoris')); await page.waitForTimeout(900);
      if (isChromium(page)) await up(page, -120);
      let y = 0;
      const still = async (what) => { if (isChromium(page)) { await up(page); await up(page); } expect(await page.evaluate(() => scrollY), what).toBe(y); };
      const fav = page.locator('#k-fav-grid .k-card').nth(landscape ? 0 : 1);
      await tap(page, fav.locator('.k-card-img-wrap')); await page.waitForTimeout(1500);
      await expect(page.locator('#k-modal-overlay')).toHaveClass(/open/);
      y = await page.evaluate(() => scrollY);
      await still('derrière la fiche');
      for (let round = 0; round < 4; round += 1) {
        const opts = page.locator('#k-modal .k-sku:visible:not(.selected):not(.active), #k-modal .k-vp:visible:not(.selected):not(.active)');
        const groups = await opts.count(); if (!groups) break;
        await tap(page, opts.nth(Math.min(round * 2, groups - 1)));
      }
      await tap(page, '#k-add-cart-btn'); await page.waitForTimeout(1200);
      const count = await page.evaluate(() => Number(document.querySelector('#k-cart-badge')?.textContent) || 0);
      if (await page.locator('#k-modal-overlay.open').count()) await tap(page, '#k-modal-close');
      expect(await page.evaluate(() => scrollY), 'la place est retrouvée').toBe(y);
      test.skip(count < 1, 'Ce produit demande une option supplémentaire');
      await expect(page.locator('#k-fav-grid .k-card-add.is-in-cart'), 'Favoris signale le panier').toHaveCount(1);
      await expect(page.locator('#k-fav-grid .k-add-minus'), 'pas de quantité dans Favoris').toHaveCount(0);

      await tap(page, '#k-cart-btn'); await expect(page.locator('#k-cart-drawer')).toHaveClass(/open/); await page.waitForTimeout(600);
      await still('derrière le panier');
      await tap(page, '#k-cart-checkout'); await page.waitForTimeout(1500);
      await expect(page.locator('#k-order-modal')).toHaveClass(/open/);
      const body = page.locator('#k-order-body');
      const room = await body.evaluate((el) => el.scrollHeight - el.clientHeight);
      if (isChromium(page) && room > 4) {
        for (let i = 0; i < 9; i += 1) await up(page);
        expect(await body.evaluate((el) => el.scrollTop), 'la commande défile jusqu’en bas').toBeGreaterThan(room - 6);
      }
      await page.goBack(); await page.waitForTimeout(900);
      await expect(page.locator('#k-order-modal'), 'le retour quitte la commande').not.toHaveClass(/open/);
      await expect(page.locator('#k-cart-drawer'), 'et retrouve le panier').toHaveClass(/open/);
      await page.goBack(); await page.waitForTimeout(900);
      await expect(page.locator('#k-cart-drawer')).not.toHaveClass(/open/);
      await expect(page.locator('#k-fav-view'), 'puis Favoris').toBeVisible();
      await page.goBack(); await page.waitForTimeout(700);
      await expect(page.locator('#k-catalog-section'), 'puis la Boutique').toBeVisible();
    });

    test('Retour du téléphone : l’écran d’avant, puis la sortie depuis l’accueil', async ({ page }) => {
      const home = await page.evaluate(() => { history.replaceState({ ...history.state, accueil: true }, ''); return location.href; });
      const back = async () => { await page.goBack(); await page.waitForTimeout(700); };
      const atHome = async (what) => {
        expect(page.url(), what).toBe(home);
        expect(await page.evaluate(() => Boolean(history.state?.accueil)), `${what} : le retour suivant sort de la boutique`).toBe(true);
        const first = await cards(page).first().boundingBox();
        expect(first && first.x >= 0 && first.x < width, `${what} : le rayon « Tout » est affiché`).toBe(true);
      };
      const chips = page.locator('#k-cats .k-cat-cutout');
      if (!landscape) {
        await tap(page, chips.nth(1)); await tap(page, chips.nth(2)); await page.waitForTimeout(600); await back();
        await expect(chips.nth(0), 'rayon → Tout').toHaveClass(/active/); await atHome('après un rayon');
      }
      await tap(page, '#k-search'); await page.locator('#k-search-input').fill('robe'); await page.waitForTimeout(700); await back();
      await expect(page.locator('#k-search-input')).toHaveValue(''); await atHome('après une recherche');

      await tap(page, NAV('Favoris')); await tap(page, NAV('Commandes')); await tap(page, NAV('Komerce')); await page.waitForTimeout(700);
      await back(); await expect(page.locator('#k-bnav .active')).toHaveText(/Commandes/);
      await back(); await expect(page.locator('#k-fav-view')).toBeVisible();
      await back(); await atHome('après trois onglets');
      await tap(page, NAV('Favoris')); await tap(page, NAV('Partages')); await tap(page, NAV('Favoris')); await tap(page, NAV('Boutique')); await page.waitForTimeout(700);
      await atHome('le menu Boutique ne laisse rien derrière lui');

      await tap(page, '#k-cart-btn'); await expect(page.locator('#k-cart-drawer')).toHaveClass(/open/); await page.waitForTimeout(500);
      await back(); await expect(page.locator('#k-cart-drawer')).not.toHaveClass(/open/); await atHome('après le panier');
      await tap(page, '#k-cart-btn'); await page.waitForTimeout(500); await tap(page, '#k-cart-close'); await page.waitForTimeout(500); await atHome('panier fermé à la croix');

      await openCard(page, 0); await back(); await atHome('après la fiche');
      await openCard(page, 0); await tap(page, '#k-modal-close'); await page.waitForTimeout(500); await atHome('fiche fermée à la croix');

      await tap(page, NAV('Komerce')); await page.waitForTimeout(1200);
      await tap(page, page.locator('.k-kmc-action-btn', { hasText: 'aide' })); await page.waitForTimeout(600);
      await back(); await expect(page.locator('.k-help-body')).toBeHidden();
      await expect(page.locator('#k-komerce-view'), 'l’aide se referme sur Mon Komerce').toBeVisible();
      await back(); await atHome('après l’aide');
    });

    test('Conseiller, aide, identification : ouvrir, défiler, fermer', async ({ page }) => {
      const phone = page.locator('input[type=tel]:visible, input[inputmode=tel]:visible, input[inputmode=numeric]:visible').first();
      const identity = async (what) => {
        await expect(phone, what).toBeVisible({ timeout: 15000 });
        const b = await phone.boundingBox();
        expect(b.y + b.height, `${what} : le téléphone est à l’écran`).toBeLessThanOrEqual(height + (landscape ? 400 : 0));
        await tap(page, page.locator('[role=dialog] button:visible', { hasText: 'Annuler' }).first());
        await expect(phone).toBeHidden();
      };
      await tap(page, '#k-wa-fab'); await identity('le conseiller demande l’identité');
      await tap(page, NAV('Komerce')); await page.waitForTimeout(1400);
      await tap(page, page.locator('.k-kmc-action-btn', { hasText: 'aide' })); await page.waitForTimeout(700);
      const help = page.locator('.k-help-body'); await expect(help).toBeVisible();
      const room = await help.evaluate((el) => el.scrollHeight - el.clientHeight);
      if (isChromium(page) && room > 4) { for (let i = 0; i < 3; i += 1) await up(page); expect(await help.evaluate((el) => el.scrollTop)).toBeGreaterThan(20); }
      await page.keyboard.press('Escape'); await page.waitForTimeout(500); await expect(help).toBeHidden();
      await tap(page, '#k-kmc-identify'); await identity('M’identifier');
    });
  });
}
