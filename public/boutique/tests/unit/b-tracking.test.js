'use strict';


/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
/**
 * tests/unit/b-tracking.test.js
 *
 * Module js/b-tracking.js (395L) — suivi de commande (référence directe ou
 * OTP + historique). 0% de couverture réelle avant cette session (jamais
 * testé, jamais mocké non plus dans les autres suites).
 *
 * Couverture visée :
 *   buildTimeline()       : position done/current/à venir pour chaque statut,
 *                           statut inconnu (idx = -1, rien "done"/"current").
 *   getStatusDisplay()    : tous les statuts connus + fallback inconnu.
 *   formatOrderDate()     : aujourd'hui / hier / "il y a N jours" / date
 *                           complète / vide / date invalide (catch).
 *   renderOrdersHistory() : liste vide vs cartes rendues.
 *   renderOrderDetail()   : rendu d'une seule commande.
 *   renderMyOrdersList()  : cartes construites, clic carte -> apiGet détail,
 *                           erreur réseau -> toast, clic "chercher autre".
 *   renderTrackView()     : montage/ancrage, cas 0 commande -> mode recherche,
 *                           cas commandes présentes -> renderMyOrdersList.
 *   renderTrackViewSearchMode() :
 *     - recherche rapide par référence (6 caractères, succès, erreur "introuvable")
 *     - bascule vers le mode OTP historique
 *     - demande de code (succès/erreur), vérification (succès/erreur),
 *       chargement du tracking après OTP (avec et sans commandes), renvoi de code.
 *
 * b-phone.js est mocké (comme dans b-checkout.test.js) pour isoler la logique
 * propre à b-tracking.js ; sa propre couverture est assurée par
 * tests/unit/b-phone.test.js.
 */

jest.mock('../../js/b-utils.js', () => ({
  sanitize: jest.fn((s) => String(s ?? '')),
  optimizeImgUrl: jest.fn((url) => url),
  fmt: jest.fn((n) => n + ' KMF'),
  apiGet: jest.fn(),
  apiPost: jest.fn(),
  apiDownload: jest.fn(),
}));
jest.mock('../../js/b-cart-core.js', () => ({
  showToast: jest.fn(),
}));
jest.mock('../../js/b-phone.js', () => ({
  PHONE_COUNTRIES: [{ code: '+269', name: 'Comores', digits: 7 }],
  DEFAULT_IDENTITY_PHONE_CODE: '+269',
  defaultIdentityPhoneCode: () => '+269',
  phoneBlockHTML: jest.fn(
    (selId, inpId, code) =>
      `<select id="${selId}"></select><input id="${inpId}" type="tel" data-default="${code}">`
  ),
  buildPhoneSelect: jest.fn(),
  buildE164: jest.fn((code, raw) => code + raw.replace(/\D/g, '')),
  digitsOnly: jest.fn((v) => (v || '').replace(/\D/g, '')),
  normalizeLocal: jest.fn((code, digits) => digits),
}));
jest.mock('../../js/group/shared-cart-library-api.js', () => ({
  getSharedCartLibrary: jest.fn(),
  sharedListDisplayLabel: jest.fn(({ isCreator = false, creatorFirstName = null, organizerFullName = null } = {}) => {
    if (isCreator) return 'Ma liste';
    const raw = String(creatorFirstName || organizerFullName || '').trim();
    const firstName = raw ? raw.split(/\s+/)[0] : '';
    return firstName ? 'Liste de ' + firstName : 'Liste reçue';
  }),
}));
jest.mock('../../js/group/shared-cart-surface-api.js', () => ({
  activateFromParticipantUrl: jest.fn(),
}));
jest.mock('../../js/b-nav.js', () => ({
  switchView: jest.fn(),
  activateNavTab: jest.fn(),
}));
jest.mock('../../js/b-identity.js', () => ({
  requireIdentity: jest.fn(),
  restoreIdentity: jest.fn(),
}));

const { apiGet, apiPost, apiDownload } = require('../../js/b-utils.js');
const { showToast } = require('../../js/b-cart-core.js');
const { flush } = require('./helpers/boutiqueTestKit');
const { getSharedCartLibrary } = require('../../js/group/shared-cart-library-api.js');
const { activateFromParticipantUrl } = require('../../js/group/shared-cart-surface-api.js');
const { switchView, activateNavTab } = require('../../js/b-nav.js');
const { requireIdentity, restoreIdentity } = require('../../js/b-identity.js');
const {
  buildTimeline,
  getStatusDisplay,
  formatOrderDate,
  renderOrdersHistory,
  renderOrderDetail,
  renderMyOrdersList,
  renderTrackView,
  renderTrackViewSearchMode,
  renderListsTab,
} = require('../../js/b-tracking.js');

beforeEach(() => {
  document.body.innerHTML = '';
  jest.useRealTimers();
  restoreIdentity.mockResolvedValue({ phone: '+2691234567' });
});

