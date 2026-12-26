'use strict';


/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
/**
 * tests/unit/relais.test.js
 *
 * Tests du router routes/relais.js (endpoints publics points relais)
 *
 * Couverture :
 *   ✓ GET / : accessible sans authentification, renvoie les colonnes attendues uniquement
 *   ✓ GET /public : accessible sans authentification, format { relais: [...] }
 *   ✓ GET /?market=CM : filtre strictement le marché demandé
 *   ✓ preview ?market= via Referer same-origin : conserve le scope de vitrine
 *   ✓ code marché invalide : fail-closed, jamais de liste globale silencieuse
 *   ✓ GET /:id : renvoie le relais trouvé
 *   ✓ GET /:id : 404 si introuvable (ou inactif, car filtré par is_active=TRUE en SQL)
 *   ✓ GPS + photo publics sont projetés par les trois lectures relais
 *   ✓ Les requêtes SQL filtrent toujours is_active = TRUE (pas de fuite de relais désactivés)
 */

const mockQuery = jest.fn();
jest.mock('../../db', () => ({ query: (...args) => mockQuery(...args) }));

const express = require('express');
const request = require('supertest');

let app;

beforeEach(() => {
  jest.clearAllMocks();
  app = express();
  app.use(express.json());
  jest.isolateModules(() => {
    const router = require('../../routes/relais');
    app.use('/api/relais', router);
  });
});

describe('relais — GET / (liste publique, sans auth)', () => {
  it('renvoie la liste des relais actifs sans nécessiter de token', async () => {
    const rows = [{
      id: 'r1', name: 'Relais Moroni', agent_name: 'Ali', phone: '+269111',
      address: 'Centre', zone: 'A', hours: '8h-18h', island: 'grande_comore',
      latitude: '-11.7172000', longitude: '43.2473000', photo_url: 'https://cdn.test/relais.jpg',
    }];
    mockQuery.mockResolvedValueOnce({ rows });

    const res = await request(app).get('/api/relais');

    expect(res.status).toBe(200);
    expect(res.body).toEqual(rows);
    expect(mockQuery.mock.calls[0][0]).toMatch(/r\.is_active = TRUE/);
    expect(mockQuery.mock.calls[0][0]).toMatch(/latitude, r\.longitude, r\.photo_url/);
    expect(mockQuery.mock.calls[0][1]).toEqual([]);
  });

  it('filtre strictement par market code quand ?market= est fourni', async () => {
    const rows = [{ id: 'relay-cm', market_code: 'CM', name: 'Relais Yaoundé', zone: 'Yaoundé' }];
    mockQuery.mockResolvedValueOnce({ rows });

    const res = await request(app).get('/api/relais?market=cm');

    expect(res.status).toBe(200);
    expect(res.body).toEqual(rows);
    expect(mockQuery.mock.calls[0][0]).toMatch(/JOIN markets m ON m\.id = r\.market_id/);
    expect(mockQuery.mock.calls[0][0]).toMatch(/AND m\.code = \$1/);
    expect(mockQuery.mock.calls[0][1]).toEqual(['CM']);
  });

  it('reprend le market preview depuis un Referer same-origin', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const res = await request(app)
      .get('/api/relais')
      .set('Host', 'komerce.co')
      .set('Referer', 'https://komerce.co/boutique/?market=CG');

    expect(res.status).toBe(200);
    expect(mockQuery.mock.calls[0][0]).toMatch(/AND m\.code = \$1/);
    expect(mockQuery.mock.calls[0][1]).toEqual(['CG']);
  });

  it('reprend le pays depuis l’adresse d’une fiche produit', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const res = await request(app)
      .get('/api/relais')
      .set('Host', 'komerce.co')
      .set('Referer', 'https://komerce.co/CG/produit/KPR-000128');

    expect(res.status).toBe(200);
    expect(mockQuery.mock.calls[0][0]).toMatch(/AND m\.code = \$1/);
    expect(mockQuery.mock.calls[0][1]).toEqual(['CG']);
  });

  it('ignore un Referer cross-origin', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const res = await request(app)
      .get('/api/relais')
      .set('Host', 'komerce.co')
      .set('Referer', 'https://evil.example/boutique/?market=CG');

    expect(res.status).toBe(200);
    expect(mockQuery.mock.calls[0][0]).not.toMatch(/AND m\.code = \$1/);
    expect(mockQuery.mock.calls[0][1]).toEqual([]);
  });

  it('fail-closed sur un code marché malformé', async () => {
    const res = await request(app).get('/api/relais?market=CAMEROON');

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Code marché invalide', code: 'invalid_market_code' });
    expect(mockQuery).not.toHaveBeenCalled();
  });
});

