/**
 * @komerce-arch-lite
 * @role          session-hint
 * @domain        catalog
 * @layer         utility
 * @owner         public/boutique/js/b-greeting.js
 * @purpose       mémorise un jour que ce navigateur n'a pas de compte ouvert, pour ne pas interroger le serveur à chaque visite ; simple indice, jamais une autorisation
 * @impact-areas  boutique, account
 * @version       2026-12
 */
'use strict';

const KEY = 'komerce_guest_until';
const ONE_DAY = 24 * 60 * 60 * 1000;

/** Le serveur vient de répondre « pas de session ». */
export function rememberGuest() {
  try { localStorage.setItem(KEY, String(Date.now() + ONE_DAY)); } catch (_) { /* stockage refusé : on redemandera */ }
}

export function forgetGuest() {
  try { localStorage.removeItem(KEY); } catch (_) { /* rien à oublier */ }
}

/** Vrai seulement si l'absence de session est récente et qu'aucune connexion n'a suivi. */
export function isKnownGuest() {
  try {
    if (localStorage.getItem('komerce_session') === '1') return false;
    const until = Number(localStorage.getItem(KEY));
    return until > Date.now() && until <= Date.now() + ONE_DAY;
  } catch (_) {
    return false;
  }
}

if (typeof window !== 'undefined') window.addEventListener('komerce:identity-authenticated', forgetGuest);