describe('buildTimeline', () => {
  it('marque les étapes précédentes comme "done" et l\'étape courante comme "current"', () => {
    const html = buildTimeline('shipped');
    // shipped est l'index 2 (0:pending,1:preparation,2:shipped,...)
    const doneCount = (html.match(/k-track-step-dot done/g) || []).length;
    const currentCount = (html.match(/k-track-step-dot current/g) || []).length;
    expect(doneCount).toBe(2);
    expect(currentCount).toBe(1);
  });

  it('ne marque rien comme done/current pour un statut inconnu', () => {
    const html = buildTimeline('statut-bidon');
    expect(html).not.toContain('done');
    expect(html).not.toContain('current');
  });

  it('affiche l\'icône du step au lieu du check si non terminé', () => {
    const html = buildTimeline('pending');
    expect(html).toContain('À venir');
    expect(html).not.toContain('⚙️'); // une étape future n'est pas réalisée
  });
});

describe('getStatusDisplay', () => {
  it.each([
    ['pending', 'En attente'],
    ['confirmed', 'Confirmée'],
    ['paid', 'Payée'],
    ['shipped', 'Expédiée'],
    ['available', 'Au relais'],
    ['collected', 'Retirée'],
    ['cancelled', 'Annulée'],
  ])('mappe le statut %s vers le libellé attendu', (status, label) => {
    expect(getStatusDisplay(status).label).toBe(label);
  });

  it('retombe sur un affichage générique pour un statut inconnu', () => {
    const d = getStatusDisplay('truc-inconnu');
    expect(d.label).toBe('truc-inconnu');
    expect(d.cls).toBe('pending');
    expect(d.emoji).toBe('📦');
  });

  it('gère un statut vide/undefined', () => {
    const d = getStatusDisplay(undefined);
    expect(d.label).toBe('Inconnu');
  });
});

describe('formatOrderDate', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-07-06T12:00:00Z'));
  });
  afterEach(() => jest.useRealTimers());

  it('retourne une chaîne vide si pas de date', () => {
    expect(formatOrderDate(null)).toBe('');
    expect(formatOrderDate('')).toBe('');
  });

  it("retourne \"Aujourd'hui\" pour une date du jour", () => {
    expect(formatOrderDate('2026-07-06T08:00:00Z')).toBe("Aujourd'hui");
  });

  it('retourne "Hier" pour la veille', () => {
    expect(formatOrderDate('2026-07-05T08:00:00Z')).toBe('Hier');
  });

  it('retourne "Il y a N jours" pour moins d\'une semaine', () => {
    expect(formatOrderDate('2026-07-02T08:00:00Z')).toBe('Il y a 4 jours');
  });

  it('retourne une date formatée au-delà d\'une semaine', () => {
    const result = formatOrderDate('2026-06-01T08:00:00Z');
    expect(result).not.toBe('');
    expect(result).not.toContain('Il y a');
  });

  it('ne plante pas sur une date non parseable (Date invalide gérée par le moteur, pas par le catch)', () => {
    // new Date(str-invalide) ne lève pas en JS — elle produit un objet Date
    // invalide, et toLocaleDateString renvoie "Invalid Date" plutôt que de
    // lever une exception. Le catch de formatOrderDate n'est donc atteint
    // que dans des cas plus exotiques (non reproductibles simplement ici) ;
    // on vérifie seulement l'absence de crash.
    expect(() => formatOrderDate('n\'importe-quoi-de-non-parseable-!!')).not.toThrow();
  });
});

describe('renderOrdersHistory', () => {
  it('affiche un message si aucune commande', () => {
    const container = document.createElement('div');
    renderOrdersHistory([], container);
    expect(container.textContent).toContain('Aucune commande trouvée');
  });

  it('rend une carte par commande', () => {
    const container = document.createElement('div');
    renderOrdersHistory(
      [
        { reference: 'K1AAAA', total_amount: 1000, status: 'pending', created_at: '2026-07-01T00:00:00Z' },
        { reference: 'K2BBBB', total_amount: 2000, status: 'shipped', created_at: '2026-07-02T00:00:00Z' },
      ],
      container
    );
    expect(container.querySelectorAll('.k-order-card').length).toBe(2);
    expect(container.textContent).toContain('K1AAAA');
    expect(container.textContent).toContain('K2BBBB');
  });
});

