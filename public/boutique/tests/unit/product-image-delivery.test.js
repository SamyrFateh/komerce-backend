'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires jsdom
 */

const { optimizeImgUrl, imageRemoveOnErrorAttr, productImageFallbackAttr, PRODUCT_IMAGE_FALLBACK_URL } = require('../../js/b-utils.js');

describe('photos réduites chez l’hébergeur', () => {
  it.each([
    ['https://cf.cjdropshipping.com/a.jpg', 400, 'https://cf.cjdropshipping.com/a.jpg?x-oss-process=image/resize,w_400/format,webp/quality,q_75'],
    ['https://oss-cf.cjdropshipping.com/p/a.jpeg', 80, 'https://oss-cf.cjdropshipping.com/p/a.jpeg?x-oss-process=image/resize,w_80/format,webp/quality,q_75'],
    ['https://ik.imagekit.io/x/a.jpg', 400, 'https://ik.imagekit.io/x/a.jpg?tr=w-400,q-75'],
    ['https://ae01.alicdn.com/kf/S1.jpg', 400, 'https://ae01.alicdn.com/kf/S1.jpg_480x480q75.jpg_.webp'],
    ['https://res.cloudinary.com/k/image/upload/a.jpg', 400, 'https://res.cloudinary.com/k/image/upload/f_auto,q_auto,w_400/a.jpg'],
  ])('%s', (url, width, expected) => expect(optimizeImgUrl(url, width)).toBe(expected));

  it.each([
    '/uploads/a.jpg', 'https://exemple.com/a.jpg', 'https://cf.cjdropshipping.com/a.gif',
    'https://cf.cjdropshipping.com/a.jpg?v=2', 'https://faux-cjdropshipping.com/a.jpg', '', null,
  ])('laisse %s inchangée', url => expect(optimizeImgUrl(url, 400)).toBe(url));
});

describe('repli sans attribut inline', () => {
  const fail = image => image.dispatchEvent(new Event('error'));

  it('retente l’original, puis affiche « Photo à venir »', () => {
    const src = optimizeImgUrl('https://cf.cjdropshipping.com/a.jpg', 400);
    document.body.innerHTML = `<img src="${src}" ${productImageFallbackAttr()}>`;
    const image = document.querySelector('img');
    fail(image);
    expect(image.src).toBe('https://cf.cjdropshipping.com/a.jpg');
    fail(image);
    expect(image.src).toBe(PRODUCT_IMAGE_FALLBACK_URL);
    expect(decodeURIComponent(PRODUCT_IMAGE_FALLBACK_URL)).toContain('Photo à venir');
  });

  it('retire l’image et marque son conteneur', () => {
    document.body.innerHTML = `<div class="box"><img ${imageRemoveOnErrorAttr('.box')}></div>`;
    fail(document.querySelector('img'));
    expect(document.querySelector('.box').className).toContain('is-img-error');
    expect(document.querySelector('img')).toBeNull();
  });
});
