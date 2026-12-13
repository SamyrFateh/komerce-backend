'use strict';


/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
/**
 * tests/unit/catalog-public-view.test.js
 * Couvre services/catalog-public-view.js
 *
 * Verrouille les invariants DOCTRINE_CATALOGUE.md :
 * - la boutique ne lit jamais les champs de cuisine ;
 * - les fixtures SHOWCASE-V2 et médias inline synthétiques ne rejoignent jamais
 *   la Boutique réelle ;
 * - le catalogue distant reste un catalogue maître global, jamais dupliqué par
 *   market_id. Le marché est une projection/navigation, pas une propriété produit.
 */

const fs = require('fs');
const path = require('path');
const {
  PUBLIC_CATALOG_EXCLUDED_REF_PREFIXES,
  PUBLIC_PRODUCT_FIELDS,
  isSyntheticPublicMediaUrl,
  isExcludedPublicProductRef,
  isPublicCatalogProduct,
  publicCatalogVisibilitySql,
  publicProductColumns,
  toPublicProduct,
} = require('../../services/catalog-public-view');

const ROOT = path.join(__dirname, '..', '..');

const CUISINE_FIELDS = [
  'name_source',
  'description_source',
  'source_locale',
  'content_source',
  'enrichment_version',
  // Migration 100 (K-3) — la frontière whitelist les masque par défaut,
  // ce test verrouille que ça reste vrai.
  'needs_review',
  'enrichment_confidence',
];

describe('public catalog visibility', () => {
  it('exclut explicitement le namespace des 500 fixtures SHOWCASE-V2', () => {
    expect(PUBLIC_CATALOG_EXCLUDED_REF_PREFIXES).toContain('SHOWCASE-V2-');
    expect(isExcludedPublicProductRef('SHOWCASE-V2-0273')).toBe(true);
    expect(isExcludedPublicProductRef('CJ-REAL-TECH-001')).toBe(false);
    expect(isExcludedPublicProductRef('GOLDEN-ELITE-PRO')).toBe(false);
  });

  it('classe tout data:image comme média synthétique', () => {
    expect(isSyntheticPublicMediaUrl('data:image/svg+xml;base64,PHN2Zz4=')).toBe(true);
    expect(isSyntheticPublicMediaUrl('data:image/png;base64,AAAA')).toBe(true);
    expect(isSyntheticPublicMediaUrl('https://cdn.example.com/product.jpg')).toBe(false);
    expect(isSyntheticPublicMediaUrl('/images/golden.jpg')).toBe(false);
  });

  it('ne publie qu’un produit actif, hors fixtures, avec vrai hero', () => {
    expect(isPublicCatalogProduct({
      is_active: true,
      product_ref: 'CJ-REAL-TECH-001',
      image_url: 'https://cdn.example.com/product.jpg',
    })).toBe(true);

    expect(isPublicCatalogProduct({
      is_active: true,
      product_ref: 'SHOWCASE-V2-0273',
      image_url: 'https://cdn.example.com/fixture.jpg',
    })).toBe(false);

    expect(isPublicCatalogProduct({
      is_active: true,
      product_ref: 'CJ-REAL-TECH-001',
      image_url: 'data:image/svg+xml;base64,PHN2Zz4=',
    })).toBe(false);

    expect(isPublicCatalogProduct({
      is_active: true,
      product_ref: 'CJ-REAL-TECH-001',
      image_url: '',
    })).toBe(false);
  });

  it('génère un prédicat SQL qui protège liste, comptes et détail public', () => {
    const sql = publicCatalogVisibilitySql('p');
    expect(sql).toContain('p.is_active = TRUE');
    expect(sql).toContain("p.product_ref NOT LIKE 'SHOWCASE-V2-%'");
    expect(sql).toContain('FROM catalog_media cm');
    expect(sql).toContain('cm.product_id = p.id');
    expect(sql).toContain("cm.is_active = TRUE");
    expect(sql).toContain("cm.url NOT ILIKE 'data:image/%'");
  });

  it('le SQL Boutique refuse toute image sourcing non relue et le rendu localisé prime en vitrine', () => {
    const sql = publicCatalogVisibilitySql('p', { marketCodeParamIndex: 2 });
    expect(sql).toContain("src.state='imported_to_catalog'");
    expect(sql).toContain('LEFT JOIN catalog_media_visual_fr_reviews vrev');
    expect(sql).toContain('vrev.source_media_id=vm.source_media_id');
    expect(sql).toContain("vrev.text_presence='NONE'");
    expect(sql).toContain("vrev.french_presentation->>'kind'='caption'");
    expect(sql).toContain("vrev.french_presentation->>'kind'='localized_image'");
    expect(sql).toContain("vrev.french_presentation->>'text'=vrev.french_translation");
    expect(sql).toContain("pmpd.status = 'LOCAL_ACTIVE'");
    const cols = publicProductColumns('p');
    expect(cols).toContain("vrev.french_presentation->>'url'");
    expect(cols).toContain("ssrc.state='imported_to_catalog'");
  });

  it('réutilise la galerie JSONB comme hero réel quand le média principal manque', () => {
    const sql = publicCatalogVisibilitySql('p');
    expect(sql).toContain('jsonb_array_elements_text');
    expect(sql).toContain("jsonb_typeof(p.images) = 'array'");
    expect(sql).toContain('THEN p.images');
    expect(sql).toContain('WITH ORDINALITY AS g(url, ordinal)');
    expect(sql).toContain("g.url NOT ILIKE 'data:image/%'");
    expect(sql).toContain("g.url ~* '^https://");
    expect(sql).toContain("g.url LIKE '/%'");
    expect(sql).toContain('ORDER BY g.ordinal');
  });

  it('rejette un hero inline dans products.image_url et essaye les médias authentiques suivants', () => {
    const sql = publicCatalogVisibilitySql('p');
    expect(sql).toContain("BTRIM(p.image_url), '') NOT ILIKE 'data:image/%'");
    expect(sql).toContain('FROM catalog_media cm');
    expect(sql).toContain('jsonb_array_elements_text');
  });

  it('refuse un alias SQL non sûr', () => {
    expect(() => publicCatalogVisibilitySql('p; DROP TABLE products')).toThrow('Alias SQL catalogue invalide');
  });
});