describe('renderOrderDetail', () => {
  it('rend la carte de la commande avec sa timeline', () => {
    const container = document.createElement('div');
    renderOrderDetail({ reference: 'K9ZZZZ', total_amount: 5000, status: 'available' }, container);
    expect(container.querySelector('.k-order-ref').textContent).toBe('K9ZZZZ');
    expect(container.querySelector('.k-track-steps')).not.toBeNull();
  });

  it.each([['total_kmf', 'KC1'], ['totalKmf', 'KC2']])('lit le total serveur %s (pas 0 KMF)', (field, ref) => {
    const container = document.createElement('div');
    renderOrderDetail({ reference: ref, [field]: 98765, status: 'pending' }, container);
    expect(container.querySelector('.k-order-card-total').textContent).toMatch(/98\s?765|98.765/);
  });

  it('utilise l\'id comme repli si reference absente', () => {
    const container = document.createElement('div');
    renderOrderDetail({ id: 'internal-id-1', total_amount: 0, status: 'pending' }, container);
    expect(container.querySelector('.k-order-ref').textContent).toBe('internal-id-1');
  });

  it('ne charge aucune ressource privée dans le contexte public par référence', () => {
    const container = document.createElement('div');
    renderOrderDetail({ reference: 'KPUBLIC', total_amount: 5000, status: 'pending' }, container);
    expect(container.querySelector('.k-order-essentials')).toBeNull();
    expect(apiGet).not.toHaveBeenCalled();
  });

  it('affiche seulement facture, remboursement et solde wallet positif', () => {
    const container = document.createElement('div');
    renderOrderDetail(
      { reference: 'K9ZZZZ', total_amount: 5000, status: 'available' },
      container,
      { privateResources: {
        documents: [
          { document_type: 'invoice', reference: 'INV-1', download_url: '/invoice' },
          { document_type: 'refund_receipt', reference: 'REF-1', amount_kmf: 1000, download_url: '/refund' },
          { document_type: 'wallet_receipt', reference: 'WLT-1', download_url: '/wallet' },
          { document_type: 'invoice', reference: 'INV-PENDING', download_url: null },
        ],
        wallet: { balance_kmf: 700 },
      } },
    );
    expect(container.textContent).toContain('Facture');
    expect(container.textContent).toContain('Remboursement partiel');
    expect(container.textContent).toContain('Mon crédit');
    expect(container.textContent).not.toContain('WLT-1');
    expect(container.textContent).not.toContain('INV-PENDING');
    expect(container.querySelectorAll('.k-order-document-download')).toHaveLength(2);
  });

  it('liste la preuve de retrait téléchargeable (#3900 R3)', () => {
    const container = document.createElement('div');
    renderOrderDetail(
      { reference: 'K9ZZZZ', total_amount: 5000, status: 'collected' },
      container,
      { privateResources: { documents: [
        { document_type: 'pickup_proof', reference: 'PRV-1', download_url: '/api/auth/me/documents/p1/download' },
      ] } },
    );
    expect(container.textContent).toContain('Preuve de retrait');
    expect(container.querySelectorAll('.k-order-document-download')).toHaveLength(1);
  });

  it('télécharge un PDF disponible avec la session authentifiée', async () => {
    const container = document.createElement('div');
    apiDownload.mockRejectedValueOnce(new Error('stop after request'));
    renderOrderDetail(
      { reference: 'K9ZZZZ', total_amount: 5000 },
      container,
      { privateResources: { documents: [{ document_type: 'invoice', download_url: '/api/auth/me/documents/doc-1/download' }] } },
    );
    container.querySelector('.k-order-document-download').click();
    await flush();
    expect(apiDownload).toHaveBeenCalledWith('/api/auth/me/documents/doc-1/download', { timeoutMs: 20000 });
  });

  it('propose la révélation une seule fois depuis le détail privé, jamais depuis une recherche publique', async () => {
    apiGet.mockReset();
    const container = document.createElement('div');
    const order = { id: 'o-g6', reference: 'K6G6', status: 'available' };
    renderOrderDetail(order, container);
    expect(container.querySelector('.k-order-pickup-code-reveal')).toBeNull();
    renderOrderDetail(order, container, { privateResources: { documents: [], wallet: null } });
    const reveal = container.querySelector('.k-order-pickup-code-reveal');
    expect(reveal).not.toBeNull();
    expect(apiGet).not.toHaveBeenCalled(); // pas de GET consommant au rendu
    apiGet.mockResolvedValueOnce({ code: '12345678' });
    reveal.click();
    await flush();
    expect(apiGet).toHaveBeenCalledWith('/api/pickup/reveal-once/o-g6');
    expect(container.querySelector('.k-pickup-code-output').textContent).toContain('12345678');
    expect(reveal.hidden).toBe(true);
  });

  it('gère le code expiré (410) sans rotation automatique', async () => {
    apiGet.mockReset();
    apiPost.mockReset();
    const container = document.createElement('div');
    renderOrderDetail(
      { id: 'o-410', reference: 'K410', status: 'available' },
      container, { privateResources: { documents: [], wallet: null } },
    );
    apiGet.mockRejectedValueOnce(Object.assign(new Error('Gone'), { status: 410 }));
    const reveal = container.querySelector('.k-order-pickup-code-reveal');
    reveal.click();
    await flush();
    expect(container.textContent).toContain('a déjà été révélé');
    expect(reveal.hidden).toBe(true);
    expect(apiPost).not.toHaveBeenCalled();
  });

  it('la rotation reste un geste distinct avec confirmation explicite', async () => {
    apiGet.mockReset();
    apiPost.mockReset();
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
    try {
      const container = document.createElement('div');
      renderOrderDetail(
        { id: 'o-rotate', reference: 'KROT', status: 'available' },
        container, { privateResources: { documents: [], wallet: null } },
      );
      apiPost.mockResolvedValueOnce({ code: '87654321' });
      container.querySelector('.k-order-pickup-code-generate:not(.k-order-pickup-code-reveal)').click();
      await flush();
      expect(confirm).toHaveBeenCalled();
      expect(apiPost).toHaveBeenCalledWith('/api/pickup/customer-regenerate/o-rotate', {});
      expect(apiGet).not.toHaveBeenCalled();
      expect(container.querySelector('.k-pickup-code-output').textContent).toContain('87654321');
    } finally {
      confirm.mockRestore();
    }
  });

});

