'use strict';


/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const fs = require('fs');
const path = require('path');

describe('modal-mobile-canonical.css - suggestion responsibilities', () => {
  const css = fs.readFileSync(
    path.join(__dirname, '../../css/modal-mobile-canonical.css'),
    'utf8'
  );
  const productCss = fs.readFileSync(
    path.join(__dirname, '../../css/modal-product.css'),
    'utf8'
  );

  test('does not own the visual suggestion button styles', () => {
    expect(css).not.toMatch(
      /(^|\n)\s*#k-modal\s+\.k-sug-add(?:[:\s,{])/m
    );
  });

  test('M4 : rail de suggestions est le seul propriétaire du swipe horizontal', () => {
    const grid = css.match(/#k-modal \.k-sug-grid\s*\{([^}]*)\}/s)?.[1];
    expect(grid).toBeTruthy();
    expect(grid).toMatch(/overflow-x:\s*auto/);
    expect(grid).toMatch(/box-sizing:\s*border-box/);
    expect(grid).toMatch(/padding:\s*2px 45px 4px 2px/);
    expect(grid).toMatch(/margin-right:\s*0/);
    expect(grid).toMatch(/overscroll-behavior-x:\s*contain/);
    expect(grid).toMatch(/scroll-snap-type:\s*x proximity/);
    expect(css).toMatch(/#k-modal \.k-sug-grid \.k-sug-card\s*\{[^}]*scroll-snap-align:\s*start/s);
    expect(css).not.toMatch(/margin-right:\s*45px/);
  });

  test('keeps the vertical price then actions layout', () => {
    expect(css).toMatch(
      /#k-modal\s+\.k-sug-card-bottom\s*\{[^}]*flex-direction:\s*column[^}]*align-items:\s*stretch/s
    );

    expect(css).toMatch(
      /#k-modal\s+\.k-sug-card-price\s*\{[^}]*white-space:\s*nowrap/s
    );

    expect(css).toMatch(
      /#k-modal\s+\.k-sug-card-actions\s*\{[^}]*justify-content:\s*flex-end/s
    );
  });

  test('aligns suggestion actions at the bottom of every card', () => {
    expect(css).toMatch(
      /#k-modal\s+\.k-sug-grid\s+\.k-sug-card\s*\{[^}]*display:\s*flex[^}]*flex-direction:\s*column[^}]*align-self:\s*stretch/s
    );

    expect(css).toMatch(
      /#k-modal\s+\.k-sug-card-bottom\s*\{[^}]*margin-top:\s*auto/s
    );
  });

  test('gives mobile suggestions enough width to keep product names readable', () => {
    expect(css).toMatch(
      /#k-modal\s+\.k-sug-grid\s+\.k-sug-card\s*\{[^}]*flex:\s*0\s+0\s+132px[^}]*width:\s*132px/s
    );
  });

  test('keeps reassurance left-aligned and visible without duplicating stock', () => {
    expect(css).toMatch(
      /#k-modal\s+\.k-modal-trust\s*\{[^}]*min-height:\s*34px[^}]*overflow:\s*visible/s
    );
    expect(css).toMatch(
      /#k-modal\s+\.k-modal-trust-item:nth-child\(3\)\s*\{[^}]*display:\s*none/s
    );
    expect(productCss).toMatch(
      /#k-modal\s+\.k-modal-trust\s*\{[^}]*justify-content:\s*flex-start[^}]*gap:\s*clamp\(10px,\s*4vw,\s*18px\)[^}]*padding:\s*5px 0/s
    );
  });

  test('adds only the agreed 8px of breathing room to mobile product identity', () => {
    expect(css).toMatch(
      /#k-modal\s+\.k-modal-sku\s*\{[^}]*margin-top:\s*2px/s
    );
    expect(css).toMatch(
      /#k-modal\s+\.k-modal-price-row\s*\{[^}]*margin-top:\s*4px/s
    );
    expect(productCss).toMatch(
      /#k-modal\s+\.k-modal-trust\s*\{[^}]*padding:\s*5px 0[^}]*margin-top:\s*6px/s
    );
  });

  test('V4 mobile — galerie 5:4, favori et partage 44px près du prix, détails hiérarchisés', () => {
    expect(css).toMatch(/aspect-ratio:\s*5 \/ 4/);
    expect(css).toMatch(/\.k-modal-price-row > \.k-modal-fav-btn,[^{]*\.k-modal-share-fab:not\(\[hidden\]\)\s*\{[^}]*width:\s*44px[^}]*height:\s*44px/s);
    expect(css).toMatch(/\.k-mdm-details-title\s*\{[^}]*font-size:\s*19px/s);
  });

  test('V4.1 — un seul gutter de 18px : identité, variantes, livraison, description', () => {
    expect(css).toContain('--k-pdp-mobile-gutter: 18px;');
    expect(css).toMatch(/#k-modal \.k-mdm-root\s*\{[^}]*box-sizing:\s*border-box;[^}]*padding-inline:\s*var\(--k-pdp-mobile-gutter\)/s);
    expect(css).toMatch(/#k-modal \.k-modal-info\s*\{[^}]*padding:\s*5px var\(--k-pdp-mobile-gutter\) 0/s);
    expect(css).toMatch(/\.k-mdm-details-title\s*\{[^}]*padding:\s*14px 0 2px/s);
    expect(css).toMatch(/\.k-mdm-desc-section\s*\{[^}]*padding:\s*12px 0/s);
    expect(css).toMatch(/\.k-mdm-fold\s*\{[^}]*calc\(0px - var\(--k-pdp-mobile-gutter\)\)/s);
    expect(css).toMatch(/#k-modal \.k-modal-actions\s*\{[^}]*padding:\s*7px 10px/s);
  });

  test('uses compact color, size and delivery controls below the hero', () => {
    expect(css).toMatch(
      /#k-modal\s+\.k-sku-color-dot\s*\{[^}]*width:\s*30px[^}]*height:\s*30px/s
    );
    expect(css).toMatch(
      /#k-modal\s+\.k-vp\s*\{[^}]*min-height:\s*44px[^}]*min-width:\s*48px/s
    );
    expect(css).toMatch(
      /\.k-mdm-chip--delivery\s*\{[^}]*min-height:\s*40px/s
    );
  });

  test('aligns the mobile stepper and purchase CTA on the same 44px rail', () => {
    expect(css).toMatch(
      /#k-modal\s+\.k-modal-actions\s*\{[^}]*grid-template-columns:\s*minmax\(118px,\s*\.9fr\)[^}]*gap:\s*8px/s
    );
    expect(css).toMatch(
      /#k-modal\s+\.k-qty,[^}]*#k-modal\s+\.k-modal-actions\s+\.k-buy-now-btn\s*\{[^}]*height:\s*44px[^}]*border-radius:\s*14px/s
    );
  });
});

describe('modal-mobile-canonical.css - feuilletage et fiche épurée', () => {
  const css = fs.readFileSync(path.join(__dirname, '../../css/modal-mobile-canonical.css'), 'utf8');

  test('les flèches restent dans les marges : une à chaque bord, absentes des services', () => {
    expect(css).toMatch(/#k-modal-side-prev\s*\{\s*left:\s*9px/);
    expect(css).toMatch(/#k-modal-side-next\s*\{\s*right:\s*9px/);
    expect(css).toMatch(/k-modal--service \.k-modal-side-nav\s*\{\s*display:\s*none/);
  });

  test('le voisin annoncé porte son nom, sans capter le doigt', () => {
    const hint = css.match(/\.k-modal-side-nav::after\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(hint).toMatch(/attr\(data-name\)/);
    expect(hint).toMatch(/pointer-events:\s*none/);
    expect(css).toMatch(/is-announced::after\s*\{\s*opacity:\s*1/);
  });

  test('la photo de transition couvre la zone sans capter le doigt', () => {
    const veil = css.match(/\.k-modal-swap-veil\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(veil).toMatch(/inset:\s*0/);
    expect(veil).toMatch(/pointer-events:\s*none/);
  });

  test('la réassurance du haut cède la place aux options', () => {
    expect(css).toMatch(/#k-modal #k-modal-trust\s*\{\s*display:\s*none/);
  });
});
