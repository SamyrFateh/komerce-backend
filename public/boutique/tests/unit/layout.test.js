'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */

const fs = require('fs');
const path = require('path');

const css = fs.readFileSync(path.resolve(__dirname, '../../css/layout.css'), 'utf8');

describe('layout — hiérarchie des surfaces', () => {
  it('utilise une toile blanche sur mobile et desktop', () => {
    expect(css).toMatch(/html,\s*body\s*\{[^}]*background:\s*var\(--white\)/s);
    expect(css).toMatch(/#k-page-scroll,\s*#k-catalog-section\s*\{[^}]*background:\s*var\(--white\)/s);
  });

  it('ne laisse pas le navigateur teinter le bandeau au toucher', () => {
    const rule = /\nhtml \{\n\s*-webkit-tap-highlight-color: transparent;\n\}/;
    expect(css).toMatch(rule);
    expect(css.slice(0, css.search(rule))).not.toContain('@media');
  });

  it('laisse le header desktop flotter sans filet ni ombre de coque', () => {
    expect(css).toMatch(
      /Header blanc fluide[\s\S]*?\.k-header\s*\{[^}]*background:\s*rgba\(255,255,255,\.94\)[^}]*border-bottom:\s*0[^}]*box-shadow:\s*none/s
    );
  });
});

describe('lot 2 — cascade CSS sans déclaration morte (layout.css)', () => {
  test('la déclaration surchargée à l\u2019identique plus loin dans la cascade a été retirée', () => {
    const css = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'css', 'layout.css'), 'utf8');
    expect(css).not.toMatch(/\.k-header \{ padding-right: 28px; \}/);
  });
});
