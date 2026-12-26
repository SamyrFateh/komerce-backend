'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */

const { validateNormalizedProduct } = require('../../services/suppliers/normalized-product');
const scanner = require('../../services/supplier-catalog-scanner');
const {
  BASE_URL,
  isConfigured,
  inactiveReason,
  formatTopTimestamp,
  buildTopRequest,
  invokeTop,
  invokeTopWithThrottleRetry,
  requestTimeoutMs,
  detailIntervalMs,
  throttleRetryAttempts,
  rateLimitWaitSeconds,
  DEFAULT_DETAIL_INTERVAL_MS,
  DEFAULT_THROTTLE_RETRY_ATTEMPTS,
  extractProductId,
  normalizeDsProduct,
  unwrapDsResult,
  flattenFeedProducts,
  fetchProducts,
} = require('../../services/suppliers/connectors/aliexpress-connector');

function response(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

const feedProduct = {
  product_id: '4000102715995',
  product_title: 'Wireless Mini Speaker',
  product_detail_url: 'https://www.aliexpress.com/item/4000102715995.html',
  product_main_image_url: 'https://ae01.alicdn.com/kf/main.jpg',
  product_small_image_urls: {
    string: [
      'https://ae01.alicdn.com/kf/side-1.jpg',
      'https://ae01.alicdn.com/kf/side-2.jpg',
    ],
  },
  target_sale_price: '9.90',
  target_sale_price_currency: 'USD',
  first_level_category_name: 'Consumer Electronics',
  second_level_category_name: 'Portable Audio',
};

const detailResult = {
  result: {
    ae_item_base_info_dto: {
      product_id: '4000102715995',
      subject: 'Wireless Mini Speaker',
      currency_code: 'USD',
      product_status_type: 'onSelling',
      category_id: 200003482,
      detail: '<p>Compact <strong>Bluetooth</strong> speaker.</p>',
    },
    ae_item_sku_info_dtos: {
      ae_item_sku_info_d_t_o: [
        {
          id: '14:193;5:100014064#Black S',
          sku_code: 'AE-SPK-BLK-S',
          sku_available_stock: 12,
          offer_sale_price: '9.90',
          sku_price: '12.00',
          currency_code: 'USD',
          ae_sku_property_dtos: {
            ae_sku_property_d_t_o: [
              {
                sku_property_id: 14,
                sku_property_name: 'Color',
                sku_property_value: 'black',
                property_value_id: 193,
                property_value_definition_name: 'Black',
                sku_image: 'https://ae01.alicdn.com/kf/black.jpg',
              },
              {
                sku_property_id: 5,
                sku_property_name: 'Size',
                sku_property_value: 'S',
                property_value_id: 100014064,
                property_value_definition_name: 'S',
              },
            ],
          },
        },
        {
          id: '14:29;5:361386#White M',
          sku_code: 'AE-SPK-WHT-M',
          sku_available_stock: 8,
          offer_sale_price: '10.50',
          sku_price: '13.00',
          currency_code: 'USD',
          ae_sku_property_dtos: {
            ae_sku_property_d_t_o: [
              {
                sku_property_id: 14,
                sku_property_name: 'Color',
                sku_property_value: 'white',
                property_value_id: 29,
                property_value_definition_name: 'White',
                sku_image: 'https://ae01.alicdn.com/kf/white.jpg',
              },
              {
                sku_property_id: 5,
                sku_property_name: 'Size',
                sku_property_value: 'M',
                property_value_id: 361386,
                property_value_definition_name: 'M',
              },
            ],
          },
        },
      ],
    },
    ae_multimedia_info_dto: {
      image_urls: 'https://ae01.alicdn.com/kf/main.jpg;https://ae01.alicdn.com/kf/detail.jpg',
    },
    package_info_dto: {
      gross_weight: '0.42',
      package_length: '12',
      package_width: '10',
      package_height: '8',
    },
    logistics_info_dto: {
      delivery_time: 7,
      ship_to_country: 'KM',
    },
    ae_item_properties: {
      ae_item_property: [
        {
          attr_name_id: 1001,
          attr_name: 'Bluetooth version',
          attr_value: '5.3',
        },
      ],
    },
  },
};

const credentials = {
  ALIEXPRESS_APP_KEY: 'app-key',
  ALIEXPRESS_APP_SECRET: 'app-secret',
  ALIEXPRESS_SESSION: 'session-token',
};

describe('aliexpress-connector', () => {
  test('reste fail-closed sans les trois credentials officiels', () => {
    expect(isConfigured({})).toBe(false);
    expect(isConfigured({ ALIEXPRESS_APP_KEY: 'key' })).toBe(false);
    expect(isConfigured(credentials)).toBe(true);
    expect(inactiveReason({})).toMatch(/ALIEXPRESS_APP_KEY/);
  });

  test('signe une requête Open Platform /sync en SHA-256 sans exposer le secret', () => {
    const now = new Date('2026-09-12T00:00:00.000Z');
    expect(BASE_URL).toBe('https://api-sg.aliexpress.com/sync');
    expect(formatTopTimestamp(now)).toBe(String(now.getTime()));

    const query = buildTopRequest('aliexpress.ds.product.get', {
      product_id: '4000102715995',
      target_currency: 'USD',
    }, { env: credentials, now });

    expect(query.get('method')).toBe('aliexpress.ds.product.get');
    expect(query.get('app_key')).toBe('app-key');
    expect(query.get('session')).toBe('session-token');
    expect(query.get('simplify')).toBe('true');
    expect(query.get('sign_method')).toBe('sha256');
    expect(query.get('sign')).toMatch(/^[A-F0-9]{64}$/);
    expect(query.toString()).not.toContain('app-secret');
  });

  test('borne la durée des appels Open Platform et remonte un timeout explicite', async () => {
    expect(requestTimeoutMs(credentials)).toBe(30000);
    expect(requestTimeoutMs({ ...credentials, ALIEXPRESS_API_TIMEOUT_MS: '5' })).toBe(100);
    expect(requestTimeoutMs({ ...credentials, ALIEXPRESS_API_TIMEOUT_MS: '999999' })).toBe(120000);

    const fetchImpl = jest.fn((_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => {
        const error = new Error('aborted');
        error.name = 'AbortError';
        reject(error);
      }, { once: true });
    }));

    await expect(invokeTop(
      'aliexpress.ds.text.search',
      { keyword: 'linen women blouse' },
      {
        fetchImpl,
        env: { ...credentials, ALIEXPRESS_API_TIMEOUT_MS: '100' },
        now: new Date('2026-09-27T12:00:00.000Z'),
      }
    )).rejects.toThrow(/timeout après 100ms/);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][1].signal).toBeDefined();
  });

  test('cadence les détails AliExpress en production mais pas sous Jest', () => {
    expect(DEFAULT_DETAIL_INTERVAL_MS).toBe(1050);
    expect(detailIntervalMs({ NODE_ENV:'production' })).toBe(1050);
    expect(detailIntervalMs({ NODE_ENV:'production', ALIEXPRESS_DETAIL_INTERVAL_MS:'1500' })).toBe(1500);
    expect(detailIntervalMs({ NODE_ENV:'test' })).toBe(0);
  });

  test('borne et reconnaît explicitement le throttle fournisseur', () => {
    expect(DEFAULT_THROTTLE_RETRY_ATTEMPTS).toBe(3);
    expect(throttleRetryAttempts({})).toBe(3);
    expect(throttleRetryAttempts({ ALIEXPRESS_THROTTLE_RETRY_ATTEMPTS:'99' })).toBe(8);
    expect(rateLimitWaitSeconds(new Error(
      'Api access frequency exceeds the limit. this ban will last 1 seconds'
    ))).toBe(1);
    expect(rateLimitWaitSeconds(new Error('Invalid app key'))).toBeNull();
  });

  test('retente un throttle AliExpress à la frontière connecteur sans créer un second passage', async () => {
    const sleepFn = jest.fn().mockResolvedValue(undefined);
    const fetchImpl = jest.fn()
      .mockResolvedValueOnce(response({
        error_response: {
          sub_msg: 'Api access frequency exceeds the limit. this ban will last 1 seconds',
        },
      }))
      .mockResolvedValueOnce(response({
        aliexpress_ds_product_get_response: detailResult,
      }));

    const result = await fetchProducts({
      fetchImpl,
      sleepFn,
      env: {
        ...credentials,
        NODE_ENV:'production',
        ALIEXPRESS_THROTTLE_RETRY_ATTEMPTS:'2',
      },
      productIds:['4000102715995'],
      countryCode:'AE',
    });

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(sleepFn).toHaveBeenCalledWith(2000);
    expect(result.products).toHaveLength(1);
    expect(result.products[0].supplier_product_id).toBe('4000102715995');
  });

  test('wrapper TOP résilient ne retente jamais une erreur non-throttle', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(response({
      error_response: { sub_msg:'Invalid app key' },
    }));
    const sleepFn = jest.fn();

    await expect(invokeTopWithThrottleRetry(
      'aliexpress.ds.feedname.get',
      {},
      { fetchImpl, sleepFn, env:{ ...credentials, ALIEXPRESS_THROTTLE_RETRY_ATTEMPTS:'3' } }
    )).rejects.toThrow(/Invalid app key/);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(sleepFn).not.toHaveBeenCalled();
  });

  test('extrait un product id depuis un id brut ou une URL AliExpress', () => {
    expect(extractProductId('4000102715995')).toBe('4000102715995');
    expect(extractProductId('https://www.aliexpress.com/item/4000102715995.html?spm=abc'))
      .toBe('4000102715995');
    expect(extractProductId('not-a-product')).toBeNull();
  });

  test('normalise les médias, axes et SKU AliExpress en contrat V2 valide', () => {
    const product = normalizeDsProduct(detailResult, feedProduct);
    const verdict = validateNormalizedProduct(product);

    expect(verdict).toEqual({ valid: true, errors: [] });
    expect(product).toMatchObject({
      schema_version: '2',
      supplier_name: 'AliExpress',
      supplier_product_id: '4000102715995',
      product_name: 'Wireless Mini Speaker',
      supplier_category: 'Consumer Electronics > Portable Audio',
      purchase_price: 9.9,
      currency: 'USD',
      stock_available: 20,
      weight_kg: 0.42,
      dimensions: { l_cm: 12, w_cm: 10, h_cm: 8 },
    });
    expect(product.description).toBe('Compact Bluetooth speaker.');
    expect(product.option_axes).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: 'p_14', display_name: 'Color', values: ['Black', 'White'] }),
      expect.objectContaining({ key: 'p_5', display_name: 'Size', values: ['S', 'M'] }),
    ]));
    expect(product.sellable_units[0].supplier_order_identity.payload.sku_attr)
      .toBe('14:193;5:100014064');
    expect(product.sellable_units[0].supplier_order_identity.payload.sku_attr)
      .not.toContain('black');

    expect(product.sellable_units).toEqual(expect.arrayContaining([
      expect.objectContaining({
        supplier_sku: 'AE-SPK-BLK-S',
        option_values: { p_14: 'Black', p_5: 'S' },
        stock_available: 12,
        purchase_price: 9.9,
        currency: 'USD',
        supplier_order_identity: expect.objectContaining({
          provider: 'aliexpress',
          version: 1,
          payload: expect.objectContaining({ product_id: '4000102715995' }),
        }),
      }),
      expect.objectContaining({
        supplier_sku: 'AE-SPK-WHT-M',
        option_values: { p_14: 'White', p_5: 'M' },
        stock_available: 8,
        purchase_price: 10.5,
        currency: 'USD',
      }),
    ]));
    expect(product.media.length).toBeGreaterThanOrEqual(4);
    expect(product.raw_payload.aliexpress).toEqual({ feed: feedProduct, detail: detailResult.result });
  });

  test('ne tronque jamais product_name — un titre hors borne est rejeté par le contrat, pas mutilé', () => {
    const longTitle = `${'Titre fournisseur très long '.repeat(12)}FIN-IDENTIFIABLE`;
    expect(longTitle.length).toBeGreaterThan(300);

    const overlongDetail = JSON.parse(JSON.stringify(detailResult));
    overlongDetail.result.ae_item_base_info_dto.subject = longTitle;
    const product = normalizeDsProduct(overlongDetail, feedProduct);

    // Pas de troncature aveugle (DOCTRINE_CATALOGUE.md §2) : la chaîne sort
    // intacte du connecteur, identique à ce que ferait CJ.
    expect(product.product_name).toBe(longTitle);

    // Le contrat pivot (product_name.maxLength=300) tranche ensuite avec un
    // rejet motivé (ING-I1/ING-I2), jamais une mutilation silencieuse.
    const verdict = validateNormalizedProduct(product);
    expect(verdict.valid).toBe(false);
    expect(verdict.errors.join(' ')).toMatch(/product_name trop long/);
  });

  test('ne tronque jamais description — un detail hors borne est rejeté par le contrat, pas mutilé', () => {
    const longDetail = `<p>${'Détail fournisseur très long '.repeat(400)}FIN-IDENTIFIABLE</p>`;
    const overlongDetail = JSON.parse(JSON.stringify(detailResult));
    overlongDetail.result.ae_item_base_info_dto.detail = longDetail;
    const product = normalizeDsProduct(overlongDetail, feedProduct);

    expect(product.description.length).toBeGreaterThan(10000);
    expect(product.description.endsWith('FIN-IDENTIFIABLE')).toBe(true);

    // Le contrat pivot (description.maxLength=10000) tranche avec un rejet
    // motivé (ING-I1/ING-I2), jamais une mutilation silencieuse — même
    // traitement que product_name ci-dessus.
    const verdict = validateNormalizedProduct(product);
    expect(verdict.valid).toBe(false);
    expect(verdict.errors.join(' ')).toMatch(/description trop long/);
  });

  test('le produit AliExpress traverse la vraie normalisation de la Raffinerie', async () => {
    const product = normalizeDsProduct(detailResult, feedProduct);
    const config = {
      finance: {
        taux_change_eur_kmf: 492,
        taux_aed_kmf: 138,
        taux_usd_kmf: 452.64,
        target_marge_brute_pct: 40,
      },
      categories: {
        electronique: {
          key: 'electronique',
          default_weight_kg: 1,
          default_margin_pct: 35,
          classification_terms: { speaker: 10, electronics: 8, audio: 8 },
        },
        autre: {
          key: 'autre',
          default_weight_kg: 0.5,
          default_margin_pct: 40,
          classification_terms: {},
        },
      },
    };

    const refined = await scanner.normalizeCandidate(product, { config });

    expect(refined).toMatchObject({
      supplier_name: 'AliExpress',
      supplier_product_id: '4000102715995',
      product_name: 'Wireless Mini Speaker',
      komerce_category: 'electronique',
      purchase_price: 9.9,
      currency: 'USD',
      estimated_weight_kg: 0.42,
    });
    expect(refined.purchase_price_kmf).toBeGreaterThan(0);
    expect(refined.data_sources.purchase_price).toBe('supplier');
    expect(refined.data_sources.weight).toBe('supplier');
  });

  test('aplatit le feed DS officiel', () => {
    expect(flattenFeedProducts({
      result: {
        products: {
          integer: [{ product_id: 1 }, { product_id: 2 }],
        },
      },
    })).toEqual([{ product_id: 1 }, { product_id: 2 }]);
  });

  test('déroule la vraie enveloppe resp_result.result et récupère les produits même si la clé de liste change', () => {
    const payload = {
      resp_result: {
        result: {
          current_page_no: 1,
          total_record_count: 2,
          products: {
            traffic_product_d_t_o: [
              { product_id: '4000102715995', product_title: 'Speaker' },
              { itemId: '4000102715996', product_title: 'Cable' },
            ],
          },
        },
      },
    };

    expect(unwrapDsResult(payload)).toMatchObject({ current_page_no: 1, total_record_count: 2 });
    expect(flattenFeedProducts(payload)).toEqual([
      expect.objectContaining({ product_id: '4000102715995', product_title: 'Speaker' }),
      expect.objectContaining({ product_id: '4000102715996', product_title: 'Cable' }),
    ]);
  });

  test('récupère récursivement les ids fournisseur si AliExpress renomme encore le conteneur du feed', () => {
    const payload = {
      resp_result: {
        result: {
          opaque_bucket: {
            rows: [
              { meta: 'x', itemId: '4000102715995' },
              { nested: { product_id: '4000102715996', product_title: 'Cable' } },
            ],
          },
        },
      },
    };

    expect(flattenFeedProducts(payload).map((item) => item.product_id)).toEqual([
      '4000102715995',
      '4000102715996',
    ]);
  });

  test('fetchProducts utilise /sync puis partitionne un lot real-shaped entre accepté et rejeté', async () => {
    const badDetail = JSON.parse(JSON.stringify(detailResult));
    badDetail.result.ae_item_base_info_dto.product_id = '4000102715996';
    badDetail.result.ae_item_base_info_dto.subject = '';

    const fetchImpl = jest.fn()
      .mockResolvedValueOnce(response({
        aliexpress_ds_recommend_feed_get_response: {
          result: {
            current_page_no: 1,
            total_record_count: 2,
            products: {
              integer: [
                feedProduct,
                { ...feedProduct, product_id: '4000102715996', product_title: '' },
              ],
            },
          },
        },
      }))
      .mockResolvedValueOnce(response({
        aliexpress_ds_product_get_response: detailResult,
      }))
      .mockResolvedValueOnce(response({
        aliexpress_ds_product_get_response: badDetail,
      }));

    const result = await fetchProducts({
      fetchImpl,
      env: credentials,
      countryCode: 'AE',
      page: 1,
      size: 2,
    });

    expect(result.total).toBe(2);
    expect(result.products).toHaveLength(1);
    expect(result.invalid).toHaveLength(1);
    expect(result.products[0].supplier_product_id).toBe('4000102715995');
    expect(result.invalid[0].errors.join(' ')).toMatch(/product_name/);
    expect(fetchImpl).toHaveBeenCalledTimes(3);

    for (const [rawUrl, init] of fetchImpl.mock.calls) {
      const url = new URL(rawUrl);
      expect(url.origin + url.pathname).toBe('https://api-sg.aliexpress.com/sync');
      expect(url.searchParams.get('sign_method')).toBe('sha256');
      expect(url.searchParams.get('sign')).toMatch(/^[A-F0-9]{64}$/);
      expect(url.toString()).not.toContain('app-secret');
      expect(init.method).toBe('POST');
      expect(init.body).toBeUndefined();
    }
    const detailUrls = fetchImpl.mock.calls.slice(1).map(([rawUrl]) => new URL(rawUrl));
    expect(detailUrls.every((url) => url.searchParams.get('ship_to_country') === 'AE')).toBe(true);
  });

  test('discovery par IDs récupère les catégories du feed sans changer les IDs retenus', async () => {
    const unrelated = { ...feedProduct, product_id:'4000102715996' };
    const fetchImpl = jest.fn()
      .mockResolvedValueOnce(response({
        aliexpress_ds_recommend_feed_get_response: { result: {
          products: { integer: [feedProduct, unrelated] },
        } },
      }))
      .mockResolvedValueOnce(response({ aliexpress_ds_product_get_response: detailResult }));
    const result = await fetchProducts({
      fetchImpl, env:credentials, productIds:['4000102715995'],
      feedName:'DS bestseller', countryCode:'AE', size:20,
    });
    expect(result.total).toBe(1);
    expect(result.products).toHaveLength(1);
    expect(result.products[0].supplier_product_id).toBe('4000102715995');
    expect(result.products[0].supplier_category).toContain('>');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(new URL(fetchImpl.mock.calls[0][0]).searchParams.get('method'))
      .toBe('aliexpress.ds.recommend.feed.get');
  });


  test('la vidéo fournisseur suit le contrat V2, en liste simple ou enveloppée ; une vidéo illisible est laissée de côté', () => {
    const clip = { media_id: 77, media_url: 'https://video.aliexpress-media.com/a.mp4', poster_url: 'https://ae-pic-a1.aliexpress-media.com/a.jpg', media_type: 'video', media_status: 'approved' };
    const withVideo = (dtos) => normalizeDsProduct({ ...detailResult, result: { ...detailResult.result, ae_multimedia_info_dto: { ...detailResult.result.ae_multimedia_info_dto, ae_video_dtos: dtos } } }, feedProduct);
    const expected = { supplier_media_id: '77', url: clip.media_url, poster_url: clip.poster_url };
    const { validateNormalizedProduct } = require('../../services/suppliers/normalized-product');
    for (const dtos of [[clip], { ae_video_d_t_o: [clip] }]) {
      const product = withVideo(dtos);
      expect(product.video).toEqual(expected); expect(validateNormalizedProduct(product).valid).toBe(true);
    }
    expect(withVideo([{ ...clip, media_status: 'auditing' }])).not.toHaveProperty('video');
    expect(normalizeDsProduct(detailResult, feedProduct)).not.toHaveProperty('video');
  });
});

describe('aliexpress-connected-connector credential hygiene', () => {
  test('normalise les credentials Railway avant toute signature TOP', () => {
    const connected = require('../../services/suppliers/connectors/aliexpress-connected-connector');
    const normalized = connected.normalizedRuntimeEnv({
      ALIEXPRESS_APP_KEY: '  app-key\n',
      ALIEXPRESS_APP_SECRET: 'app-secret\r\n',
      ALIEXPRESS_SESSION: '  session-token\n',
      ALIEXPRESS_TOKEN_ENCRYPTION_KEY: 'keep-as-is',
    });

    expect(normalized).toMatchObject({
      ALIEXPRESS_APP_KEY: 'app-key',
      ALIEXPRESS_APP_SECRET: 'app-secret',
      ALIEXPRESS_SESSION: 'session-token',
      ALIEXPRESS_TOKEN_ENCRYPTION_KEY: 'keep-as-is',
    });
    expect(connected.isRuntimeConfigured(normalized)).toBe(true);
  });
});