/** @test-kind unit @test-runner jest @test-requires none */
'use strict';

describe('b-modal-video — vidéo du fournisseur dans la galerie', () => {
  let bus, state, dom, buildCarouselSlides, goToSlide, play, pause;
  const VIDEO = { url: 'https://video.aliexpress-media.com/v.mp4', poster_url: 'https://x.test/couv.jpg' };
  const product = (video) => ({ name: 'Mug', media: [{ url: 'https://x.test/a.jpg' }, { url: 'https://x.test/b.jpg' }], video });
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];

  beforeEach(() => {
    jest.resetModules();
    document.body.innerHTML = '<div id="k-modal"><div class="k-modal-img-wrap"><div class="k-modal-carousel"><div class="k-modal-carousel-track"></div></div><div class="k-modal-dots"></div></div></div>';
    play = jest.spyOn(window.HTMLMediaElement.prototype, 'play').mockResolvedValue();
    pause = jest.spyOn(window.HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    jest.spyOn(window.HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
    ({ bus } = require('../../js/b-bus.js'));
    ({ state, dom } = require('../../js/b-store.js'));
    dom.modal = $('#k-modal'); dom.modalCarouselTrack = $('.k-modal-carousel-track'); dom.modalDots = $('.k-modal-dots');
    ({ buildCarouselSlides, goToSlide } = require('../../js/b-modal-product.js'));
  });
  afterEach(() => jest.restoreAllMocks());

  test('sans vidéo, la galerie est inchangée', () => {
    buildCarouselSlides(product());
    expect(state.carouselCount).toBe(2);
    expect($('.k-modal-video-play')).toBeNull();
    expect($('.is-video')).toBeNull();
  });

  test('la vidéo est la dernière vue, comptée, et rien n’est chargé avant ▶', () => {
    buildCarouselSlides(product(VIDEO));
    expect(state.carouselCount).toBe(3);
    expect($$('.k-modal-slide')[2].dataset.video).toBe('1');
    expect($$('.k-modal-thumb')[2].getAttribute('aria-label')).toBe('Vidéo du produit');
    goToSlide(2);
    expect($('video')).toBeNull();
    expect(play).not.toHaveBeenCalled();
  });

  test('▶ lance la lecture sans changer de photo ; quitter la vue l’arrête', () => {
    buildCarouselSlides(product(VIDEO));
    goToSlide(2);
    const outside = jest.fn();
    $('.k-modal-img-wrap').addEventListener('click', outside);
    $('.k-modal-video-play').click();
    expect($('video').src).toBe(VIDEO.url);
    expect(play).toHaveBeenCalledTimes(1);
    expect(outside).not.toHaveBeenCalled();
    goToSlide(1);
    expect(pause).toHaveBeenCalled();
    expect($('video')).toBeNull();
    expect($('.k-modal-video-play').hidden).toBe(false);
  });

  test('fermer la fiche ou changer de produit arrête la lecture', () => {
    buildCarouselSlides(product(VIDEO));
    $('.k-modal-video-play').click();
    bus.emit('modal:closed');
    expect($('video')).toBeNull();
    $('.k-modal-video-play').click();
    buildCarouselSlides(product());
    expect($('video')).toBeNull();
    expect(pause).toHaveBeenCalledTimes(2);
  });

  test('une vidéo illisible laisse la couverture et le dit', () => {
    buildCarouselSlides(product(VIDEO));
    $('.k-modal-video-play').click();
    $('video').dispatchEvent(new Event('error'));
    expect($('video')).toBeNull();
    expect($('.k-modal-video-play').textContent).toBe('Vidéo indisponible');
    expect($('.k-modal-video-play').disabled).toBe(true);
  });

  test('lien de démonstration : ouvert à part, et rien sans adresse https', () => {
    const { appendDemonstrationLink } = require('../../js/b-modal-video.js');
    const zone = document.createElement('div');
    [undefined, {}, { demonstration_url: 'javascript:alert(1)' }].forEach((detail) => appendDemonstrationLink(zone, detail));
    expect(zone.children).toHaveLength(0);
    appendDemonstrationLink(zone, { demonstration_url: 'https://x.test/demo' });
    expect(zone.firstChild).toMatchObject({ href: 'https://x.test/demo', target: '_blank', rel: 'noopener noreferrer' });
    expect(zone.textContent).toBe('Voir la démonstration du produit ↗');
  });
});