describe('renderMyOrdersList', () => {
  function makeOrders() {
    return [
      {
        reference: 'K1AAAA',
        status: 'pending',
        total_kmf: 1500,
        created_at: '2026-07-06T00:00:00Z',
        product_name: 'Riz 25kg',
        items_count: 1,
      },
      {
        reference: 'K2BBBB',
        status: 'shipped',
        total_kmf: 3000,
        created_at: '2026-07-01T00:00:00Z',
        product_name: 'Huile',
        product_image_url: 'https://img/x.jpg',
        items_count: 3,
      },
    ];
  }

  it('rend une carte par commande avec le résumé attendu', () => {
    const el = document.createElement('div');
    renderMyOrdersList(el, makeOrders());
    const cards = el.querySelectorAll('.k-myorder-card');
    expect(cards.length).toBe(2);
    expect(cards[1].textContent).toContain('Huile + 2 autres');
  });

  it('affiche le nombre de commandes trouvées dans l\'en-tête', () => {
    const el = document.createElement('div');
    renderMyOrdersList(el, makeOrders());
    expect(el.textContent).toContain('2 commandes trouvées');
  });

  it('marque uniquement la commande disponible comme action requise', () => {
    const el = document.createElement('div');
    const orders = makeOrders();
    orders[1].status = 'available';
    renderMyOrdersList(el, orders);
    expect(el.querySelector('[data-ref="K1AAAA"]').dataset.actionRequired).toBe('false');
    expect(el.querySelector('[data-ref="K2BBBB"]').dataset.actionRequired).toBe('true');
  });

  it('clic sur une carte charge le détail via apiGet et l\'affiche', async () => {
    const el = document.createElement('div');
    renderMyOrdersList(el, makeOrders());
    apiGet.mockResolvedValue({ order: { reference: 'K1AAAA', status: 'pending', total_amount: 1500 } });

    el.querySelector('[data-ref="K1AAAA"]').click();
    await flush();

    expect(apiGet).toHaveBeenCalledWith('/api/orders/K1AAAA', { cache: 'no-store' });
    expect(apiGet).toHaveBeenCalledWith('/api/auth/me/documents?order_reference=K1AAAA');
    expect(apiGet).toHaveBeenCalledWith('/api/wallet');
    expect(el.querySelector('.k-order-ref')).not.toBeNull();
  });

  it('affiche un toast d\'erreur si le chargement du détail échoue', async () => {
    const el = document.createElement('div');
    renderMyOrdersList(el, makeOrders());
    apiGet.mockRejectedValue(new Error('network'));

    const card = el.querySelector('[data-ref="K1AAAA"]');
    card.click();
    await flush();

    expect(showToast).toHaveBeenCalledWith('Impossible de charger cette commande.', 'error');
    expect(card.classList.contains('k-myorder-loading')).toBe(false);
  });

  it('le bouton "chercher une autre commande" bascule vers le mode recherche', () => {
    const el = document.createElement('div');
    renderMyOrdersList(el, makeOrders());
    el.querySelector('#k-myorders-search-other').click();
    expect(el.querySelector('#k-track-quick')).not.toBeNull();
  });
});

describe('renderTrackView', () => {
  it('crée #k-track-view ancré après #k-fav-view', async () => {
    document.body.innerHTML = '<div id="k-fav-view"></div>';
    apiGet.mockResolvedValue({ orders: [] });
    renderTrackView();
    const el = document.getElementById('k-track-view');
    expect(el).not.toBeNull();
    expect(document.getElementById('k-fav-view').nextElementSibling).toBe(el);
    await flush();
  });

  it('un visiteur anonyme voit directement la recherche publique sans appel privé ni OTP', async () => {
    document.body.innerHTML = '<div id="k-catalog-section"></div>';
    restoreIdentity.mockResolvedValue(null);

    renderTrackView();
    await flush();

    expect(document.getElementById('k-track-quick')).not.toBeNull();
    expect(apiGet).not.toHaveBeenCalledWith('/api/orders?limit=20');
    expect(apiPost).not.toHaveBeenCalledWith('/api/auth/otp/request', expect.anything());
  });

  it('affiche un état vide honnête si le compte identifié n’a aucune commande', async () => {
    document.body.innerHTML = '<div id="k-catalog-section"></div>';
    apiGet.mockResolvedValue({ orders: [] });

    renderTrackView();
    await flush();

    expect(document.body.textContent).toContain("Vous n'avez encore aucune commande");
    expect(document.getElementById('k-track-empty-search-btn')).not.toBeNull();
    expect(document.getElementById('k-track-quick')).toBeNull();

    document.getElementById('k-track-empty-search-btn').click();
    expect(document.getElementById('k-track-quick')).not.toBeNull();
  });

  it('affiche la liste des commandes si des commandes existent', async () => {
    document.body.innerHTML = '<div id="k-catalog-section"></div>';
    apiGet.mockResolvedValue({
      orders: [{ reference: 'K1AAAA', status: 'pending', total_kmf: 1000, created_at: '2026-07-01T00:00:00Z' }],
    });
    renderTrackView();
    await flush();
    expect(document.querySelector('.k-myorder-card')).not.toBeNull();
  });

  it('gère une réponse API qui est directement un tableau (pas {orders: [...]})', async () => {
    document.body.innerHTML = '<div id="k-catalog-section"></div>';
    apiGet.mockResolvedValue([{ reference: 'K3CCCC', status: 'pending', total_kmf: 1000, created_at: '2026-07-01T00:00:00Z' }]);
    renderTrackView();
    await flush();
    expect(document.querySelector('.k-myorder-card')).not.toBeNull();
  });

  // FIX 2026-07-10 : une panne technique n'est PLUS déguisée en mode recherche —
  // elle affiche un état erreur + Réessayer (avec fallback recherche proposé).
  // Une session restaurée qui reçoit 401/403 a désormais son propre état honnête.
  it('panne technique de l\'appel API → état erreur + Réessayer (fallback recherche proposé)', async () => {
    document.body.innerHTML = '<div id="k-catalog-section"></div>';
    apiGet.mockRejectedValue(new Error('down'));
    renderTrackView();
    await flush();
    expect(document.getElementById('k-track-retry-btn')).not.toBeNull();
    expect(document.getElementById('k-track-search-fallback-btn')).not.toBeNull();
  });

  it.each([401, 403])('%i après restauration d’identité → Session expirée, sans OTP automatique', async (status) => {
    document.body.innerHTML = '<div id="k-catalog-section"></div>';
    apiGet.mockRejectedValue(Object.assign(new Error('HTTP ' + status), { status }));

    renderTrackView();
    await flush();

    expect(document.body.textContent).toContain('Session expirée');
    expect(document.getElementById('k-track-reauth-btn')).not.toBeNull();
    expect(document.getElementById('k-track-reauth-btn').classList.contains('k-track-retry-btn')).toBe(true);
    expect(document.getElementById('k-track-session-search-btn').classList.contains('k-track-btn--ghost')).toBe(true);
    expect(apiPost).not.toHaveBeenCalledWith('/api/auth/otp/request', expect.anything());

    document.getElementById('k-track-reauth-btn').click();
    expect(document.getElementById('k-track-otp').classList.contains('u-hidden')).toBe(false);
    expect(document.getElementById('k-track-quick').classList.contains('u-hidden')).toBe(true);
    expect(apiPost).not.toHaveBeenCalledWith('/api/auth/otp/request', expect.anything());
  });
});

