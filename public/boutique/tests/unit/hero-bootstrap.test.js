/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';

function boot(width) {
  jest.resetModules();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  document.body.innerHTML = '<div id="k-bar-sentinel"></div><div id="k-bar-spacer" style="display:block"></div>'
    + '<div id="k-hero-fixed-wrap" style="transform:translateY(-20px);transition:all 1s"><div id="k-sticky-bar"></div></div>'
    + '<div id="k-page-scroll" style="transition:all 1s"></div><span id="k-proverb-text"></span>';
  require('../../js/hero-bootstrap.js');
  return document.getElementById('k-hero-fixed-wrap');
}

afterEach(() => { delete global.IntersectionObserver; document.body.innerHTML = ''; });

test('mobile : efface tout ancien déplacement du hero, au démarrage et à la rotation', () => {
  const wrap = boot(390);
  expect(wrap.style.transform).toBe('');
  expect(document.getElementById('k-page-scroll').style.transition).toBe('');
  wrap.style.transform = 'translateY(-10px)';
  window.dispatchEvent(new Event('orientationchange'));
  expect(wrap.style.transform).toBe('');
});

test('mobile : défiler ne déplace pas le hero ici, le repli appartient à b-pager.js', () => {
  const wrap = boot(390);
  document.getElementById('k-page-scroll').dispatchEvent(new Event('scroll'));
  window.dispatchEvent(new Event('scroll'));
  expect(wrap.getAttribute('style')).toBe('');
  expect(document.body.classList.contains('k-hero-compact')).toBe(false);
});

test('desktop : la barre catégories se colle quand le repère sort de l’écran', () => {
  let notify;
  global.IntersectionObserver = class { constructor(cb) { notify = cb; } observe() {} };
  boot(1280);
  const bar = document.getElementById('k-sticky-bar');
  notify([{ isIntersecting: false }]);
  expect(bar.classList.contains('is-stuck')).toBe(true);
  notify([{ isIntersecting: true }]);
  expect(bar.classList.contains('is-stuck')).toBe(false);
});
