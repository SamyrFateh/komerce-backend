'use strict';


/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
/**
 * tests/unit/b-modal-image-ux.test.js
 *
 * Module js/b-modal-image-ux.js â€” compteur 1/N, bouton "Voir en grand",
 * lightbox plein Ã©cran, swipe, Escape et sync carousel.
 *
 * PDC-4 ajoute une diffÃ©rence intentionnelle : une fiche dÃ©tail mobile enrichie
 * montre le compteur dÃ¨s 2 mÃ©dias, alors que le parcours legacy conserve son
 * seuil historique > 5 images.
 */

describe('b-modal-image-ux', () => {
  let bus, state, dom, setupImageUX;

  function buildModalDom(imgCount) {
    dom.modal = document.createElement('div');
    let slidesHtml = '';
    for (let i = 0; i < imgCount; i++) {
      slidesHtml += `<img class="k-modal-slide" src="https://res.cloudinary.com/x/image/upload/f_auto,q_auto,w_800/img${i}.jpg">`;
    }
    dom.modal.innerHTML =
      '<div class="k-modal-carousel">' +
        '<div class="k-modal-carousel-track">' + slidesHtml + '</div>' +
      '</div>' +
      '<div class="k-modal-counter"></div>' +
      '<div class="k-modal-dots"></div>' +
      '<div class="k-modal-img-wrap"></div>';
    document.body.appendChild(dom.modal);

    const fsWrap = document.createElement('div');
    fsWrap.className = 'k-modal-fullscreen';
    fsWrap.innerHTML =
      '<div class="k-modal-fullscreen-track"></div>' +
      '<div class="k-modal-fullscreen-counter"></div>' +
      '<button class="k-modal-fullscreen-close"></button>';
    document.body.appendChild(fsWrap);
  }

  beforeEach(() => {
    jest.resetModules();
    document.body.innerHTML = '';
    // Une lightbox d'un autre cas peut avoir verrouillé l'overflow en inline.
    document.body.style.overflow = '';

    ({ bus } = require('../../js/b-bus.js'));
    ({ state, dom } = require('../../js/b-store.js'));
    ({ setupImageUX } = require('../../js/b-modal-image-ux.js'));

    state.carouselIndex = 0;
    state.modalProductDetail = null;
    window.matchMedia = jest.fn().mockReturnValue({ matches: false });
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { cb(); return 1; });
  });

  describe('compteur 1/N', () => {
    test('<= 5 images legacy -> compteur masquÃ©, dots rÃ©affichÃ©s', () => {
      buildModalDom(3);
      setupImageUX();
      expect(document.querySelector('.k-modal-counter').classList.contains('is-visible')).toBe(false);
      expect(document.querySelector('.k-modal-dots').style.display).toBe('');
    });

    test('fiche dÃ©tail mobile enrichie -> compteur visible dÃ¨s 2 mÃ©dias', () => {
      buildModalDom(2);
      state.modalProductDetail = { product: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' } };
      window.matchMedia = jest.fn().mockReturnValue({ matches: true });

      setupImageUX();

      const counter = document.querySelector('.k-modal-counter');
      expect(counter.classList.contains('is-visible')).toBe(true);
      expect(counter.textContent).toContain('1');
      expect(counter.textContent).toContain('2');
      expect(document.querySelector('.k-modal-dots').style.display).toBe('none');
    });

    test('fiche dÃ©tail desktop conserve le seuil historique du compteur', () => {
      buildModalDom(2);
      state.modalProductDetail = { product: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' } };
      window.matchMedia = jest.fn().mockReturnValue({ matches: false });

      setupImageUX();

      expect(document.querySelector('.k-modal-counter').classList.contains('is-visible')).toBe(false);
      expect(document.querySelector('.k-modal-dots').style.display).toBe('');
    });

    test('> 5 images -> compteur "1/N" visible, dots masquÃ©s', () => {
      buildModalDom(8);
      setupImageUX();
      const counter = document.querySelector('.k-modal-counter');
      expect(counter.classList.contains('is-visible')).toBe(true);
      expect(counter.textContent).toContain('1');
      expect(counter.textContent).toContain('8');
      expect(document.querySelector('.k-modal-dots').style.display).toBe('none');
    });

    test('pas de .k-modal-counter dans le DOM -> ne plante pas', () => {
      dom.modal = document.createElement('div');
      dom.modal.innerHTML = '<div class="k-modal-carousel"><div class="k-modal-carousel-track"></div></div>';
      document.body.appendChild(dom.modal);
      expect(() => setupImageUX()).not.toThrow();
    });
  });

  describe('bouton "Voir en grand"', () => {
    test('injectÃ© dans .k-modal-img-wrap', () => {
      buildModalDom(3);
      setupImageUX();
      const btn = document.querySelector('.k-modal-view-full');
      expect(btn).not.toBeNull();
      expect(btn.getAttribute('aria-label')).toBe('Voir en grand');
    });

    test('mobile -> le hero suffit, aucun bouton Voir en grand injectÃ©', () => {
      buildModalDom(3);
      window.matchMedia = jest.fn().mockReturnValue({ matches: true });

      setupImageUX();

      expect(document.querySelector('.k-modal-view-full')).toBeNull();
    });

    test('rÃ©-ouverture (2e appel) -> pas de doublon du bouton', () => {
      buildModalDom(3);
      setupImageUX();
      setupImageUX();
      expect(document.querySelectorAll('.k-modal-view-full').length).toBe(1);
    });

    test('clic sur le bouton -> ouvre la lightbox fullscreen', () => {
      buildModalDom(3);
      setupImageUX();
      document.querySelector('.k-modal-view-full').click();
      expect(document.querySelector('.k-modal-fullscreen').classList.contains('is-open')).toBe(true);
    });
  });

  describe('lightbox fullscreen', () => {
    test('affiche les slides en haute rÃ©solution (w_800 -> w_1600)', () => {
      buildModalDom(3);
      setupImageUX();
      document.querySelector('.k-modal-view-full').click();
      const imgs = document.querySelectorAll('.k-modal-fullscreen-slide img');
      expect(imgs.length).toBe(5); // 3 images réelles + 2 fantômes
      expect(imgs[1].src).toContain('w_1600');
      expect(imgs[1].src).not.toContain('w_800');
    });

    test('compteur fullscreen affiche 1/N Ã  l\'ouverture', () => {
      buildModalDom(3);
      setupImageUX();
      document.querySelector('.k-modal-view-full').click();
      expect(document.querySelector('.k-modal-fullscreen-counter').textContent).toContain('1');
      expect(document.querySelector('.k-modal-fullscreen-counter').textContent).toContain('3');
    });

    test('bouton close -> ferme la lightbox et restaure overflow', () => {
      buildModalDom(3);
      setupImageUX();
      document.querySelector('.k-modal-view-full').click();
      document.querySelector('.k-modal-fullscreen-close').click();
      expect(document.querySelector('.k-modal-fullscreen').classList.contains('is-open')).toBe(false);
      expect(document.body.style.overflow).toBe('');
    });

    test('clic sur le fond (pas sur l\'image) -> ferme', () => {
      buildModalDom(3);
      setupImageUX();
      document.querySelector('.k-modal-view-full').click();
      const fs = document.querySelector('.k-modal-fullscreen');
      fs.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(fs.classList.contains('is-open')).toBe(false);
    });

    test('swipe horizontal > 44px change de slide', () => {
      buildModalDom(3);
      setupImageUX();
      document.querySelector('.k-modal-view-full').click();
      const fs = document.querySelector('.k-modal-fullscreen');
      const start = new Event('touchstart');
      start.touches = [{ clientX: 200 }];
      fs.dispatchEvent(start);
      const end = new Event('touchend');
      end.changedTouches = [{ clientX: 100 }];
      fs.dispatchEvent(end);
      expect(document.querySelector('.k-modal-fullscreen-counter').textContent).toContain('2');
    });

    test('swipe < 44px -> ignorÃ© (pas de changement de slide)', () => {
      buildModalDom(3);
      setupImageUX();
      document.querySelector('.k-modal-view-full').click();
      const fs = document.querySelector('.k-modal-fullscreen');
      const start = new Event('touchstart');
      start.touches = [{ clientX: 200 }];
      fs.dispatchEvent(start);
      const end = new Event('touchend');
      end.changedTouches = [{ clientX: 190 }];
      fs.dispatchEvent(end);
      expect(document.querySelector('.k-modal-fullscreen-counter').textContent).toContain('1');
    });


    test('ghost infini : 3/3 → 1/3 puis 1/3 → 3/3, snap invisible après transition', () => {
      buildModalDom(3); setupImageUX();
      const { openCurrentImageFullscreen } = require('../../js/b-modal-image-ux.js');
      openCurrentImageFullscreen(2);
      const fs = document.querySelector('.k-modal-fullscreen');
      const track = fs.querySelector('.k-modal-fullscreen-track');
      expect(document.querySelectorAll('.k-modal-fullscreen-slide[data-ghost="1"]')).toHaveLength(2);
      expect(track.style.transform).toBe('translateX(-300%)');
      function swipe(x0,x1) {
        const st = new Event('touchstart'); st.touches=[{clientX:x0,clientY:170}]; fs.dispatchEvent(st);
        const end = new Event('touchend'); end.changedTouches=[{clientX:x1,clientY:170}];end.touches=[];
        fs.dispatchEvent(end);
      }
      swipe(230,150);
      expect(fs.querySelector('.k-modal-fullscreen-counter').textContent).toContain('1');
      expect(track.style.transform).toBe('translateX(-400%)');
      track.dispatchEvent(new Event('transitionend'));
      expect(track.style.transform).toBe('translateX(-100%)');
      swipe(120,200);
      expect(fs.querySelector('.k-modal-fullscreen-counter').textContent).toContain('3');
      expect(track.style.transform).toBe('translateX(0%)');
      track.dispatchEvent(new Event('transitionend'));
      expect(track.style.transform).toBe('translateX(-300%)');
      fs.querySelector('.k-modal-fullscreen-close').click();
    });

    test('swipe haut ferme seulement la lightbox et restaure la galerie sur image N', () => {
      buildModalDom(3);setupImageUX();
      const { openCurrentImageFullscreen } = require('../../js/b-modal-image-ux.js');
      const returned = jest.fn();
      bus.on('carousel:fullscreen-return',returned);
      openCurrentImageFullscreen(1);
      const fs = document.querySelector('.k-modal-fullscreen');
      const st = new Event('touchstart');st.touches=[{clientX:140,clientY:270}];fs.dispatchEvent(st);
      const end = new Event('touchend');end.changedTouches=[{clientX:145,clientY:140}];end.touches=[];
      fs.dispatchEvent(end);
      expect(fs.classList.contains('is-open')).toBe(false);
      expect(returned).toHaveBeenCalledWith(1);
      expect(document.body.style.overflow).toBe('');
    });

    test('pinch multi-doigts ne déclenche jamais le swipe vertical de sortie', () => {
      buildModalDom(3);setupImageUX();
      document.querySelector('.k-modal-view-full').click();
      const fs = document.querySelector('.k-modal-fullscreen');
      const st=new Event('touchstart');st.touches=[{clientX:90,clientY:240},{clientX:210,clientY:240}];
      fs.dispatchEvent(st);
      const end=new Event('touchend');end.changedTouches=[{clientX:90,clientY:100}];end.touches=[];
      fs.dispatchEvent(end);
      expect(fs.classList.contains('is-open')).toBe(true);
      fs.querySelector('.k-modal-fullscreen-close').click();
    });

    test('média unique : aucun slide fantôme', () => {
      buildModalDom(1);setupImageUX();
      document.querySelector('.k-modal-view-full').click();
      expect(document.querySelectorAll('.k-modal-fullscreen-slide')).toHaveLength(1);
      document.querySelector('.k-modal-fullscreen-close').click();
    });

    test('Escape ferme la lightbox si ouverte', () => {
      buildModalDom(3);
      setupImageUX();
      document.querySelector('.k-modal-view-full').click();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      expect(document.querySelector('.k-modal-fullscreen').classList.contains('is-open')).toBe(false);
    });

    test('le retour du téléphone quitte la photo : elle a sa propre étape, au-dessus de la fiche', () => {
      window.history.replaceState({ kModal: true }, '');
      buildModalDom(3);
      setupImageUX();
      document.querySelector('.k-modal-view-full').click();
      expect(window.history.state).toEqual({ kModal: true, kZoom: true });
      const back = jest.spyOn(window.history, 'back').mockImplementation(() => {});
      window.dispatchEvent(new PopStateEvent('popstate', { state: { kModal: true } }));
      expect(document.querySelector('.k-modal-fullscreen').classList.contains('is-open')).toBe(false);
      expect(back).not.toHaveBeenCalled();
      document.querySelector('.k-modal-view-full').click();
      document.querySelector('.k-modal-fullscreen-close').click();
      expect(back).toHaveBeenCalledTimes(1);
      back.mockRestore();
      window.history.replaceState(null, '');
    });

    test('aucune image -> le clic ne fait rien (pas de lightbox vide)', () => {
      buildModalDom(0);
      setupImageUX();
      document.querySelector('.k-modal-view-full').click();
      expect(document.querySelector('.k-modal-fullscreen').classList.contains('is-open')).toBe(false);
    });

    test('handlers fullscreen (Escape, swipe) installÃ©s une seule fois mÃªme aprÃ¨s 2 setupImageUX()', () => {
      buildModalDom(3);
      setupImageUX();
      setupImageUX();
      document.querySelector('.k-modal-view-full').click();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      expect(document.querySelector('.k-modal-fullscreen').classList.contains('is-open')).toBe(false);
    });
  });

  describe('tap sur l\'image principale (mobile uniquement)', () => {
    test('mobile (<=899px) -> tap ouvre la lightbox', () => {
      buildModalDom(3);
      window.matchMedia = jest.fn().mockReturnValue({ matches: true });
      setupImageUX();
      document.querySelector('.k-modal-carousel').click();
      expect(document.querySelector('.k-modal-fullscreen').classList.contains('is-open')).toBe(true);
    });

    test('desktop (>899px) -> tap n\'ouvre rien', () => {
      buildModalDom(3);
      window.matchMedia = jest.fn().mockReturnValue({ matches: false });
      setupImageUX();
      document.querySelector('.k-modal-carousel').click();
      expect(document.querySelector('.k-modal-fullscreen').classList.contains('is-open')).toBe(false);
    });

    test('desktop, media unique sans variantes -> le hero reste la vue finale', () => {
      buildModalDom(1);
      state.modalSelection = { selection_supported: false };
      window.matchMedia = jest.fn().mockReturnValue({ matches: false });
      setupImageUX();

      document.querySelector('.k-modal-carousel').click();

      const fs = document.querySelector('.k-modal-fullscreen');
      expect(fs).not.toBeNull();
      expect(fs.classList.contains('is-open')).toBe(false);
    });
    test('desktop, mÃ©dia unique avec variantes -> clic ne dÃ©tourne pas le configurateur', () => {
      buildModalDom(1);
      dom.modal.classList.add('k-modal--has-variants');
      state.modalSelection = { selection_supported: true };
      window.matchMedia = jest.fn().mockReturnValue({ matches: false });
      setupImageUX();

      document.querySelector('.k-modal-carousel').click();

      expect(document.querySelector('.k-modal-fullscreen').classList.contains('is-open')).toBe(false);
    });
  });

  describe('sync carousel:changed', () => {
    test('bus.emit("carousel:changed", idx) met Ã  jour le compteur (>5 images)', () => {
      buildModalDom(8);
      setupImageUX();
      bus.emit('carousel:changed', 4);
      expect(document.querySelector('.k-modal-counter').textContent).toContain('5');
    });
  });


  describe('fullscreen : états bordures et sources du carousel', () => {
    function swipe(fs, type, x, y, options = {}) {
      const ev = new Event(type, { bubbles: true, cancelable: true });
      ev.touches = type === 'touchend' ? [] : [{ clientX: x, clientY: y }];
      ev.changedTouches = options.noChange ? [] : [{ clientX: x, clientY: y }];
      fs.dispatchEvent(ev);
    }

    test('démarrage initial sans overlay préexistant : création unique accessible', () => {
      buildModalDom(2);
      document.querySelector('.k-modal-fullscreen').remove();
      setupImageUX();
      const ux = require('../../js/b-modal-image-ux.js');
      ux.openCurrentImageFullscreen(1);
      const fs = document.querySelector('.k-modal-fullscreen');
      expect(fs.getAttribute('role')).toBe('dialog');
      expect(fs.getAttribute('aria-modal')).toBe('true');
      expect(fs.getAttribute('aria-label')).toBe('Image produit agrandie');
      expect(fs.querySelector('.k-modal-fullscreen-track').style.transform).toBe('translateX(-200%)');
      fs.querySelector('.k-modal-fullscreen-close').click();
      fs.querySelector('.k-modal-fullscreen-close').click(); // fermé : idempotent
      expect(ux.isImageFullscreenOpen()).toBe(false);
      bus.emit('modal:closed'); // idempotent même lorsque déjà fermé
    });

    test('retour au carousel lors de Escape ; événements au mauvais target ignorés', () => {
      buildModalDom(3);setupImageUX();
      const ux = require('../../js/b-modal-image-ux.js');
      const got = jest.fn();
      bus.on('carousel:fullscreen-return', got);
      ux.openCurrentImageFullscreen(2);
      const fs=document.querySelector('.k-modal-fullscreen');
      const track=fs.querySelector('.k-modal-fullscreen-track');
      swipe(fs,'touchstart',200,200);
      swipe(fs,'touchend',110,200);
      track.querySelector('img').dispatchEvent(new Event('transitionend',{bubbles:true}));
      expect(track.style.transform).toBe('translateX(-400%)'); // image, pas track
      track.dispatchEvent(new Event('transitionend'));
      expect(track.style.transform).toBe('translateX(-100%)');
      document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));
      expect(got).toHaveBeenCalledWith(0);
      bus.off('carousel:fullscreen-return',got);
    });

    test('touchend après swipe empêché : le click synthétique sur le fond ne ferme pas', () => {
      buildModalDom(3);setupImageUX();
      document.querySelector('.k-modal-view-full').click();
      jest.useFakeTimers(); // après ouverture (le rendu initial utilise rAF)
      const fs=document.querySelector('.k-modal-fullscreen');
      swipe(fs,'touchstart',160,210);
      swipe(fs,'touchend',100,210);
      fs.click();
      expect(fs.classList.contains('is-open')).toBe(true);
      jest.advanceTimersByTime(270);
      fs.click();
      expect(fs.classList.contains('is-open')).toBe(false);
      jest.useRealTimers();
    });

    test('touchend court, glissé et multitouch sur la galerie : seul le tap simple ouvre', () => {
      buildModalDom(3);
      window.matchMedia = jest.fn().mockReturnValue({ matches: true });
      setupImageUX();
      const carousel=document.querySelector('.k-modal-carousel');
      function dispatch(type, points) {
        const e = new Event(type,{bubbles:true,cancelable:true});
        e.touches = type==='touchend' ? [] : points;
        e.changedTouches=points;
        carousel.dispatchEvent(e);
      }
      dispatch('touchstart',[{clientX:200,clientY:200}]);
      dispatch('touchend',[{clientX:150,clientY:200}]);
      expect(document.querySelector('.k-modal-fullscreen').classList.contains('is-open')).toBe(false);
      dispatch('touchstart',[{clientX:200,clientY:200},{clientX:300,clientY:200}]);
      dispatch('touchend',[{clientX:200,clientY:200},{clientX:300,clientY:200}]);
      expect(document.querySelector('.k-modal-fullscreen').classList.contains('is-open')).toBe(false);
      dispatch('touchstart',[{clientX:200,clientY:200}]);
      dispatch('touchend',[{clientX:201,clientY:202}]);
      expect(document.querySelector('.k-modal-fullscreen').classList.contains('is-open')).toBe(true);
      document.querySelector('.k-modal-fullscreen-close').click();
    });

    test('compteur suit la zone réelle du portrait object-fit contain, y compris resize', () => {
      buildModalDom(2);
      state.modalProductDetail={ product: { id: 'portrait' } };
      window.matchMedia=jest.fn().mockReturnValue({ matches: true });
      const wrap=document.querySelector('.k-modal-img-wrap');
      const counter=document.querySelector('.k-modal-counter');
      wrap.appendChild(counter);
      wrap.getBoundingClientRect=()=>({ width:390, height:220 });
      const img=document.querySelector('.k-modal-slide');
      Object.defineProperty(img,'naturalWidth',{configurable:true,value:500});
      Object.defineProperty(img,'naturalHeight',{configurable:true,value:1000});
      setupImageUX();
      expect(counter.style.getPropertyValue('--k-counter-right')).toBe('150px');
      expect(counter.style.getPropertyValue('--k-counter-bottom')).toBe('10px');
      window.dispatchEvent(new Event('resize'));
      expect(counter.classList.contains('is-visible')).toBe(true);
    });
  });

  describe('gestes avancés ghost — protections et cycle de vie', () => {
    function send(fs, type, x, y, options = {}) {
      const event = new Event(type, { bubbles: true, cancelable: true });
      const p = { clientX: x, clientY: y };
      const points = options.multi ? [p, { clientX: x + 120, clientY: y }] : [p];
      event.touches = type === 'touchend' || type === 'touchcancel' ? [] : points;
      event.changedTouches = type === 'touchend' && options.noChanged ? [] : points;
      fs.dispatchEvent(event);
      return event;
    }
    function startWithSlides(count = 3, idx = 0) {
      buildModalDom(count);
      setupImageUX();
      const api = require('../../js/b-modal-image-ux.js');
      api.openCurrentImageFullscreen(idx);
      const fs = document.querySelector('.k-modal-fullscreen');
      return { fs, track: fs.querySelector('.k-modal-fullscreen-track'), api };
    }

    test('état observable, réouverture, aucune seconde visionneuse ou handler', () => {
      const { fs, api } = startWithSlides(3, 1);
      expect(api.isImageFullscreenOpen()).toBe(true);
      api.openCurrentImageFullscreen(0);
      expect(document.querySelectorAll('.k-modal-fullscreen')).toHaveLength(1);
      expect(fs.querySelector('.k-modal-fullscreen-counter').textContent).toContain('2');
      fs.querySelector('.k-modal-fullscreen-close').click();
      expect(api.isImageFullscreenOpen()).toBe(false);
      api.openCurrentImageFullscreen(2);
      expect(api.isImageFullscreenOpen()).toBe(true);
      expect(fs.querySelector('.k-modal-fullscreen-counter').textContent).toContain('3');
      fs.querySelector('.k-modal-fullscreen-close').click();
    });

    test('le modal:closed externe ferme la lightbox sans restituer un média sur modal fermée', () => {
      const { fs, api } = startWithSlides(3, 2);
      const returnSpy = jest.fn();
      bus.on('carousel:fullscreen-return', returnSpy);
      bus.emit('modal:closed');
      expect(api.isImageFullscreenOpen()).toBe(false);
      expect(fs.classList.contains('is-open')).toBe(false);
      expect(returnSpy).not.toHaveBeenCalled();
      bus.off('carousel:fullscreen-return', returnSpy);
    });

    test('fermeture rend le focus initial et son overflow propre à la PDP', () => {
      const before = document.createElement('button');
      before.textContent = 'origine';
      document.body.appendChild(before);
      before.focus();
      document.body.style.overflow = 'auto';
      const { fs } = startWithSlides(2, 0);
      expect(document.body.style.overflow).toBe('hidden');
      fs.querySelector('.k-modal-fullscreen-close').click();
      expect(document.body.style.overflow).toBe('auto');
      expect(document.activeElement).toBe(before);
      document.body.style.overflow = '';
    });

    test('swipe diagonal, gestes sous seuil et absence de changedTouches ne modifient pas la photo', () => {
      const { fs, track } = startWithSlides(3, 0);
      send(fs, 'touchstart', 200, 200);
      send(fs, 'touchend', 170, 125); // vertical prédominant, <90px de sortie
      expect(track.style.transform).toBe('translateX(-100%)');
      send(fs, 'touchstart', 200, 200);
      send(fs, 'touchend', 155, 200); // exactement 45px : avance
      expect(track.style.transform).toBe('translateX(-200%)');
      send(fs, 'touchstart', 140, 150);
      send(fs, 'touchend', 0, 0, { noChanged: true });
      expect(track.style.transform).toBe('translateX(-200%)');
      expect(fs.classList.contains('is-open')).toBe(true);
      fs.querySelector('.k-modal-fullscreen-close').click();
    });

    test('touchmove mono puis pinch et touchcancel empêchent fermeture accidentelle', () => {
      const { fs } = startWithSlides(2);
      send(fs, 'touchstart', 170, 280);
      send(fs, 'touchmove', 169, 250);
      send(fs, 'touchmove', 169, 220, { multi: true });
      send(fs, 'touchend', 169, 100);
      expect(fs.classList.contains('is-open')).toBe(true);
      send(fs, 'touchstart', 170, 280);
      send(fs, 'touchcancel', 170, 250);
      send(fs, 'touchend', 169, 100);
      expect(fs.classList.contains('is-open')).toBe(true);
      fs.querySelector('.k-modal-fullscreen-close').click();
    });

    test('viewport pinch-zoom agrandi : le swipe haut et horizontal sont ignorés', () => {
      const { fs, track } = startWithSlides(3);
      Object.defineProperty(window, 'visualViewport', { configurable: true, value: { scale: 2 } });
      send(fs, 'touchstart', 150, 300);
      send(fs, 'touchend', 151, 100);
      expect(fs.classList.contains('is-open')).toBe(true);
      send(fs, 'touchstart', 220, 200);
      send(fs, 'touchend', 110, 200);
      expect(track.style.transform).toBe('translateX(-100%)');
      delete window.visualViewport;
      fs.querySelector('.k-modal-fullscreen-close').click();
    });

    test('ghost : fallback 380ms normalise même sans transitionend et ignore les gestes concurrentiels', () => {
      jest.useFakeTimers();
      const { fs, track } = startWithSlides(3, 2);
      send(fs, 'touchstart', 200, 150);
      send(fs, 'touchend', 110, 150);
      expect(track.style.transform).toBe('translateX(-400%)');
      send(fs, 'touchstart', 190, 150);
      send(fs, 'touchend', 100, 150);
      expect(track.style.transform).toBe('translateX(-400%)');
      jest.advanceTimersByTime(400);
      expect(track.style.transform).toBe('translateX(-100%)');
      fs.querySelector('.k-modal-fullscreen-close').click();
      jest.useRealTimers();
    });

    test('tap sur surface ou slide vide ferme, clic sur image ne ferme pas', () => {
      const { fs } = startWithSlides(2);
      fs.querySelector('.k-modal-fullscreen-slide img').click();
      expect(fs.classList.contains('is-open')).toBe(true);
      fs.querySelector('.k-modal-fullscreen-slide').click();
      expect(fs.classList.contains('is-open')).toBe(false);
      const api=require('../../js/b-modal-image-ux.js');
      api.openCurrentImageFullscreen(0);
      fs.click();
      expect(fs.classList.contains('is-open')).toBe(false);
    });
  });


});