describe('renderTrackViewSearchMode', () => {
  function mountSearchMode() {
    const el = document.createElement('div');
    document.body.appendChild(el);
    renderTrackViewSearchMode(el);
    return el;
  }

  it('projette une introduction et le formulaire dans deux panneaux dédiés', () => {
    const el = mountSearchMode();
    expect(el.querySelector('.k-track-dashboard--search > .k-secondary-page-head')).not.toBeNull();
    expect(el.querySelector('.k-track-dashboard--search > .k-secondary-page-panel')).not.toBeNull();
    expect(el.querySelector('.k-secondary-page-panel #k-track-quick')).not.toBeNull();
  });

  it('recherche rapide par référence : succès -> affiche le détail', async () => {
    const el = mountSearchMode();
    apiGet.mockResolvedValue({ order: { reference: 'K3XR7FZ', status: 'pending', total_amount: 500 } });

    el.querySelector('#k-track-digits').value = '3XR7FZ';
    el.querySelector('#k-track-quick-btn').click();
    await flush();

    expect(apiGet).toHaveBeenCalledWith('/api/orders/K3XR7FZ');
    expect(el.querySelector('#k-otp-step3').classList.contains('u-hidden')).toBe(false);
  });

  it('recherche rapide : référence incomplète -> toast erreur, pas d\'appel API', async () => {
    const el = mountSearchMode();
    el.querySelector('#k-track-digits').value = 'X';
    el.querySelector('#k-track-quick-btn').click();
    await flush();
    expect(showToast).toHaveBeenCalledWith('Recopiez la référence entière, par exemple CM-CM01-C7RQ900.', 'error');
    expect(apiGet).not.toHaveBeenCalled();
  });

  it('recherche rapide : référence introuvable -> toast erreur et réactive le bouton', async () => {
    const el = mountSearchMode();
    apiGet.mockRejectedValue(new Error('not found'));
    el.querySelector('#k-track-digits').value = '3XR7FZ';
    const btn = el.querySelector('#k-track-quick-btn');
    btn.click();
    await flush();
    expect(showToast).toHaveBeenCalledWith('Commande introuvable. Vérifiez la référence, par exemple CM-CM01-C7RQ900.', 'error');
    expect(btn.disabled).toBe(false);
  });

  it('une vraie référence de commande est acceptée, avec ou sans tirets, et la touche Entrée lance la recherche', async () => {
    const el = mountSearchMode();
    apiGet.mockResolvedValue({ order: { reference: 'CM-CM01-C7RQ900', status: 'pending' } });
    const input = el.querySelector('#k-track-digits');
    input.value = 'cm cm01 c7rq900';
    input.dispatchEvent(new Event('input'));
    expect(input.value).toBe('CMCM01C7RQ900');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await flush();
    expect(apiGet).toHaveBeenCalledWith('/api/orders/CM-CM01-C7RQ900');
  });

  it('bascule vers le mode OTP historique puis retour au mode rapide', () => {
    const el = mountSearchMode();
    el.querySelector('#k-track-history-toggle').click();
    expect(el.querySelector('#k-track-otp').classList.contains('u-hidden')).toBe(false);
    expect(el.querySelector('#k-track-quick').classList.contains('u-hidden')).toBe(true);

    el.querySelector('#k-track-back-quick').click();
    expect(el.querySelector('#k-track-quick').classList.contains('u-hidden')).toBe(false);
  });

  describe('flux OTP historique', () => {
    function fillValidPhone(el) {
      // L'identité et l'historique partagent le défaut Comores (+269).
      const country = el.querySelector('#k-otp-country');
      const input = el.querySelector('#k-otp-phone');
      country.value = '+269';
      input.value = '3211234';
    }

    it("demande de code : numéro invalide -> toast, pas d'appel réseau", async () => {
      const el = mountSearchMode();
      el.querySelector('#k-track-history-toggle').click();
      el.querySelector('#k-otp-phone').value = '';
      el.querySelector('#k-otp-request-btn').click();
      await flush();
      expect(showToast).toHaveBeenCalledWith('Entrez un numéro valide pour ce pays.', 'error');
      expect(apiPost).not.toHaveBeenCalled();
    });

    it('demande de code : succès -> passe au step2 (saisie code)', async () => {
      const el = mountSearchMode();
      el.querySelector('#k-track-history-toggle').click();
      fillValidPhone(el);
      apiPost.mockResolvedValue({ success: true });

      el.querySelector('#k-otp-request-btn').click();
      await flush();

      expect(apiPost).toHaveBeenCalledWith('/api/auth/otp/request', { phone: '+2693211234' });
      expect(el.querySelector('#k-otp-step2').classList.contains('u-hidden')).toBe(false);
    });

    it('demande de code : échec réseau -> toast erreur, réactive le bouton', async () => {
      const el = mountSearchMode();
      el.querySelector('#k-track-history-toggle').click();
      fillValidPhone(el);
      apiPost.mockRejectedValue(new Error('Envoi impossible'));

      const btn = el.querySelector('#k-otp-request-btn');
      btn.click();
      await flush();

      expect(showToast).toHaveBeenCalledWith('Envoi impossible', 'error');
      expect(btn.disabled).toBe(false);
    });

    async function reachStep2(el) {
      el.querySelector('#k-track-history-toggle').click();
      fillValidPhone(el);
      apiPost.mockResolvedValue({ success: true });
      el.querySelector('#k-otp-request-btn').click();
      await flush();
    }

    it('vérification code : code trop court -> toast erreur', async () => {
      const el = mountSearchMode();
      await reachStep2(el);
      el.querySelector('#k-otp-code').value = '12';
      el.querySelector('#k-otp-verify-btn').click();
      await flush();
      expect(showToast).toHaveBeenCalledWith('Entrez le code complet.', 'error');
    });

    it('vérification code : succès avec commandes -> affiche l\'historique', async () => {
      const el = mountSearchMode();
      await reachStep2(el);
      apiPost.mockResolvedValue({ success: true, user: { name: 'Fatima' } });
      apiGet.mockResolvedValue({
        orders: [{ reference: 'K1AAAA', status: 'pending', totalKmf: 1000, createdAt: '2026-07-01T00:00:00Z' }],
      });

      el.querySelector('#k-otp-code').value = '123456';
      el.querySelector('#k-otp-verify-btn').click();
      await flush();

      expect(apiGet).toHaveBeenCalledWith('/api/client/tracking');
      expect(el.querySelector('#k-otp-step3').classList.contains('u-hidden')).toBe(false);
      expect(el.querySelector('#k-orders-list').textContent).toContain('K1AAAA');
    });

    it('vérification code : succès mais aucune commande -> message de bienvenue sans commande', async () => {
      const el = mountSearchMode();
      await reachStep2(el);
      apiPost.mockResolvedValue({ success: true, user: { name: 'Fatima' } });
      apiGet.mockRejectedValue(new Error('tracking down'));

      el.querySelector('#k-otp-code').value = '123456';
      el.querySelector('#k-otp-verify-btn').click();
      await flush();

      expect(el.querySelector('#k-orders-list').textContent).toContain('Fatima');
      expect(el.querySelector('#k-orders-list').textContent).toContain('Aucune commande trouvée');
    });

    it('vérification code : code incorrect -> toast erreur, réactive le bouton', async () => {
      const el = mountSearchMode();
      await reachStep2(el);
      apiPost.mockRejectedValue(new Error('Code incorrect ou expiré.'));

      const verifyBtn = el.querySelector('#k-otp-verify-btn');
      el.querySelector('#k-otp-code').value = '000000';
      verifyBtn.click();
      await flush();

      expect(showToast).toHaveBeenCalledWith('Code incorrect ou expiré.', 'error');
      expect(verifyBtn.disabled).toBe(false);
    });

    it('renvoi de code : succès -> nouveau toast et compte à rebours', async () => {
      jest.useFakeTimers();
      const el = mountSearchMode();
      await reachStep2(el);
      apiPost.mockResolvedValue({ success: true });

      const resendBtn = el.querySelector('#k-otp-resend-btn');
      resendBtn.click();
      await flush();

      expect(showToast).toHaveBeenCalledWith('📲 Nouveau code envoyé !', 'success');
      expect(resendBtn.disabled).toBe(true);
      jest.useRealTimers();
    });

    it('renvoi de code : échec réseau -> toast d\'erreur et bouton réactivé', async () => {
      const el = mountSearchMode();
      await reachStep2(el);
      apiPost.mockRejectedValue(new Error('network down'));

      const resendBtn = el.querySelector('#k-otp-resend-btn');
      resendBtn.click();
      await flush();

      expect(showToast).toHaveBeenCalledWith('Erreur lors du renvoi.', 'error');
      expect(resendBtn.disabled).toBe(false);
      expect(resendBtn.textContent).toBe('Renvoyer le code');
    });

    it('renvoi de code : le compte à rebours de 30s décrémente puis réactive le bouton à 0', async () => {
      jest.useFakeTimers();
      const el = mountSearchMode();
      await reachStep2(el);
      apiPost.mockResolvedValue({ success: true });

      const resendBtn = el.querySelector('#k-otp-resend-btn');
      resendBtn.click();
      await flush();

      jest.advanceTimersByTime(1000);
      expect(resendBtn.textContent).toBe('Renvoyer (29s)');

      // Fait s'écouler le reste du compte à rebours jusqu'à 0.
      jest.advanceTimersByTime(29000);
      expect(resendBtn.disabled).toBe(false);
      expect(resendBtn.textContent).toBe('Renvoyer le code');

      // Un second clic doit redevenir possible (resendTimer a bien été remis à null).
      apiPost.mockClear();
      apiPost.mockResolvedValue({ success: true });
      resendBtn.click();
      await flush();
      expect(apiPost).toHaveBeenCalledWith('/api/auth/otp/request', { phone: '+2693211234' });
      jest.useRealTimers();
    });

    it('bouton retour du step3 relance renderTrackView (rebascule vers l\'historique)', async () => {
      // renderTrackView() (appelée par #k-otp-back-btn) a besoin d'un point
      // d'ancrage réel dans le document pour se monter.
      document.body.innerHTML = '<div id="k-catalog-section"></div>';
      const el = mountSearchMode();
      await reachStep2(el);
      apiPost.mockResolvedValue({ success: true, user: { name: 'Fatima' } });
      apiGet.mockResolvedValue({ orders: [] });
      el.querySelector('#k-otp-code').value = '123456';
      el.querySelector('#k-otp-verify-btn').click();
      await flush();

      apiGet.mockResolvedValue({ orders: [] });
      expect(() => el.querySelector('#k-otp-back-btn').click()).not.toThrow();
    });
  });
});