describe('catalogue distant unique + projection marché', () => {
  const productsRoute = fs.readFileSync(path.join(ROOT, 'routes', 'products.js'), 'utf8');
  const marketContext = fs.readFileSync(path.join(ROOT, 'public', 'boutique', 'js', 'market-context.js'), 'utf8');
  const doctrine = fs.readFileSync(path.join(ROOT, 'docs', 'doctrine', 'DOCTRINE_CATALOGUE.md'), 'utf8');

  it('la lecture catalogue distante reste ancrée sur products sans ownership market', () => {
    expect(productsRoute).toContain('FROM products p');
    expect(productsRoute).not.toMatch(/\bp\.market_id\b/i);
    expect(productsRoute).not.toMatch(/\bJOIN\s+product_market\b/i);
    expect(productsRoute).not.toMatch(/\bFROM\s+product_market\b/i);
  });

  it('MarketContext reste une projection de navigation non autorisante', () => {
    expect(marketContext).toContain('MarketContext = navigation');
    expect(marketContext).toContain('NON autorisant');
    expect(marketContext).not.toMatch(/\brequire\s*\(/);
    expect(marketContext).not.toMatch(/\bauthenticate\b|\brequireRole\b/);
  });

  it('la doctrine interdit explicitement de dupliquer le catalogue distant par marché', () => {
    expect(doctrine).toContain('un seul catalogue distant canonique');
    expect(doctrine).toContain('products.market_id` est interdit');
    expect(doctrine).toContain('une table de type `product_market` qui dupliquerait la fiche produit par pays est interdite');
    expect(doctrine).toContain('le catalogue distant reste global et simplement projeté selon le marché');
  });
});

describe('toPublicProduct', () => {
  it('ne renvoie que les champs publiés — les champs de cuisine sont absents', () => {
    const row = {
      id: 'p1',
      name: 'Robe fleurie',
      price_kmf: 15000,
      name_source: 'Floral Dress',
      description_source: 'Original EN description',
      source_locale: 'en',
      content_source: 'ai_enriched',
      enrichment_version: 3,
      needs_review: true,
      enrichment_confidence: 0.62,
    };

    const out = toPublicProduct(row);

    expect(out.id).toBe('p1');
    expect(out.name).toBe('Robe fleurie');
    expect(out.price_kmf).toBe(15000);
    for (const cuisine of CUISINE_FIELDS) {
      expect(out).not.toHaveProperty(cuisine);
    }
  });

  it('propage variants quand présent (champ mémoire, pas colonne DB)', () => {
    const row = { id: 'p1', name: 'T-shirt', variants: { taille: [{ value: 'M' }] } };
    const out = toPublicProduct(row);
    expect(out.variants).toEqual({ taille: [{ value: 'M' }] });
  });

  it("n'ajoute pas variants quand absent de la ligne", () => {
    const row = { id: 'p1', name: 'T-shirt' };
    const out = toPublicProduct(row);
    expect(out).not.toHaveProperty('variants');
  });

  it('ignore silencieusement les champs inconnus hors whitelist et variants', () => {
    const row = { id: 'p1', name: 'X', some_future_internal_flag: true };
    const out = toPublicProduct(row);
    expect(out).not.toHaveProperty('some_future_internal_flag');
  });

  it('null/undefined → renvoyés tels quels (pas de crash sur 404 en amont)', () => {
    expect(toPublicProduct(null)).toBeNull();
    expect(toPublicProduct(undefined)).toBeUndefined();
  });

  it("n'invente pas de champ absent de la ligne (pas de undefined explicite)", () => {
    const out = toPublicProduct({ id: 'p1' });
    expect(Object.keys(out)).toEqual(['id']);
  });
});

describe('publicProductColumns', () => {
  it('génère la liste préfixée alignée sur PUBLIC_PRODUCT_FIELDS', () => {
    const sql = publicProductColumns('p');
    for (const field of PUBLIC_PRODUCT_FIELDS) {
      if (field === 'category') {
        expect(sql).toContain('COALESCE(p.boutique_category_key, p.category) AS category');
      } else if (field === 'subcategory') {
        expect(sql).toContain('COALESCE(p.boutique_subcategory_key, p.subcategory) AS subcategory');
      } else if (field === 'image_url') {
        expect(sql).toContain('FROM catalog_media cm');
        expect(sql).toContain('AS image_url');
      } else {
        expect(sql).toContain(`p.${field}`);
      }
    }
    for (const cuisine of CUISINE_FIELDS) {
      expect(sql).not.toContain(`p.${cuisine}`);
    }
  });

  it('respecte l\'alias fourni', () => {
    expect(publicProductColumns('x')).toContain('x.id');
    expect(publicProductColumns('x')).toContain('COALESCE(x.boutique_category_key, x.category) AS category');
    expect(publicProductColumns('x')).toContain('cm.product_id = x.id');
    expect(publicProductColumns('x')).not.toContain('p.id');
  });

  it('utilise l\'alias par défaut "p" si omis', () => {
    expect(publicProductColumns()).toContain('p.id');
  });
});


describe('isolated local replay in the public SQL gate', () => {
  const local = {
    NODE_ENV: 'test', KOMERCE_ENV: 'test', KOMERCE_LOCAL_VISUAL_REPLAY: '1',
    KOMERCE_DISABLE_CRONS: 'true', KOMERCE_SKIP_STARTUP_MIGRATIONS: 'true',
    KOMERCE_SKIP_BOOT_ENSURE: 'true',
    DATABASE_URL: 'postgresql://test@127.0.0.1:5433/komerce_example_test',
    FRONTEND_URL: 'http://127.0.0.1:3917',
  };
  it('only adds a TEST candidate replay clause on an explicitly isolated target', () => {
    const saved = process.env;
    try {
      process.env = { ...local, KOMERCE_LOCAL_VISUAL_REPLAY: '0' };
      const closed = publicCatalogVisibilitySql('p', { marketCodeParamIndex: 2 });
      expect(closed).toMatch(/vrev\.reviewed_by NOT LIKE 'automation:github-actions:%'\s+OR FALSE/);
      process.env = { ...local };
      const enabled = publicCatalogVisibilitySql('p', { marketCodeParamIndex: 2 });
      expect(enabled).toContain("replay_candidate.product_id=p.id");
      expect(enabled).toContain("UPPER(replay_candidate.scan_result->>'sourcing_decision')='TEST'");
      expect(enabled).toContain("vrev.reviewed_by ~* '^automation:github-actions:");
      for (const guard of [
        "p.is_active = TRUE", "p.is_available = TRUE", "pmpd.status = 'LOCAL_ACTIVE'",
        "pme.commercial_exposure = 'ENABLED'", "vrev.source_media_id=vm.source_media_id",
        "vrev.source_url=vm.url", "vrev.reviewed_at IS NOT NULL", "vrev.text_presence='NONE'",
        "vrev.french_presentation->>'reviewed'='true'",
      ]) expect(enabled).toContain(guard);
      process.env = { ...local, NODE_ENV: 'production', KOMERCE_ENV: 'production' };
      expect(publicCatalogVisibilitySql('p', { marketCodeParamIndex: 2 })).toBe(closed);
      process.env = { ...local, RAILWAY_PROJECT_ID: 'cloud' };
      expect(publicCatalogVisibilitySql('p', { marketCodeParamIndex: 2 })).toBe(closed);
      process.env = { ...local, KOMERCE_ENV: 'staging' };
      const staging = publicCatalogVisibilitySql('p', { marketCodeParamIndex: 2 });
      expect(staging).toMatch(/vrev\.reviewed_by NOT LIKE 'automation:github-actions:%'\s+OR TRUE/);
      expect(staging).not.toContain('replay_candidate');
    } finally { process.env = saved; }
  });
});
