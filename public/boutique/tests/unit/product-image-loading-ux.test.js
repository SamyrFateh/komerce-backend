/** @test-kind unit @test-runner jest @test-requires none */
'use strict';

const fs = require('fs');
const path = require('path');

describe('product-image-loading-ux — ownership', () => {
  test('le @domain du fichier correspond à la slice catalog qui le déclare', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../js/product-image-loading-ux.js'), 'utf8');
    expect(src).toMatch(/@domain\s+catalog/);
    const feature = fs.readFileSync(path.join(__dirname, '../../features/catalog.feature.js'), 'utf8');
    expect(feature).toContain('../js/product-image-loading-ux.js');
  });
});

describe('product-image-loading-ux — contour réel de la photo', () => {
  const { framePhoto } = require('../../js/product-image-loading-ux.js');
  const photo = (html, w, h) => {
    document.body.innerHTML = html;
    const img = document.querySelector('img');
    Object.defineProperty(img, 'naturalWidth', { value: w }); Object.defineProperty(img, 'naturalHeight', { value: h });
    return img;
  };
  test('donne le rapport de la photo, au chargement compris', () => {
    const slide = photo('<div id="k-modal"><img class="k-modal-slide"></div>', 800, 600);
    slide.dispatchEvent(new Event('load'));
    expect(slide.style.getPropertyValue('--photo-ratio')).toBe('1.3333');
    expect(slide.classList.contains('is-framed')).toBe(true);
    expect(framePhoto(photo('<img class="k-card-slide-img">', 500, 500))).toBe(true);
  });
  test('ignore une photo pas encore chargée ou une image hors catalogue', () => {
    expect(framePhoto(photo('<img class="k-card-slide-img">', 0, 0))).toBe(false);
    expect(framePhoto(photo('<img class="k-cart-avatar">', 40, 40))).toBe(false);
    expect(framePhoto(null)).toBe(false);
  });
  test('les photos se fondent dans le décor et sont découpées seulement une fois mesurées', () => {
    const css = fs.readFileSync(path.join(__dirname, '../../css/product-image-loading.css'), 'utf8');
    expect(css).toMatch(/#k-modal \.k-modal-carousel-track\s*\{[\s\S]*?mix-blend-mode:\s*multiply/);
    expect(css).toMatch(/\.k-card-slide \{ background:\s*var\(--page-bg\); isolation:\s*isolate/);
    expect(css).toMatch(/\.k-modal-carousel \{ background:\s*var\(--page-bg\); isolation:\s*isolate/);
    expect(css).toMatch(/\.k-card-slide-img\.is-framed,[\s\S]*?clip-path:\s*inset/);
  });
});
