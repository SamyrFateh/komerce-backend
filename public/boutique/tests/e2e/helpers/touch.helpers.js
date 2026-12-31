'use strict';
/**
 * Gestes au doigt. Chromium reçoit de vrais appuis (CDP) : le navigateur défile, ou pas, comme sur
 * un téléphone. WebKit n'offre pas de glissement natif : les évènements tactiles y sont envoyés à la
 * page (gestes gérés par notre code) et le défilement natif se vérifie par `scrollBlockers`.
 */
const { expect } = require('@playwright/test');

const isChromium = (page) => page.context().browser().browserType().name() === 'chromium';
const sessions = new WeakMap();

async function cdp(page) {
  if (!sessions.has(page)) sessions.set(page, await page.context().newCDPSession(page));
  return sessions.get(page);
}

/** Glisse le doigt de (x, y) sur (dx, dy). */
async function swipe(page, { x, y, dx = 0, dy = 0, steps = 14, settle = 650 }) {
  const at = (k) => ({ x: x + (dx * k) / steps, y: y + (dy * k) / steps });
  if (isChromium(page)) {
    const d = await cdp(page);
    await d.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at(0)] });
    for (let k = 1; k <= steps; k += 1) {
      await d.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [at(k)] });
      await page.waitForTimeout(14);
    }
    await d.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else {
    await page.evaluate(async (points) => {
      const target = document.elementFromPoint(points[0].x, points[0].y);
      const fire = (type, p, live) => {
        const touch = { identifier: 1, target, clientX: p.x, clientY: p.y, pageX: p.x + scrollX, pageY: p.y + scrollY };
        const event = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperties(event, {
          touches: { value: live ? [touch] : [] }, targetTouches: { value: live ? [touch] : [] }, changedTouches: { value: [touch] },
        });
        target.dispatchEvent(event);
      };
      fire('touchstart', points[0], true);
      for (const p of points.slice(1)) { fire('touchmove', p, true); await new Promise((r) => setTimeout(r, 14)); }
      fire('touchend', points.at(-1), false);
    }, Array.from({ length: steps + 1 }, (_, k) => at(k)));
  }
  await page.waitForTimeout(settle);
}

/** Appuie au centre d'un élément, après avoir vérifié que rien ne le recouvre. */
async function tap(page, target) {
  const locator = typeof target === 'string' ? page.locator(target).first() : target;
  await expect(locator).toBeVisible();
  await locator.evaluate((el) => {
    const r = el.getBoundingClientRect(); const y = r.top + r.height / 2;
    // En-tête et menu sont fixes : ramener l'élément entre les deux, comme on le ferait au doigt.
    if (y < 110 || y > innerHeight - 80) el.scrollIntoView({ block: 'center', behavior: 'instant' });
  });
  await page.waitForTimeout(120);
  const hit = await locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2; const y = r.top + r.height / 2;
    const top = document.elementFromPoint(x, y);
    const name = top && (top.id ? `#${top.id}` : `.${String(top.className).split(' ')[0]}`);
    return { x, y, ok: Boolean(top && (el.contains(top) || top.contains(el))), top: name };
  });
  expect(hit.ok, `l'élément est recouvert par ${hit.top}`).toBe(true);
  await page.touchscreen.tap(hit.x, hit.y);
  await page.waitForTimeout(450);
}

/**
 * Zones qui arrêteraient un défilement parti de (x, y) avant d'atteindre celle qui défile :
 * un conteneur sans rien à défiler dont `overscroll-behavior` coupe la chaîne.
 */
function scrollBlockers(page, x, y) {
  return page.evaluate(([px, py]) => {
    const blockers = [];
    for (let el = document.elementFromPoint(px, py); el && el !== document.documentElement; el = el.parentElement) {
      const s = getComputedStyle(el);
      const scroller = /auto|scroll|hidden/.test(s.overflowY);
      if (scroller && s.overflowY !== 'hidden' && el.scrollHeight > el.clientHeight + 1) return blockers;
      if (scroller && s.overscrollBehaviorY !== 'auto') blockers.push(el.id || el.className || el.tagName);
    }
    return blockers;
  }, [x, y]);
}

module.exports = { isChromium, swipe, tap, scrollBlockers };