describe('renderListsTab — bibliothèque de listes (GAP-01/02)', () => {
  function mountListsPanel() {
    const el = document.createElement('div');
    document.body.appendChild(el);
    return el;
  }

  it('un visiteur anonyme voit un message honnête (pas de liste sans identité), pas une fausse erreur réseau', async () => {
    restoreIdentity.mockResolvedValue(null);
    const el = mountListsPanel();

    await renderListsTab(el);

    expect(el.textContent).toContain('Pas encore de liste');
    expect(el.textContent).not.toContain('Vérifiez votre connexion');
    expect(el.querySelector('#k-track-lists-auth-btn')).not.toBeNull();
    expect(getSharedCartLibrary).not.toHaveBeenCalled();
  });

  it('recharge les listes après une identification réussie', async () => {
    restoreIdentity
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ phone: '+2691234567' });
    getSharedCartLibrary.mockResolvedValue({ created: [], saved: [] });
    requireIdentity.mockResolvedValue({ phone: '+2691234567' });
    const el = mountListsPanel();

    await renderListsTab(el);
    el.querySelector('#k-track-lists-auth-btn').click();
    await flush();

    expect(requireIdentity).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Accéder à Mes Partages',
    }));
    expect(getSharedCartLibrary).toHaveBeenCalledTimes(1);
    expect(el.textContent).toContain('Créées par moi');
  });

  it('rend les cartes de listes fermées avec l\'attribut disabled', async () => {
    getSharedCartLibrary.mockResolvedValue({
      created: [{ id: 1, token: 'tok-closed', status: 'closed', title: 'Liste fermée', total_kmf: 1000, items_count: 2, claimed_count: 1 }],
      saved: [],
    });
    const el = mountListsPanel();
    await renderListsTab(el);
    await flush();

    const btn = el.querySelector('.k-library-item[data-token="tok-closed"]');
    expect(btn).not.toBeNull();
    expect(btn.disabled).toBe(true);
    expect(btn.dataset.status).toBe('closed');
  });

  it('clic sur une liste fermée ne bascule pas la vue et n\'active pas le contexte de liste', async () => {
    getSharedCartLibrary.mockResolvedValue({
      created: [{ id: 1, token: 'tok-closed', status: 'closed', title: 'Liste fermée', total_kmf: 1000, items_count: 2, claimed_count: 1 }],
      saved: [],
    });
    const el = mountListsPanel();
    await renderListsTab(el);
    await flush();

    switchView.mockClear();
    activateFromParticipantUrl.mockClear();

    const btn = el.querySelector('.k-library-item[data-token="tok-closed"]');
    // Le guard dataset.status doit tenir même si `disabled` était retiré après coup.
    btn.disabled = false;
    btn.click();
    await flush();

    expect(switchView).not.toHaveBeenCalled();
    expect(activateFromParticipantUrl).not.toHaveBeenCalled();
  });

  it('clic sur une liste ouverte bascule vers la Boutique puis active le contexte de liste', async () => {
    getSharedCartLibrary.mockResolvedValue({
      created: [{ id: 2, token: 'tok-open', status: 'open', title: 'Liste ouverte', total_kmf: 5000, items_count: 3, claimed_count: 1 }],
      saved: [],
    });
    const el = mountListsPanel();
    await renderListsTab(el);
    await flush();

    switchView.mockClear();
    activateFromParticipantUrl.mockClear();

    const btn = el.querySelector('.k-library-item[data-token="tok-open"]');
    expect(btn.disabled).toBe(false);
    btn.click();
    await flush();

    expect(activateNavTab).toHaveBeenCalledWith('shop');
    expect(switchView).toHaveBeenCalledWith('shop');
    expect(activateFromParticipantUrl).toHaveBeenCalledWith('tok-open');
    // GAP-01 : la Boutique doit être activée avant le contexte de liste.
    const switchOrder = switchView.mock.invocationCallOrder[0];
    const activateOrder = activateFromParticipantUrl.mock.invocationCallOrder[0];
    expect(switchOrder).toBeLessThan(activateOrder);
  });
});

