/**
 * @komerce-arch-lite
 * @role          platform-service-worker
 * @domain        platform
 * @layer         infrastructure
 * @owner         dashboards
 * @purpose       Service Worker — cache offline, préchargement et rotation contrôlée des assets.
 * @impact-areas  platform, boutique-cache
 * @version       2026-08
 */

'use strict';

/* Komerce SW v341 — bump mobile immédiat et cache pager unifié
 *
 * La rotation expulse le contrôleur de bump en deux temps encore chargé dans
 * certaines sessions mobiles. Le message legacy v340 fait recharger une fois
 * les onglets qui exécutent encore l'ancien listener de refresh.
 *
 * La garde anti-empoisonnement demeure : une réponse HTML reçue à la place
 * d'un script ou d'une feuille CSS n'est jamais mise en cache.
 */
const CACHE = 'komerce-v341';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys.map((key) => {
          if (key === CACHE || !key.startsWith('komerce-')) return undefined;
          console.log('[SW v341] Purge ancien cache :', key);
          return caches.delete(key);
        })
      );

      await self.clients.claim();

      const clients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      clients.forEach((client) => {
        client.postMessage({ type: 'sw-updated', version: 'v340' });
        client.postMessage({ type: 'sw-updated', version: 'v341' });
      });
    })()
  );
});

const OFFLINE_PAGE = `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Komerce — hors ligne</title>
<style>body{margin:0;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;
gap:16px;padding:24px;box-sizing:border-box;text-align:center;font:17px/1.5 system-ui,sans-serif;background:#f0f5e6;color:#1f3329}
strong{font-size:28px;color:#1b5e34}a{min-height:48px;padding:0 28px;display:flex;align-items:center;border-radius:24px;
background:#1b5e34;color:#fff;font-weight:700;text-decoration:none}</style></head><body><strong>Komerce</strong>
<div>Pas de connexion internet.<br>Votre panier est conservé sur ce téléphone.</div><a href="">Réessayer</a></body></html>`;

function offlineResponse(request) {
  if (request.mode !== 'navigate') return new Response('Hors ligne', { status: 503 });
  return new Response(OFFLINE_PAGE, {
    status: 503,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

function isCacheable(request, response) {
  if (!response || !response.ok) return false;
  if (response.type !== 'basic') return false;
  if (/(?:^|,)\s*no-store\s*(?:,|$)/i.test(response.headers.get('Cache-Control') || '')) return false;

  const contentType = (
    response.headers.get('Content-Type') || ''
  ).toLowerCase();
  const destination = request.destination;
  const pathname = new URL(request.url).pathname.toLowerCase();

  const isScript =
    destination === 'script' ||
    pathname.endsWith('.js') ||
    pathname.endsWith('.mjs');
  const isStyle =
    destination === 'style' ||
    pathname.endsWith('.css');

  if (
    isScript &&
    !contentType.includes('javascript') &&
    !contentType.includes('ecmascript')
  ) {
    return false;
  }

  if (isStyle && !contentType.includes('css')) return false;

  return true;
}

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  // Dynamic PostgreSQL market registry: no offline cache, including old entries.
  if (url.pathname === '/boutique/js/market-registry.js') return;

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (isCacheable(event.request, response)) {
          const clone = response.clone();
          caches
            .open(CACHE)
            .then((cache) => cache.put(event.request, clone))
            .catch(() => {});
        }
        return response;
      })
      .catch(() =>
        caches
          .match(event.request)
          .then(
            (cached) =>
              cached ||
              offlineResponse(event.request)
          )
      )
  );
});
