/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';

const mockApiGet = jest.fn();
const mockApiPost = jest.fn();
const mockBus = { emit: jest.fn() };

jest.mock('../../js/b-utils.js', () => ({
  apiGet: (...args) => mockApiGet(...args),
  apiPost: (...args) => mockApiPost(...args),
}));
jest.mock('../../js/b-bus.js', () => ({ bus: mockBus }));

const { setupClientNotifications } = require('../../js/b-notifications.js');

describe('client notifications identity gate', () => {
  beforeAll(() => {
    jest.useFakeTimers();
    mockApiGet.mockResolvedValue({ notifications: [] });
  });

  afterAll(() => {
    jest.useRealTimers();
  });

  test('anonymous boot/focus stay silent; authenticated signal starts the feed and identity clear stops it again', async () => {
    setupClientNotifications();
    expect(mockApiGet).not.toHaveBeenCalled();

    // Les événements de cycle de vie ne doivent jamais transformer un visiteur
    // anonyme en rafale de 401 sur le feed authentifié.
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
    expect(mockApiGet).not.toHaveBeenCalled();

    window.dispatchEvent(new CustomEvent('komerce:identity-authenticated', {
      detail: { user: { id: 'u-1' } },
    }));

    expect(mockApiGet).toHaveBeenCalledTimes(1);
    expect(mockApiGet).toHaveBeenCalledWith('/api/auth/me/notifications', { retries: 0 });
    await Promise.resolve();

    window.dispatchEvent(new Event('komerce:identity-cleared'));
    window.dispatchEvent(new Event('focus'));
    expect(mockApiGet).toHaveBeenCalledTimes(1);
  });
});

test('une réponse On Demand ouvre le dossier et non le suivi de commande', async () => {
  mockApiGet.mockResolvedValue({ notifications: [{ id: 'n1', title: 'Réponse', message: 'Conseiller', action_target: 'client_requests', order_reference: 'REQ-1' }] });
  setupClientNotifications();
  window.dispatchEvent(new CustomEvent('komerce:identity-authenticated'));
  await Promise.resolve(); await Promise.resolve();
  const view = document.querySelector('.k-client-notification__view');
  expect(view.textContent).toBe('Voir');
  expect(view.getAttribute('aria-label')).toBe('Voir ma demande');
  view.click();
  expect(mockBus.emit).toHaveBeenCalledWith('on-demand:open', { reference: 'REQ-1' });
  expect(mockBus.emit).not.toHaveBeenCalledWith('nav:goto-track', expect.anything());
  window.dispatchEvent(new Event('komerce:identity-cleared'));
});

 test('✕ acquitte une seule fois et le même id ne réapparaît pas lors du rafraîchissement',async()=>{
 mockApiGet.mockResolvedValue({notifications:[{id:'ack-1',event_key:'order.cash_pending',severity:'urgent',title:'Paiement au relais',message:'Payer',action_target:'orders',order_reference:'KM-IT01-AB12300'}]});
 mockApiPost.mockResolvedValue({notification:{id:'ack-1',status:'acknowledged'}});
 window.dispatchEvent(new CustomEvent('komerce:identity-authenticated'));
 await Promise.resolve(); await Promise.resolve();
 expect(document.querySelector('.k-client-notification__copy strong').textContent).toBe('Paiement au relais en attente');
 expect(document.querySelector('.k-client-notification__copy span').textContent).toBe('Réglez votre commande au relais.');
 const ack=document.querySelector('.k-client-notification__ack');
 expect(ack.textContent).toBe('✕'); ack.click();
 await Promise.resolve(); await Promise.resolve();
 expect(document.querySelector('.k-client-notification')).toBeNull();
 window.dispatchEvent(new CustomEvent('komerce:identity-authenticated'));
 await Promise.resolve(); await Promise.resolve();
 expect(document.querySelector('.k-client-notification')).toBeNull();
 window.dispatchEvent(new Event('komerce:identity-cleared'));
});

test('une simple nouvelle devient une pastille sur « Commandes », acquittée à son ouverture ; aucun bandeau',async()=>{
 document.body.innerHTML='<section id="k-hero"></section><nav id="after"></nav><button class="k-bnav-item" data-tab="track"><span>Commandes</span></button>';
 const tab=document.querySelector('[data-tab="track"]'),flush=async()=>{await Promise.resolve();await Promise.resolve();};
 mockApiPost.mockClear();mockApiPost.mockResolvedValue({});
 mockApiGet.mockResolvedValue({notifications:[{id:'news-1',event_key:'order.in_transit',severity:'important',title:'Transit',message:'',action_target:'orders'},{id:'due-1',event_key:'order.pickup_ready',severity:'urgent',title:'Colis',message:'',action_target:'orders'}]});
 window.dispatchEvent(new CustomEvent('komerce:identity-authenticated'));await flush();
 expect(tab.classList.contains('has-news')).toBe(true);
 // Le message qui attend un geste est dans la page, juste sous le hero.
 const line=document.getElementById('k-hero').nextElementSibling;
 expect(line.id).toBe('k-client-notification');expect(line.textContent).toContain('Colis disponible');
 tab.querySelector('span').click();
 expect(mockApiPost.mock.calls.map(c=>c[0])).toEqual(['/api/auth/me/notifications/news-1/ack']);
 expect(tab.classList.contains('has-news')).toBe(false);expect(document.getElementById('k-client-notification')).not.toBeNull();
 window.dispatchEvent(new Event('komerce:identity-cleared'));
 expect(document.getElementById('k-client-notification')).toBeNull();
});