// Les actions sur secret ne sont proposées que dans Mes commandes authentifiées,
// jamais dans une recherche publique par référence de suivi.
describe('renderOrderDetail — code de retrait (#3900 R1)', () => {
  afterEach(() => jest.restoreAllMocks());

  it('ne régénère aucun code lorsque le client annule la confirmation', async () => {
    jest.spyOn(window, 'confirm').mockReturnValue(false);
    const container = document.createElement('div');
    renderOrderDetail({ id: 'o-1', reference: 'K9ZZZZ', total_amount: 5000, status: 'available' }, container, { privateResources: { documents: [], wallet: null } });
    container.querySelector('.k-order-pickup-code-generate:not(.k-order-pickup-code-reveal)').click();
    await Promise.resolve();
    expect(apiPost).not.toHaveBeenCalledWith('/api/pickup/customer-regenerate/o-1', {});
  });

  it('propose de générer un nouveau code sur une commande disponible et l\'affiche', async () => {
    const confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(true);
    apiPost.mockResolvedValueOnce({ code: 'ABC23DEF' });
    const container = document.createElement('div');
    renderOrderDetail({ id: 'o-1', reference: 'K9ZZZZ', total_amount: 5000, status: 'available' }, container, { privateResources: { documents: [], wallet: null } });
    const btn = container.querySelector('.k-order-pickup-code-generate:not(.k-order-pickup-code-reveal)');
    expect(btn).not.toBeNull();
    btn.click();
    await Promise.resolve(); await Promise.resolve();
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(apiPost).toHaveBeenCalledWith('/api/pickup/customer-regenerate/o-1', {});
    expect(container.querySelector('.k-pickup-code-output').textContent).toContain('ABC23DEF');
  });

  it('ne propose rien si la commande n\'est pas prête au retrait', () => {
    const container = document.createElement('div');
    renderOrderDetail({ id: 'o-1', reference: 'K9ZZZZ', total_amount: 5000, status: 'collected' }, container);
    expect(container.querySelector('.k-order-pickup-code-generate')).toBeNull();
  });
});


