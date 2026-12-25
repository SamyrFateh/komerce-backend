'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 *
 * Temu V2.9.1 — invariants utiles :
 * - swipe horizontal explicite entre catégories ;
 * - toute entrée horizontale repart en haut pour exposer `Disponible ici` ;
 * - un ghost droite inerte de Tout pour la continuité dernière catégorie → Tout ;
 * - le scroll vertical ne change jamais de catégorie (bump supprimé) ;
 * - mémoire verticale locale conservée pour les remplacements DOM, jamais comme
 *   position d'entrée lors d'un changement horizontal ;
 * - cage mobile nettoyable sans effet desktop.
 */

jest.mock('../../js/b-scroll-owner.js', () => ({
  isDesktop: jest.fn(() => false),
  getScrollY: jest.fn(() => 0),
  scrollToPosition: jest.fn(),
  clearInlinePagerStyles: jest.fn(),
  DESKTOP_BREAKPOINT: 900,
}));

const { isDesktop } = require('../../js/b-scroll-owner.js');
const { state, dom } = require('../../js/b-store.js');
const pager = require('../../js/b-pager.js');

function makeGrid(cats = ['all', 'Mode']) {
  const grid = document.createElement('div');
  grid.id = 'k-grid';
  Object.defineProperty(grid, 'clientWidth', { configurable: true, value: 390 });
  grid.scrollTo = jest.fn(({ left }) => {
    grid.scrollLeft = Number(left) || 0;
  });
  cats.forEach((cat) => {
    const page = document.createElement('section');
    page.className = 'k-cat-section';
    page.dataset.cat = cat;
    const inner = document.createElement('div');
    inner.className = 'k-sec-grid';
    inner.id = `grid-${cat}`;
    const button = document.createElement('button');
    button.id = `button-${cat}`;
    button.textContent = cat;
    inner.appendChild(button);
    page.appendChild(inner);
    grid.appendChild(page);
  });
  document.body.appendChild(grid);
  return grid;
}

beforeEach(() => {
  isDesktop.mockReturnValue(false);
  document.body.innerHTML = '';
  state.modalOpen = false;
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 844 });
  dom.pageScroll = document.createElement('div');
  dom.pageScroll.id = 'k-page-scroll';
  document.body.appendChild(dom.pageScroll);
  ['--pager-top', '--pager-h', '--pager-w', '--bnav-h'].forEach((name) => {
    document.documentElement.style.removeProperty(name);
  });
});

afterEach(() => {
  pager.destroyMobilePager();
  jest.clearAllTimers();
});

test('conserve le contrat d exports attendu par les appelants historiques', () => {
  [
    '_setupMobilePager', '_recalcPagerVars',
    '_setupHorizontalWrap', '_syncChipToScroll', '_onPagerScroll',
    '_scrollPagerToCat', '_scrollPagerToGhost', '_reshuffleToutInDOM',
    '_setupInfiniteLoop', 'destroyMobilePager',
  ].forEach((name) => expect(typeof pager[name]).toBe('function'));
});

test('mobile : calcule les variables de cage sans changer la grammaire Temu', () => {
  pager._recalcPagerVars();
  expect(document.documentElement.style.getPropertyValue('--pager-w')).toBe('390px');
  expect(document.documentElement.style.getPropertyValue('--pager-h')).toBeTruthy();
  expect(dom.pageScroll.style.width).toBe('100vw');
});

test('desktop : détruit la cage mobile', () => {
  document.documentElement.style.setProperty('--pager-w', '390px');
  isDesktop.mockReturnValue(true);
  pager._recalcPagerVars();
  expect(document.documentElement.style.getPropertyValue('--pager-w')).toBe('');
});

