'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @feature platform-ops
 */
const fs = require('fs');
const path = require('path');

const css = fs.readFileSync(path.resolve(__dirname, '../../css/mobile-shell-convergence.css'), 'utf8');

describe('mobile shell convergence', () => {
  test('reste strictement mobile et ouvre header + bottom-nav', () => {
    expect(css).toContain('@media (max-width: 899px)');
    expect(css).not.toContain('@media (min-width: 900px)');
    expect(css).toMatch(/\.k-header\s*\{[^}]*background:\s*var\(--page-bg\)[^}]*border-bottom:\s*0[^}]*box-shadow:\s*none/s);
    expect(css).toMatch(/\.k-bnav\s*\{[^}]*background:\s*var\(--surface-sand-97\)[^}]*border-top:\s*0/s);
    expect(css).toMatch(/\.k-header\s*\{[^}]*backdrop-filter:\s*none[^}]*-webkit-backdrop-filter:\s*none/s);
  });

  test('garde une loupe globale compacte et transforme le focus en vrai état du header', () => {
    expect(css).toMatch(/\.k-search\s*\{[^}]*flex:\s*0 0 34px[^}]*width:\s*34px[^}]*height:\s*34px[^}]*margin-left:\s*auto[^}]*background:\s*transparent[^}]*border:\s*0/s);
    expect(css).not.toContain('.k-search::before');
    expect(css).toMatch(/\.k-search \.k-search-icon\s*\{[^}]*width:\s*18px[^}]*height:\s*18px[^}]*opacity:\s*\.82/s);
    expect(css).toMatch(/\.k-header \.k-cart-avatar\s*\{[^}]*width:\s*32px[^}]*height:\s*32px/s);
    expect(css).toMatch(/\.k-header-inner\s*\{[^}]*gap:\s*5px/s);
    expect(css).toMatch(/\.k-header\s*\{[^}]*padding-right:\s*18px/s);
    expect(css).toMatch(/\.k-search input\s*\{[^}]*position:\s*absolute[^}]*inset:\s*-5px[^}]*width:\s*44px[^}]*height:\s*44px[^}]*opacity:\s*0[^}]*cursor:\s*pointer/s);
    expect(css).toMatch(/\.k-header:has\(\.k-search:focus-within\)\s*\{[^}]*background:\s*var\(--white\)[^}]*backdrop-filter:\s*none/s);
    expect(css).toMatch(/\.k-header:has\(\.k-search:focus-within\) \.k-header-inner > \.k-logo,[\s\S]*\.k-header-actions\s*\{[^}]*opacity:\s*0[^}]*visibility:\s*hidden[^}]*pointer-events:\s*none/s);
    expect(css).toMatch(/\.k-search:focus-within\s*\{[^}]*position:\s*fixed[^}]*top:\s*calc\(env\(safe-area-inset-top, 0px\) \+ 5px\)[^}]*left:\s*12px[^}]*right:\s*12px[^}]*height:\s*34px[^}]*z-index:\s*190[^}]*box-shadow:\s*0 0 0 3px/s);
    expect(css).toMatch(/\.k-search:focus-within input\s*\{[^}]*position:\s*static[^}]*opacity:\s*1[^}]*color:\s*var\(--text\)[^}]*cursor:\s*text/s);
    expect(css).not.toContain('0 7px 20px');
    expect(css).not.toContain('var(--pager-top, 190px)');
  });

  test('ne définit plus de seconde barre de recherche dans le flux mobile', () => {
    expect(css).not.toContain('.k-home-search-launcher');
  });
});