describe('suivi des commandes annulées et remboursées', () => {
  test.each([['cancelled','Commande annulée'],['refunded','Commande remboursée']])('%s ne projette aucune étape logistique', (status,label) => {
    const html = buildTimeline(status);
    expect(html).toContain(label);
    expect(html).not.toContain('Expédiée');
    expect(html).not.toContain('Retiré');
    expect(html).not.toContain('Disponible au relais');
  });
  test('annulation confirmée remplace immédiatement la timeline', async () => {
    const confirmation = jest.spyOn(window, 'confirm').mockReturnValue(true);
    try {
      const container = document.createElement('div');
      renderOrderDetail({ id: 'o-cancel', reference:'KM-IT01-A2B01', status:'pending', total_kmf:16970 }, container, { privateResources: { documents: [], wallet: null } });
      apiPost.mockResolvedValueOnce({ success:true, status:'cancelled', message:'Commande annulée — aucun prélèvement effectué' });
      const btn = container.querySelector('.k-order-cancel-btn');
      btn.click();
      await Promise.resolve();
      await Promise.resolve();
      expect(container.querySelector('.k-track-steps').textContent).toContain('Commande annulée');
      expect(container.querySelector('.k-track-steps').textContent).not.toContain('Expédiée');
      expect(btn.hidden).toBe(true);
    } finally { confirmation.mockRestore(); }
  });

  test('N39 : commande ferme, le client est renvoyé au service client et peut réessayer', async () => {
    const confirmation = jest.spyOn(window, 'confirm').mockReturnValue(true);
    try {
      const container = document.createElement('div');
      renderOrderDetail({ id: 'o-firm', reference: 'KM-IT01-A2B01', status: 'ordered', total_kmf: 16970 }, container, { privateResources: { documents: [], wallet: null } });
      apiPost.mockRejectedValueOnce(Object.assign(new Error('Commande ferme — contactez le service client pour demander une annulation.'), { status: 409 }));
      const btn = container.querySelector('.k-order-cancel-btn');
      btn.click(); for (let i = 0; i < 6; i++) await Promise.resolve();
      expect(container.querySelector('.k-order-cancel-output').textContent).toContain('contactez le service client');
      expect(btn.disabled).toBe(false);
    } finally { confirmation.mockRestore(); }
  });
});