test('setup mobile : installe le swipe horizontal avec un unique ghost droite de Tout', () => {
  const grid = makeGrid(['all', 'Mode', 'Maison']);
  pager._setupInfiniteLoop();
  pager._setupMobilePager();

  expect(typeof grid._pagerScrollH).toBe('function');
  expect(grid.querySelectorAll(':scope > [data-ghost="right"]')).toHaveLength(1);
  const ghost = grid.lastElementChild;
  expect(ghost.dataset.ghost).toBe('right');
  expect(ghost.dataset.cat).toBe('all');
  expect(ghost.getAttribute('aria-hidden')).toBe('true');
  expect(ghost.hasAttribute('inert')).toBe(true);
  expect(ghost.style.pointerEvents).toBe('none');
  expect(ghost.querySelector('[id]')).toBeNull();
  expect(ghost.querySelector('button').getAttribute('tabindex')).toBe('-1');
  expect(grid.querySelectorAll(':scope > .k-cat-section:not([data-ghost])')).toHaveLength(3);
});

test('_setupInfiniteLoop remplace un ghost existant par un snapshot frais sans dupliquer les ids', () => {
  const grid = makeGrid(['all', 'Mode']);
  pager._setupInfiniteLoop();
  const firstGhost = grid.querySelector('[data-ghost="right"]');
  expect(firstGhost).not.toBeNull();

  const realTout = grid.querySelector('[data-cat="all"]:not([data-ghost])');
  realTout.querySelector('button').textContent = 'Tout actualisé';
  pager._setupInfiniteLoop();

  const ghosts = grid.querySelectorAll('[data-ghost="right"]');
  expect(ghosts).toHaveLength(1);
  expect(ghosts[0]).not.toBe(firstGhost);
  expect(ghosts[0].textContent).toContain('Tout actualisé');
  expect(ghosts[0].querySelector('[id]')).toBeNull();
  expect(document.querySelectorAll('#grid-all')).toHaveLength(1);
  expect(document.querySelectorAll('#button-all')).toHaveLength(1);
});

test('le ghost représente toujours Tout en haut, jamais son ancien scroll vertical', () => {
  const grid = makeGrid(['all', 'Mode']);
  const realTout = grid.querySelector('[data-cat="all"]');
  realTout.scrollTop = 320;

  pager._setupInfiniteLoop();

  expect(realTout.scrollTop).toBe(320);
  expect(grid.querySelector('[data-ghost="right"]').scrollTop).toBe(0);
});

test('aucun passage de catégorie au scroll vertical : pas de bump installé', () => {
  expect(pager._setupSectionAutoAdvance).toBeUndefined();
  const grid = makeGrid(['all', 'Mode']);
  pager._setupInfiniteLoop();
  const page = grid.querySelector('[data-cat="Mode"]');
  expect(page._pagerEndBounce).toBeUndefined();
});

test('tap catégorie navigue horizontalement et repart en haut de la page cible', () => {
  const grid = makeGrid(['all', 'Mode', 'Maison']);
  pager._setupInfiniteLoop();
  const maison = grid.querySelector('[data-cat="Maison"]');
  maison.scrollTop = 517;

  const ok = pager._scrollPagerToCat('Maison', 'smooth');

  expect(ok).toBe(true);
  expect(maison.scrollTop).toBe(0);
  expect(grid.scrollTo).toHaveBeenCalledWith({ left: 780, behavior: 'smooth' });
});

test('catégorie absente : ne navigue pas', () => {
  const grid = makeGrid(['all']);
  pager._setupInfiniteLoop();
  expect(pager._scrollPagerToCat('Tech')).toBe(false);
  expect(grid.scrollTo).not.toHaveBeenCalled();
});

test('restaure la position verticale après remplacement du DOM', () => {
  let grid = makeGrid(['temu-v2-a', 'temu-v2-b']);
  pager._setupMobilePager();

  const firstPageB = grid.querySelector('[data-cat="temu-v2-b"]');
  firstPageB.scrollTop = 428;
  firstPageB.dispatchEvent(new Event('scroll'));

  pager.destroyMobilePager();
  grid.remove();

  grid = makeGrid(['temu-v2-a', 'temu-v2-b']);
  pager._setupMobilePager();
  expect(grid.querySelector('[data-cat="temu-v2-b"]').scrollTop).toBe(428);
});