describe('relais — relais de test masqués aux clients ordinaires', () => {
  const jwt = require('jsonwebtoken'), secret = 'relais-unit-secret';
  const row = (id, name, zone, market = 'cm') => ({ id, name, zone, market_id: market, market_code: 'CM' });
  const cm = [row('a', 'Relais Komerce Yaoundé Centre', 'Yaoundé'), row('b', 'Relais Komerce Bastos', 'Yaoundé'), row('c', 'CLAUDE-PAR Relais CM', 'E2E'), row('d', 'E2E Relais CM', 'E2E')];
  const names = res => res.body.map(r => r.id);
  it('tous les vrais relais, aucun relais de test', async () => {
    mockQuery.mockResolvedValueOnce({ rows: cm });
    expect(names(await request(app).get('/api/relais?market=CM'))).toEqual(['a', 'b']);
  });
  it('sans vrai relais, un seul relais de test par lieu', async () => {
    mockQuery.mockResolvedValueOnce({ rows: cm.slice(2) });
    expect(names(await request(app).get('/api/relais?market=CM'))).toEqual(['c']);
  });
  it('le client de recette marqué voit tout ; une signature inconnue reste un client ordinaire', async () => {
    const old = process.env.JWT_SECRET; process.env.JWT_SECRET = secret;
    const token = key => jwt.sign({ id: 'u1', token_use: 'session', jti: 'j1', auth_time: Math.floor(Date.now() / 1000), amr: ['otp'] }, key, { algorithm: 'HS256', expiresIn: '1h' });
    try {
      mockQuery.mockResolvedValueOnce({ rows: cm }).mockResolvedValueOnce({ rows: [{ ok: 1 }] });
      expect(names(await request(app).get('/api/relais?market=CM').set('Authorization', 'Bearer ' + token(secret)))).toHaveLength(4);
      mockQuery.mockReset(); mockQuery.mockResolvedValueOnce({ rows: cm });
      expect(names(await request(app).get('/api/relais?market=CM').set('Authorization', 'Bearer ' + token('autre')))).toEqual(['a', 'b']);
    } finally { if (old === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = old; }
  });
});

describe('relais — GET /public', () => {
  it('renvoie { relais: [...] } sans authentification', async () => {
    const rows = [{
      id: 'r1', name: 'Relais Moroni', zone: 'A', island: 'grande_comore',
      address: 'Centre', phone: '+269111', latitude: '-11.7172000',
      longitude: '43.2473000', photo_url: 'https://cdn.test/relais.jpg',
    }];
    mockQuery.mockResolvedValueOnce({ rows });

    const res = await request(app).get('/api/relais/public');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ relais: rows });
    expect(mockQuery.mock.calls[0][0]).toMatch(/r\.is_active = TRUE/);
    expect(mockQuery.mock.calls[0][0]).toMatch(/latitude, r\.longitude, r\.photo_url/);
  });

  it('applique le même filtre market sur la projection compacte', async () => {
    const rows = [{ id: 'relay-cm', market_code: 'CM', zone: 'Yaoundé' }];
    mockQuery.mockResolvedValueOnce({ rows });

    const res = await request(app).get('/api/relais/public?market=CM');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ relais: rows });
    expect(mockQuery.mock.calls[0][1]).toEqual(['CM']);
  });
});

describe('relais — GET /:id', () => {
  it('renvoie le détail du relais trouvé', async () => {
    const relais = {
      id: 'r1', name: 'Relais Moroni', agent_name: 'Ali', phone: '+269111',
      address: 'Centre', zone: 'A', hours: '8h-18h', island: 'grande_comore',
      latitude: '-11.7172000', longitude: '43.2473000', photo_url: 'https://cdn.test/relais.jpg',
    };
    mockQuery.mockResolvedValueOnce({ rows: [relais] });

    const res = await request(app).get('/api/relais/r1');

    expect(res.status).toBe(200);
    expect(res.body).toEqual(relais);
    expect(mockQuery.mock.calls[0][1]).toEqual(['r1']);
    expect(mockQuery.mock.calls[0][0]).toMatch(/r\.is_active = TRUE/);
    expect(mockQuery.mock.calls[0][0]).toMatch(/latitude, r\.longitude, r\.photo_url/);
  });

  it('404 si le relais est introuvable ou inactif', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const res = await request(app).get('/api/relais/r-inconnu');

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Relais introuvable' });
  });
});


// ── Garde app relais (public/relais/js/relais.js) : encaissement en devise du marché ──
describe('public/relais/js/relais.js — encaissement en devise du marché', () => {
  const fsG = require('fs');
  const pathG = require('path');
  const src = fsG.readFileSync(pathG.join(__dirname, '../../public/relais/js/relais.js'), 'utf8');

  test("n'affiche aucun montant depuis total_kmf ni en dur 'KMF'", () => {
    expect(src).not.toMatch(/total_kmf/);
    expect(src).not.toMatch(/montant_cash_pending/);
    expect(src).not.toMatch(/\+\s*' KMF'/);
  });
  test('utilise a_encaisser et la répartition par devise', () => {
    expect(src).toMatch(/a_encaisser/);
    expect(src).toMatch(/montant_cash_par_devise/);
  });
  test("refuse d'ouvrir l'encaissement sans montant local disponible", () => {
    expect(src).toMatch(/a_encaisser\?\.available/);
  });
  test('syntaxe valide', () => {
    expect(() => new Function(src)).not.toThrow();
  });
});

describe('relais — seuls les relais routables sont proposés (même règle que POST /api/orders)', () => {
  it('écarte un relais insulaire sans île et garde les relais routables', async () => {
    const base = { market_code: 'KM', zone: null };
    mockQuery.mockResolvedValueOnce({ rows: [
      { ...base, id: 'sans-ile', name: 'Sans île', island: null, island_code: null },
      { ...base, id: 'code', name: 'Code', island: null, island_code: 'ANJOUAN' },
      { ...base, id: 'libre', name: 'Libre', island: 'Grande Comore', island_code: null },
      { id: 'cm-ok', market_code: 'CM', name: 'Douala', zone: 'Douala', island: null, island_code: null },
      { id: 'cm-ko', market_code: 'CM', name: 'Sans zone', zone: ' ', island: null, island_code: null },
    ] });
    for (const url of ['/api/relais']) {
      const res = await request(app).get(url);
      expect(res.body.map((r) => r.id)).toEqual(['code', 'libre', 'cm-ok']);
    }
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 'x', market_code: 'KM', name: 'X', island: 'Atlantide', island_code: null }] });
    const pub = await request(app).get('/api/relais/public');
    expect(pub.body.relais).toEqual([]);
  });
});
