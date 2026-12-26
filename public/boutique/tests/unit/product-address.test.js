/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @jest-environment jsdom
 */
'use strict';
import { productAddress, productShareUrl, requestedProductRef, shopAddress, shareProduct } from '../../js/product-address.js';

const product = { id: 'u1', name: 'Gourde', product_ref: 'KPR-1' };

describe('adresse d’un produit', () => {
  beforeEach(() => { window.KomerceMarket = { get: () => ({ code: 'CM' }) }; window.open = jest.fn(); });
  afterEach(() => { delete window.KomerceMarket; delete navigator.share; });

  test('une adresse par produit et par pays, rien d’inventé sans référence ou sans pays', () => {
    expect(productAddress(product)).toBe('/CM/produit/KPR-1');
    expect(productAddress({ reference: 'R/2' })).toBe('/CM/produit/R%2F2');
    expect(productAddress({ id: 'u1' })).toBeNull();
    expect(productAddress(null)).toBeNull();
    window.KomerceMarket.get = () => { throw new Error('STORE_MARKET_UNAVAILABLE'); };
    expect(productAddress(product)).toBeNull();
    window.KomerceMarket.get = () => null;
    expect(productAddress(product)).toBeNull();
    expect(productShareUrl(product)).toBe(window.location.origin + '/?p=u1');
  });

  test('lit la référence demandée et la boutique du pays', () => {
    expect(requestedProductRef('/cm/produit/KPR-1/')).toBe('KPR-1');
    expect(shopAddress('/cm/produit/KPR-1')).toBe('/CM');
    expect(requestedProductRef()).toBeNull();
    expect(shopAddress()).toBeNull();
    expect(requestedProductRef('')).toBeNull();
    expect(shopAddress('')).toBeNull();
  });

  test('partage du téléphone, WhatsApp sinon ou en échec, rien si le client renonce', async () => {
    expect(await shareProduct(product)).toBe('whatsapp');
    expect(decodeURIComponent(window.open.mock.calls[0][0])).toContain('/CM/produit/KPR-1');
    navigator.share = jest.fn().mockResolvedValue();
    expect(await shareProduct({ product_ref: 'KPR-1' })).toBe('native');
    navigator.share.mockRejectedValueOnce(Object.assign(new Error(), { name: 'AbortError' }));
    expect(await shareProduct(product)).toBe('cancelled');
    navigator.share.mockRejectedValueOnce(new Error('refus'));
    expect(await shareProduct(product)).toBe('whatsapp');
  });
});