test('mémorise indépendamment chaque univers entre remplacements DOM', () => {
  let grid = makeGrid(['temu-v2-c', 'temu-v2-d']);
  pager._setupMobilePager();

  const c = grid.querySelector('[data-cat="temu-v2-c"]');
  const d = grid.querySelector('[data-cat="temu-v2-d"]');
  c.scrollTop = 116;
  c.dispatchEvent(new Event('scroll'));
  d.scrollTop = 733;
  d.dispatchEvent(new Event('scroll'));

  pager.destroyMobilePager();
  grid.remove();

  grid = makeGrid(['temu-v2-c', 'temu-v2-d']);
  pager._setupMobilePager();
  expect(grid.querySelector('[data-cat="temu-v2-c"]').scrollTop).toBe(116);
  expect(grid.querySelector('[data-cat="temu-v2-d"]').scrollTop).toBe(733);
});

test('destroy nettoie ghost, classes et variables pager mais conserve la mémoire locale', () => {
  const grid = makeGrid(['all', 'Mode']);
  grid.classList.add('k-grid-cat-pager');
  dom.pageScroll.classList.add('k-pager-active');
  pager._setupInfiniteLoop();
  pager._setupMobilePager();

  expect(grid.querySelector('[data-ghost]')).not.toBeNull();
  pager.destroyMobilePager();

  expect(grid.querySelector('[data-ghost]')).toBeNull();
  expect(grid.classList.contains('k-grid-cat-pager')).toBe(false);
  expect(dom.pageScroll.classList.contains('k-pager-active')).toBe(false);
  expect(document.documentElement.style.getPropertyValue('--pager-w')).toBe('');
});

describe('en-tête compact après défilement', () => {
  const body = document.body;
  let top;

  function setup() {
    jest.useFakeTimers();
    body.className = 'k-view-shop';
    top = () => (body.classList.contains('k-hero-compact') ? 124 : 164);
    body.insertAdjacentHTML('beforeend', '<div id="k-hero-fixed-wrap"></div>'
      + '<div id="k-grid"><div class="k-cat-section" data-cat="all"></div><div class="k-cat-section" data-cat="mode"></div></div>');
    document.getElementById('k-hero-fixed-wrap').getBoundingClientRect = () => ({ bottom: top() });
    pager._recalcPagerVars();
    pager._setupMobilePager();
    return document.querySelector('[data-cat="all"]:not([data-ghost])');
  }

  function scroll(page, y) {
    page.scrollTop = y;
    page.dispatchEvent(new Event('scroll'));
    jest.advanceTimersByTime(150);
  }

  afterEach(() => { jest.useRealTimers(); body.className = ''; });

  test('un petit geste ne change rien ; un vrai défilement replie sans faire sauter les produits', () => {
    const page = setup();
    scroll(page, 47);
    expect(body.classList.contains('k-hero-compact')).toBe(false);
    scroll(page, 300);
    expect(body.classList.contains('k-hero-compact')).toBe(true);
    expect(page.scrollTop).toBe(260);
  });

  test('replié une seule fois : revenir en haut ne rebouge pas la page', () => {
    const page = setup();
    scroll(page, 300);
    scroll(page, 0);
    expect(body.classList.contains('k-hero-compact')).toBe(true);
    expect(page.scrollTop).toBe(0);
  });

  test('ne bouge pas pendant une saisie dans la recherche', () => {
    const page = setup();
    dom.searchInput = document.createElement('input');
    body.appendChild(dom.searchInput);
    dom.searchInput.focus();
    scroll(page, 300);
    expect(body.classList.contains('k-hero-compact')).toBe(false);
    dom.searchInput = null;
  });
});
