/**
 * @komerce-arch
 * @role          product-modal-video
 * @domain        shared-cart-modal
 * @layer         ui-enhancer
 * @criticality   low
 * @inputs        product_detail_video, carousel_track, carousel_events
 * @outputs       video_slide_playback
 * @depends       b-bus.js
 * @used-by       b-modal-product.js, b-modal-mobile-product.js, b-modal-desktop-product.js
 * @doctrine      video_validee_seulement, lecture_au_geste_du_client
 * @impact-areas  product-modal, media-carousel
 * @version       2026-12
 */
'use strict';

/**
 * @module b-modal-video
 * @brief Vidéo du fournisseur, dernière vue de la galerie.
 *
 * La vue est une photo ordinaire (la couverture) : balayage, miniatures et compteur la traitent
 * comme les autres. Rien n'est téléchargé avant l'appui sur ▶, et quitter la vue arrête la lecture.
 */
import { bus } from './b-bus.js';

const CONTROLS_HEIGHT = 64; // barre de lecture du navigateur : y glisser avance la vidéo, pas la galerie
let _installed = false;

/** Arrête la lecture et rend la couverture. */
export function stopModalVideo() {
  document.querySelectorAll('.k-modal-video').forEach((video) => {
    video.pause?.();
    video.removeAttribute('src');
    video.load?.(); // coupe aussi le téléchargement
    video.remove();
  });
  document.querySelectorAll('.k-modal-video-play').forEach((button) => { button.hidden = false; });
}

function play(track, button, { url, poster, left }) {
  stopModalVideo();
  const video = document.createElement('video');
  video.className = 'k-modal-video';
  video.style.left = left;
  video.controls = true;
  video.playsInline = true;
  video.setAttribute('playsinline', '');
  video.poster = poster;
  video.setAttribute('aria-label', 'Vidéo du produit');
  video.addEventListener('click', (event) => event.stopPropagation());
  video.addEventListener('touchstart', (event) => {
    const bottom = video.getBoundingClientRect().bottom;
    if (event.touches[0] && bottom - event.touches[0].clientY < CONTROLS_HEIGHT) event.stopPropagation();
  }, { passive: true });
  video.addEventListener('error', () => {
    if (!video.isConnected) return;
    stopModalVideo();
    button.disabled = true;
    button.textContent = 'Vidéo indisponible';
  });
  video.src = url;
  button.hidden = true;
  track.appendChild(video);
  const started = video.play?.();
  started?.catch?.(() => {}); // lecture refusée : les commandes restent affichées
}

/**
 * Pose ▶ sur la vue vidéo, qui glisse avec la galerie.
 * @param {HTMLElement} track - piste du carrousel
 * @param {number} index - rang de la vue
 * @param {{url: string, poster_url: string}} video - vidéo validée du contrat produit
 */
export function mountModalVideo(track, index, video) {
  const slide = track.querySelectorAll('.k-modal-slide')[index];
  if (!slide) return;
  slide.dataset.video = '1';
  const left = `${index * 100}%`;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'k-modal-video-play';
  button.style.left = `calc(${left} + 50%)`;
  button.setAttribute('aria-label', 'Lire la vidéo du produit');
  button.textContent = '▶';
  button.addEventListener('click', (event) => {
    event.stopPropagation(); // sur ordinateur, un clic dans la zone change de photo
    play(track, button, { url: video.url, poster: slide.currentSrc || slide.src, left });
  });
  track.appendChild(button);

  if (_installed) return;
  _installed = true;
  bus.on('carousel:changed', stopModalVideo);
  bus.on('modal:closed', stopModalVideo);
}

/**
 * Lien de démonstration choisi à la main (le contrat ne l'envoie que sans vidéo validée).
 * @param {HTMLElement} container - zone des détails du produit
 * @param {{demonstration_url?: string}} detail - contrat produit
 */
export function appendDemonstrationLink(container, detail) {
  const url = detail?.demonstration_url;
  if (typeof url !== 'string' || !/^https:\/\//i.test(url)) return;
  const link = document.createElement('a');
  link.className = 'k-modal-demonstration';
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = 'Voir la démonstration du produit ↗';
  link.setAttribute('aria-label', 'Voir la démonstration du produit (nouvel onglet)');
  container.appendChild(link);
}
