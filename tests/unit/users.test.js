'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
/**
 * tests/unit/users.test.js
 * Couvre routes/admin/users.js
 */

jest.mock('../../utils/logger', () => ({
  child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

jest.mock('../../db', () => ({ query: jest.fn(), getClient: jest.fn() }));

jest.mock('../../services/credential-action-store', () => ({
  createActionToken: jest.fn().mockResolvedValue({ token: 'a'.repeat(64) }),
  revokeUserActionTokens: jest.fn().mockResolvedValue({rowCount:1}),
}));
jest.mock('../../services/credential-invitation-email', () => ({
  sendCredentialLink: jest.fn().mockResolvedValue({ sent: true }),
  credentialLink: jest.fn((token) => 'https://example.test/activate-account.html#token=' + token),
}));

jest.mock('../../services/market-operator-provisioning', () => ({
  grantOperatorScope: jest.fn(),
  revokeOperatorScope: jest.fn(),
  revokeAllOperatorScopes: jest.fn(),
}));

jest.mock('../../services/market-scope-admin-service', () => ({
  normalizeMarketCode: jest.fn((value) => {
    const code = String(value || '').trim().toUpperCase();
    return /^[A-Z]{2}$/.test(code) ? code : null;
  }),
  normalizeScopeRole: jest.fn((value) => {
    const role = String(value || '').trim().toLowerCase();
    return ['viewer', 'manager'].includes(role) ? role : null;
  }),
  listActiveMarkets: jest.fn(),
  listActiveScopesForUsers: jest.fn(),
  listUserMarketScopeHistory: jest.fn(),
  hasUserMarketScopeHistory: jest.fn(),
}));

let mockUser = null;
jest.mock('../../middleware/auth', () => ({
  invalidateUserCache: jest.fn(),
  authenticate: (req, res, next) => {
    if (!mockUser) return res.status(401).json({ error: 'Non authentifié' });
    req.user = mockUser;
    next();
  },
  requireRole: (roles) => (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Non authentifié' });
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: `Accès refusé — rôle requis : ${roles.join(' ou ')}`, your_role: req.user.role });
    }
    next();
  },
}));

// Les routes de scope marché exigent désormais le grant dashboard_global_access_grants
// au même titre que les agrégats dashboard legacy (cf. PR #1452, CROSS_MARKET_BUG) :
// l'admin seul ne suffit plus. Le comportement du middleware lui-même est couvert
// par require-dashboard-global-authority.test.js ; ici on le mock (même convention
// que admin-dashboard-commerce-route.test.js etc.) pour ne tester que le câblage
// propre à routes/admin/users.js.
let mockGlobalAllowed = true;
jest.mock('../../middleware/require-dashboard-global-authority', () => ({
  requireDashboardGlobalAuthority: (req, res, next) => {
    if (!mockGlobalAllowed) return res.status(403).json({ code: 'dashboard_global_access_denied' });
    next();
  },
}));

const bcrypt = require('bcryptjs');
jest.mock('bcryptjs', () => ({
  hash: jest.fn(async () => 'hashed-pw'),
  compare: jest.fn(async () => true),
}));

const express = require('express');
const request = require('supertest');
const db = require('../../db');
const marketScopes = require('../../services/market-scope-admin-service');
const provisioning = require('../../services/market-operator-provisioning');
const credentialStore = require('../../services/credential-action-store');
const invitations = require('../../services/credential-invitation-email');

let app;

function setAuth(user) { mockUser = user; }
const ADMIN = { id: 'admin-1', email: 'admin@komerce.km', role: 'admin', ip: '1.2.3.4' };

function makeClient() {
  return {
    query: jest.fn(async (sql, params) => {
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
      return db.query(sql, params);
    }),
    release: jest.fn(),
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockGlobalAllowed = true;
  bcrypt.hash.mockResolvedValue('hashed-pw');
  bcrypt.compare.mockResolvedValue(true);
  marketScopes.listActiveMarkets.mockResolvedValue([]);
  marketScopes.listActiveScopesForUsers.mockResolvedValue([]);
  marketScopes.listUserMarketScopeHistory.mockResolvedValue([]);
  marketScopes.hasUserMarketScopeHistory.mockResolvedValue(false);
  provisioning.grantOperatorScope.mockResolvedValue({ status: 'granted', scope: null });
  credentialStore.createActionToken.mockResolvedValue({ token: 'a'.repeat(64) });
  credentialStore.revokeUserActionTokens.mockResolvedValue({rowCount:1});
  invitations.sendCredentialLink.mockResolvedValue({ sent: true });
  provisioning.revokeOperatorScope.mockResolvedValue({ status: 'revoked', revoked: null });
  provisioning.revokeAllOperatorScopes.mockResolvedValue([]);
  db.getClient.mockImplementation(async () => makeClient());
  setAuth(ADMIN);
  app = express();
  app.use(express.json());
  jest.isolateModules(() => {
    const router = require('../../routes/admin/users');
    app.use('/api/admin', router);
  });
});

describe('GET /api/admin/users', () => {
  it('sans authentification → 401', async () => {
    setAuth(null);
    const res = await request(app).get('/api/admin/users');
    expect(res.status).toBe(401);
  });

  it('authentifie non-admin → 403', async () => {
    setAuth({ id: 'u1', role: 'client' });
    const res = await request(app).get('/api/admin/users');
    expect(res.status).toBe(403);
  });

  it('nominal (admin) → 200 + liste + total + scopes actifs', async () => {
    db.query
      .mockResolvedValueOnce({ rows: [{ id: 'u1', full_name: 'Jean', email: 'jean@x.km', role: 'market_operator' }] })
      .mockResolvedValueOnce({ rows: [{ count: '1' }] });
    marketScopes.listActiveScopesForUsers.mockResolvedValueOnce([
      { id: 'g1', user_id: 'u1', market_code: 'CM', market_name: 'Cameroun', scope_role: 'manager' },
    ]);

    const res = await request(app).get('/api/admin/users');
    expect(res.status).toBe(200);
    expect(res.body.users).toHaveLength(1);
    expect(res.body.users[0].market_scopes[0].market_code).toBe('CM');
    expect(res.body.total).toBe(1);
  });

  it('projette le rattachement physique du relais sans fabriquer une délégation', async () => {
    const relay_assignment={relais_id:'r1',short_code:'IT01',name:'Relais KM',market_code:'KM',is_active:true};
    db.query.mockResolvedValueOnce({rows:[{id:'u1',role:'agent_relais',relay_assignment}]})
      .mockResolvedValueOnce({rows:[{count:'1'}]});
    marketScopes.listActiveScopesForUsers.mockResolvedValueOnce([]);
    const res=await request(app).get('/api/admin/users?role=agent_relais');
    expect(res.status).toBe(200);
    expect(res.body.users[0]).toMatchObject({relay_assignment,market_scopes:[]});
    expect(db.query.mock.calls[0][0]).toContain("LEFT JOIN relais r ON u.role='agent_relais' AND r.id=u.relais_id");
  });

  it('filtre market_operator est reconnu', async () => {
    db.query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ count: '0' }] });
    await request(app).get('/api/admin/users?role=market_operator');
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toMatch(/u\.role = \$/);
    expect(params).toContain('market_operator');
  });

  it('filtre role invalide → ignore silencieusement (pas de clause WHERE additionnelle)', async () => {
    db.query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ count: '0' }] });
    await request(app).get('/api/admin/users?role=superadmin');
    const [sql] = db.query.mock.calls[0];
    expect(sql).not.toMatch(/u\.role = \$/);
  });

  it('filtre search → ajoute la clause ILIKE et le param wildcard', async () => {
    db.query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ count: '0' }] });
    await request(app).get('/api/admin/users?search=jean');
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toMatch(/ILIKE/);
    expect(params).toContain('%jean%');
  });
});

describe('GET /api/admin/users/markets', () => {
  it('refuse un admin sans grant dashboard global', async () => {
    mockGlobalAllowed = false;
    const res = await request(app).get('/api/admin/users/markets');
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('dashboard_global_access_denied');
  });

  it('retourne le référentiel actif utilisable par le provisioning', async () => {
    marketScopes.listActiveMarkets.mockResolvedValueOnce([
      { id: 'm-cm', code: 'CM', name: 'Cameroun', currency: 'XAF' },
    ]);
    const res = await request(app).get('/api/admin/users/markets');
    expect(res.status).toBe(200);
    expect(res.body.markets[0].code).toBe('CM');
  });
});

describe('GET /api/admin/users/:id/market-scopes', () => {
  it('refuse un admin sans grant dashboard global', async () => {
    mockGlobalAllowed = false;
    const res = await request(app).get('/api/admin/users/u1/market-scopes');
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('dashboard_global_access_denied');
  });

  it('sépare le relais réel des délégations dans la fiche utilisateur', async () => {
    const relay_assignment={relais_id:'r1',short_code:'IT01',name:'Relais KM',market_code:'KM',is_active:true};
    db.query.mockResolvedValueOnce({rows:[{id:'u1',role:'agent_relais',relay_assignment}]});
    marketScopes.listUserMarketScopeHistory.mockResolvedValueOnce([]);
    const res=await request(app).get('/api/admin/users/u1/market-scopes');
    expect(res.status).toBe(200);
    expect(res.body.user.relay_assignment).toEqual(relay_assignment);
    expect(res.body.active).toEqual([]);
  });

  it('retourne scopes actifs et historique', async () => {
    db.query.mockResolvedValueOnce({ rows: [{ id: 'u1', full_name: 'Ibrahim', email: 'i@x.km', role: 'market_operator' }] });
    marketScopes.listUserMarketScopeHistory.mockResolvedValueOnce([
      { id: 'g2', market_code: 'CM', scope_role: 'manager', revoked_at: null },
      { id: 'g1', market_code: 'CM', scope_role: 'viewer', revoked_at: '2026-09-01' },
    ]);
    const res = await request(app).get('/api/admin/users/u1/market-scopes');
    expect(res.status).toBe(200);
    expect(res.body.active).toHaveLength(1);
    expect(res.body.history).toHaveLength(2);
  });
});

describe('V1 — sécurité des habilitations centrales', () => {
  it('refuse de créer un Responsable marché sans autorité centrale explicite', async () => {
    mockGlobalAllowed = false;
    const res = await request(app).post('/api/admin/users').send({
      full_name: 'Responsable', email: 'refuse@x.km', password: 'Abcdefg1',
      role: 'market_operator', market_codes: ['KM', 'CM'],
    });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('dashboard_global_access_denied');
    expect(db.query).not.toHaveBeenCalled();
    expect(provisioning.grantOperatorScope).not.toHaveBeenCalled();
  });
  it('refuse une promotion de rôle sans autorité centrale explicite', async () => {
    mockGlobalAllowed = false;
    const res = await request(app).put('/api/admin/users/u1/role').send({
      role: 'market_operator', market_codes: ['KM'],
    });
    expect(res.status).toBe(403);
    expect(db.query).not.toHaveBeenCalled();
  });
});

describe('POST /api/admin/users', () => {
  it('sans authentification → 401', async () => {
    setAuth(null);
    const res = await request(app).post('/api/admin/users').send({ full_name: 'X', email: 'x@x.km', password: 'Abcdefg1' });
    expect(res.status).toBe(401);
  });

  it('authentifie non-admin → 403', async () => {
    setAuth({ id: 'u1', role: 'agent_relais' });
    const res = await request(app).post('/api/admin/users').send({ full_name: 'X', email: 'x@x.km', password: 'Abcdefg1' });
    expect(res.status).toBe(403);
  });

  it('champs obligatoires manquants → 400', async () => {
    const res = await request(app).post('/api/admin/users').send({ email: 'x@x.km' });
    expect(res.status).toBe(400);
  });

  it('role invalide → 400', async () => {
    const res = await request(app).post('/api/admin/users').send({ full_name: 'X', email: 'x@x.km', password: 'Abcdefg1', role: 'superadmin' });
    expect(res.status).toBe(400);
  });

  it('mot de passe faible à la création → 400 WEAK_PASSWORD', async () => {
    const res = await request(app).post('/api/admin/users').send({
      full_name: 'Ibrahim', email: 'ibrahim@x.km', password: 'abcdefgh', role: 'market_operator',
      market_scope: { market_code: 'CM', scope_role: 'manager' },
    });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('WEAK_PASSWORD');
    expect(bcrypt.hash).not.toHaveBeenCalled();
  });

  it('market_operator sans scope → 400 MARKET_SCOPE_REQUIRED', async () => {
    const res = await request(app).post('/api/admin/users').send({
      full_name: 'Ibrahim', email: 'ibrahim@x.km', password: 'Abcdefg1', role: 'market_operator',
    });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('MARKET_SCOPE_REQUIRED');
  });

  it('market_id est refusé comme autorité client', async () => {
    const res = await request(app).post('/api/admin/users').send({
      full_name: 'Ibrahim', email: 'ibrahim@x.km', password: 'Abcdefg1', role: 'market_operator',
      market_scope: { market_id: 'm-cm', market_code: 'CM', scope_role: 'manager' },
    });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('MARKET_ID_FORBIDDEN');
  });

  it('email deja existant → 409', async () => {
    db.query.mockResolvedValueOnce({ rows: [{ id: 'existing' }] });
    const res = await request(app).post('/api/admin/users').send({ full_name: 'X', email: 'x@x.km', password: 'Abcdefg1' });
    expect(res.status).toBe(409);
  });

  it('nominal client → 201 + utilisateur cree', async () => {
    db.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 'new-1', full_name: 'X', email: 'x@x.km', phone: null, role: 'client', currency_pref: 'KMF', created_at: '2026-01-01' }] });

    const res = await request(app).post('/api/admin/users').send({ full_name: 'X', email: 'X@X.km', password: 'Abcdefg1' });
    expect(res.status).toBe(201);
    expect(res.body.email).toBe('x@x.km');
    expect(res.body.market_scopes).toEqual([]);
    expect(bcrypt.hash).toHaveBeenCalledWith('Abcdefg1', 12);
  });

  it.each(['finance', 'sourcing', 'agent_transitaire'])(
    'crée une identité %s sans octroyer une autorité métier implicite',
    async (role) => {
      db.query
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [{
          id: 'new-internal', full_name: 'E2E Internal', email: 'internal@x.km',
          role, currency_pref: 'KMF',
        }] });

      const res = await request(app).post('/api/admin/users').send({
        full_name: 'E2E Internal',
        email: 'internal@x.km',
        password: 'Abcdefg1',
        role,
      });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ role, market_scopes: [] });
      expect(provisioning.grantOperatorScope).not.toHaveBeenCalled();
      expect(db.query).toHaveBeenCalledTimes(2);
    }
  );

  it.each(['finance', 'sourcing', 'agent_transitaire'])(
    'refuse toute autorité market_scope implicite pour %s',
    async (role) => {
      const res = await request(app).post('/api/admin/users').send({
        full_name: 'E2E Internal',
        email: 'internal@x.km',
        password: 'Abcdefg1',
        role,
        market_scope: { market_code: 'KM', scope_role: 'manager' },
      });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('MARKET_SCOPE_ROLE_MISMATCH');
      expect(db.query).not.toHaveBeenCalled();
    }
  );

  it.each(['finance', 'sourcing', 'agent_transitaire'])(
    'refuse un utilisateur non-admin voulant créer le rôle %s',
    async (role) => {
      setAuth({ id: 'u-non-admin', role: 'market_operator' });
      const res = await request(app).post('/api/admin/users').send({
        full_name: 'E2E Internal', email: 'internal@x.km', password: 'Abcdefg1', role,
      });
      expect(res.status).toBe(403);
      expect(db.query).not.toHaveBeenCalled();
    }
  );

  it('crée atomiquement un market_operator manager CM', async () => {
    db.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 'op-1', full_name: 'Ibrahim', email: 'ibrahim@x.km', role: 'market_operator', currency_pref: 'KMF' }] });
    provisioning.grantOperatorScope.mockResolvedValueOnce({
      status: 'granted',
      scope: { id: 'g1', user_id: 'op-1', market_code: 'CM', scope_role: 'manager' },
    });

    const res = await request(app).post('/api/admin/users').send({
      full_name: 'Ibrahim',
      email: 'IBRAHIM@X.KM',
      password: 'Abcdefg1',
      role: 'market_operator',
      market_scope: { market_code: 'cm', scope_role: 'manager' },
    });

    expect(res.status).toBe(201);
    expect(res.body.role).toBe('market_operator');
    expect(res.body.market_scopes[0]).toMatchObject({ market_code: 'CM', scope_role: 'manager' });
    expect(provisioning.grantOperatorScope).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      userId: 'op-1', marketCode: 'CM', scopeRole: 'manager', grantedBy: ADMIN.id,
    }));
  });

  it('crée KM et CM en une transaction, sans choisir des permissions techniques', async () => {
    db.query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({
      rows: [{ id: 'op-2', email: 'multi@x.km', role: 'market_operator' }],
    });
    provisioning.grantOperatorScope
      .mockResolvedValueOnce({ status: 'granted', scope: { market_code: 'KM', scope_role: 'manager' } })
      .mockResolvedValueOnce({ status: 'granted', scope: { market_code: 'CM', scope_role: 'manager' } });
    const client = makeClient();
    db.getClient.mockResolvedValueOnce(client);
    const res = await request(app).post('/api/admin/users').send({
      full_name: 'Responsable', email: 'multi@x.km', password: 'Abcdefg1',
      role: 'market_operator', market_codes: ['km', 'CM'],
    });
    expect(res.status).toBe(201);
    expect(res.body.market_scopes.map((s) => s.market_code)).toEqual(['KM', 'CM']);
    expect(provisioning.grantOperatorScope).toHaveBeenCalledTimes(2);
    expect(provisioning.grantOperatorScope).toHaveBeenNthCalledWith(2, client, expect.objectContaining({
      marketCode: 'CM', scopeRole: 'manager', grantedBy: ADMIN.id,
    }));
    expect(client.query).toHaveBeenCalledWith('COMMIT');
  });

  it('un marché invalide annule aussi le premier marché et le compte', async () => {
    db.query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({
      rows: [{ id: 'op-3', email: 'rollback@x.km', role: 'market_operator' }],
    });
    provisioning.grantOperatorScope
      .mockResolvedValueOnce({ status: 'granted', scope: { market_code: 'KM' } })
      .mockResolvedValueOnce({ status: 'market_not_found', scope: null });
    const client = makeClient();
    db.getClient.mockResolvedValueOnce(client);
    const res = await request(app).post('/api/admin/users').send({
      full_name: 'Responsable', email: 'rollback@x.km', password: 'Abcdefg1',
      role: 'market_operator', market_codes: ['KM', 'ZZ'],
    });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('MARKET_NOT_FOUND');
    expect(client.query).toHaveBeenCalledWith('ROLLBACK');
    expect(client.query).not.toHaveBeenCalledWith('COMMIT');
  });

  it('refuse les codes doublons, les market_id et les marchés pour un rôle non-marché', async () => {
    const base = { full_name: 'Responsable', email: 'u@x.km', password: 'Abcdefg1', role: 'market_operator' };
    const duplicate = await request(app).post('/api/admin/users').send({ ...base, market_codes: ['KM', 'km'] });
    expect(duplicate.body.code).toBe('DUPLICATE_MARKET_CODE');
    const injected = await request(app).post('/api/admin/users').send({ ...base, market_codes: ['KM'], market_id: 'spoof' });
    expect(injected.body.code).toBe('MIXED_MARKET_SCOPE_FORMAT');
    const nonMarket = await request(app).post('/api/admin/users').send({ ...base, role: 'client', market_codes: ['KM'] });
    expect(nonMarket.body.code).toBe('MARKET_SCOPE_ROLE_MISMATCH');
    expect(db.query).not.toHaveBeenCalled();
  });

  it('invite un Responsable marché sur KM et CM sans mot de passe administrateur', async () => {
    db.query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({
      rows: [{ id: 'op-invite', email: 'invite@x.km', role: 'market_operator' }],
    });
    provisioning.grantOperatorScope
      .mockResolvedValueOnce({ status: 'granted', scope: { market_code: 'KM' } })
      .mockResolvedValueOnce({ status: 'granted', scope: { market_code: 'CM' } });
    const client = makeClient();
    db.getClient.mockResolvedValueOnce(client);
    const res = await request(app).post('/api/admin/users').send({
      full_name: 'Responsable', email: 'invite@x.km',
      role: 'market_operator', market_codes: ['KM', 'CM'], invite: true,
    });
    expect(res.status).toBe(201);
    expect(res.body.account_activation_required).toBe(true);
    expect(res.body.invitation_sent).toBe(true);
    expect(JSON.stringify(res.body)).not.toContain('a'.repeat(64));
    expect(credentialStore.createActionToken).toHaveBeenCalledWith(client, {
      userId: 'op-invite', purpose: 'account_activation',
    });
    expect(invitations.sendCredentialLink).toHaveBeenCalledWith({
      email: 'invite@x.km', token: 'a'.repeat(64), purpose: 'account_activation',
    });
    expect(client.query).toHaveBeenCalledWith('COMMIT');
  });

  it('refuse un mot de passe fourni avec une invitation', async () => {
    const res = await request(app).post('/api/admin/users').send({
      full_name: 'Responsable', email: 'invite@x.km', password: 'Abcdefg1',
      role: 'market_operator', market_codes: ['KM'], invite: true,
    });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVITATION_PASSWORD_FORBIDDEN');
    expect(db.query).not.toHaveBeenCalled();
  });

  it('marché inconnu annule le provisioning', async () => {
    db.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 'op-1', full_name: 'Ibrahim', email: 'ibrahim@x.km', role: 'market_operator' }] });
    provisioning.grantOperatorScope.mockResolvedValueOnce({ status: 'market_not_found', scope: null });

    const res = await request(app).post('/api/admin/users').send({
      full_name: 'Ibrahim', email: 'ibrahim@x.km', password: 'Abcdefg1', role: 'market_operator',
      market_scope: { market_code: 'ZZ', scope_role: 'manager' },
    });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('MARKET_NOT_FOUND');
  });
});

describe('PUT /api/admin/users/:id/role', () => {
  it('sans authentification → 401', async () => {
    setAuth(null);
    const res = await request(app).put('/api/admin/users/u1/role').send({ role: 'agent_relais' });
    expect(res.status).toBe(401);
  });

  it('authentifie non-admin → 403', async () => {
    setAuth({ id: 'u1', role: 'client' });
    const res = await request(app).put('/api/admin/users/u1/role').send({ role: 'agent_relais' });
    expect(res.status).toBe(403);
  });

  it('role invalide ou manquant → 400', async () => {
    const res = await request(app).put('/api/admin/users/u1/role').send({ role: 'superadmin' });
    expect(res.status).toBe(400);
  });

  it('admin tente de changer son propre role vers autre chose que admin → 400', async () => {
    const res = await request(app).put(`/api/admin/users/${ADMIN.id}/role`).send({ role: 'client' });
    expect(res.status).toBe(400);
  });

  it('utilisateur introuvable → 404', async () => {
    db.query.mockResolvedValueOnce({ rows: [] });
    const res = await request(app).put('/api/admin/users/unknown/role').send({ role: 'agent_relais' });
    expect(res.status).toBe(404);
  });

  it('nominal non-market → 200 et révocation des éventuels scopes actifs', async () => {
    db.query
      .mockResolvedValueOnce({ rows: [{ id: 'u1', full_name: 'Jean', email: 'jean@x.km', role: 'market_operator' }] })
      .mockResolvedValueOnce({ rows: [{ id: 'u1', full_name: 'Jean', email: 'jean@x.km', role: 'agent_relais' }] });
    const res = await request(app).put('/api/admin/users/u1/role').send({ role: 'agent_relais' });
    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe('agent_relais');
    expect(provisioning.revokeAllOperatorScopes).toHaveBeenCalledWith(expect.anything(), {
      userId: 'u1', revokedBy: ADMIN.id,
    });
  });

  it('promotion market_operator exige un scope', async () => {
    db.query.mockResolvedValueOnce({ rows: [{ id: 'u1', full_name: 'Jean', email: 'jean@x.km', role: 'client' }] });
    const res = await request(app).put('/api/admin/users/u1/role').send({ role: 'market_operator' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('MARKET_SCOPE_REQUIRED');
  });

  it('promotion multi-marchés KM/CM transactionnelle depuis un profil client', async () => {
    db.query.mockResolvedValueOnce({ rows: [{ id: 'u1', role: 'client' }] })
      .mockResolvedValueOnce({ rows: [{ id: 'u1', role: 'market_operator' }] });
    provisioning.grantOperatorScope
      .mockResolvedValueOnce({ status: 'granted', scope: { market_code: 'KM', scope_role: 'manager' } })
      .mockResolvedValueOnce({ status: 'granted', scope: { market_code: 'CM', scope_role: 'manager' } });
    const client = makeClient();
    db.getClient.mockResolvedValueOnce(client);
    const res = await request(app).put('/api/admin/users/u1/role').send({
      role: 'market_operator', market_codes: ['km', 'CM'],
    });
    expect(res.status).toBe(200);
    expect(res.body.market_scopes.map((v) => v.market_code)).toEqual(['KM', 'CM']);
    expect(client.query).toHaveBeenCalledWith('COMMIT');
    expect(provisioning.grantOperatorScope).toHaveBeenCalledTimes(2);
  });

  it('promotion market_operator + manager CM est atomique', async () => {
    db.query
      .mockResolvedValueOnce({ rows: [{ id: 'u1', full_name: 'Jean', email: 'jean@x.km', role: 'client' }] })
      .mockResolvedValueOnce({ rows: [{ id: 'u1', full_name: 'Jean', email: 'jean@x.km', role: 'market_operator' }] });
    provisioning.grantOperatorScope.mockResolvedValueOnce({
      status: 'granted', scope: { id: 'g1', market_code: 'CM', scope_role: 'manager' },
    });

    const res = await request(app).put('/api/admin/users/u1/role').send({
      role: 'market_operator', market_scope: { market_code: 'CM', scope_role: 'manager' },
    });
    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe('market_operator');
    expect(res.body.market_scope.scope_role).toBe('manager');
  });
});

describe('POST /api/admin/users/:id/market-scopes', () => {
  // Régression : un admin sans grant dashboard_global_access_grants ne doit
  // plus pouvoir réassigner les scopes marché d'un market_operator (même
  // type de gap que le CROSS_MARKET_BUG corrigé en PR #1452, mais ici sur
  // l'attribution d'autorité elle-même plutôt que sur la lecture d'agrégats).
  it('refuse un admin sans grant dashboard global', async () => {
    mockGlobalAllowed = false;
    const res = await request(app).post('/api/admin/users/u1/market-scopes').send({
      market_code: 'CM', scope_role: 'viewer',
    });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('dashboard_global_access_denied');
  });

  it('refuse un utilisateur qui n’est pas market_operator', async () => {
    db.query.mockResolvedValueOnce({ rows: [{ id: 'u1', role: 'client' }] });
    const res = await request(app).post('/api/admin/users/u1/market-scopes').send({
      market_code: 'CM', scope_role: 'viewer',
    });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('NOT_MARKET_OPERATOR');
  });

  it('ajoute ou change un scope avec historique géré par la boundary market', async () => {
    db.query.mockResolvedValueOnce({ rows: [{ id: 'u1', role: 'market_operator' }] });
    provisioning.grantOperatorScope.mockResolvedValueOnce({
      status: 'replaced', scope: { id: 'g2', market_code: 'CM', scope_role: 'manager' },
    });
    const res = await request(app).post('/api/admin/users/u1/market-scopes').send({
      market_code: 'CM', scope_role: 'manager',
    });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('replaced');
    expect(res.body.scope.scope_role).toBe('manager');
  });
});

describe('DELETE /api/admin/users/:id/market-scopes/:marketCode', () => {
  it('refuse un admin sans grant dashboard global', async () => {
    mockGlobalAllowed = false;
    const res = await request(app).delete('/api/admin/users/u1/market-scopes/cm');
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('dashboard_global_access_denied');
  });

  it('révoque le scope sans supprimer son historique', async () => {
    db.query.mockResolvedValueOnce({ rows: [{ id: 'u1', role: 'market_operator' }] });
    provisioning.revokeOperatorScope.mockResolvedValueOnce({
      status: 'revoked', revoked: { id: 'g1', market_code: 'CM', scope_role: 'manager' },
    });
    const res = await request(app).delete('/api/admin/users/u1/market-scopes/cm');
    expect(res.status).toBe(200);
    expect(res.body.revoked.market_code).toBe('CM');
  });
});

describe('PUT /api/admin/users/:id/password', () => {
  it('sans authentification → 401', async () => {
    setAuth(null);
    const res = await request(app).put('/api/admin/users/u1/password').send({ password: 'Abcdefg1' });
    expect(res.status).toBe(401);
  });

  it('mot de passe trop court → 400 WEAK_PASSWORD', async () => {
    const res = await request(app).put('/api/admin/users/u1/password').send({ password: 'short1A' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('WEAK_PASSWORD');
  });

  it('mot de passe sans majuscule/chiffre → 400 WEAK_PASSWORD', async () => {
    const res = await request(app).put('/api/admin/users/u1/password').send({ password: 'alllowercase' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('WEAK_PASSWORD');
  });

  it('utilisateur introuvable → 404', async () => {
    db.query.mockResolvedValueOnce({ rows: [] });
    const res = await request(app).put('/api/admin/users/unknown/password').send({ password: 'Abcdefg1' });
    expect(res.status).toBe(404);
  });

  it('admin change son propre mot de passe sans current_password → 400 CURRENT_PASSWORD_REQUIRED', async () => {
    db.query.mockResolvedValueOnce({ rows: [{ id: ADMIN.id, full_name: 'Admin', email: ADMIN.email, password_hash: 'old-hash' }] });
    const res = await request(app).put(`/api/admin/users/${ADMIN.id}/password`).send({ password: 'Newpass1' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('CURRENT_PASSWORD_REQUIRED');
  });

  it('admin change son propre mot de passe avec current_password incorrect → 403 INVALID_CURRENT_PASSWORD', async () => {
    bcrypt.compare.mockResolvedValueOnce(false);
    db.query.mockResolvedValueOnce({ rows: [{ id: ADMIN.id, full_name: 'Admin', email: ADMIN.email, password_hash: 'old-hash' }] });
    const res = await request(app).put(`/api/admin/users/${ADMIN.id}/password`).send({ password: 'Newpass1', current_password: 'wrong' });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('INVALID_CURRENT_PASSWORD');
  });

  it('nouveau mot de passe identique a l’ancien → 400 SAME_PASSWORD', async () => {
    db.query.mockResolvedValueOnce({ rows: [{ id: 'other-user', full_name: 'X', email: 'x@x.km', password_hash: 'old-hash' }] });
    const res = await request(app).put('/api/admin/users/other-user/password').send({ password: 'Newpass1' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('SAME_PASSWORD');
  });

  it('admin reinitialise le mot de passe d’un autre utilisateur (nominal) → 200', async () => {
    bcrypt.compare.mockResolvedValueOnce(false);
    db.query
      .mockResolvedValueOnce({ rows: [{ id: 'other-user', full_name: 'Autre', email: 'autre@x.km', password_hash: 'old-hash' }] })
      .mockResolvedValueOnce({ rows: [] });
    const res = await request(app).put('/api/admin/users/other-user/password').send({ password: 'Newpass1' });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(bcrypt.hash).toHaveBeenCalledWith('Newpass1', 12);
  });
});

describe('DELETE /api/admin/users/:id', () => {
  it('sans authentification → 401', async () => {
    setAuth(null);
    const res = await request(app).delete('/api/admin/users/u1');
    expect(res.status).toBe(401);
  });

  it('admin tente de supprimer son propre compte → 400', async () => {
    const res = await request(app).delete(`/api/admin/users/${ADMIN.id}`);
    expect(res.status).toBe(400);
  });

  it('utilisateur introuvable → 404', async () => {
    db.query.mockResolvedValueOnce({ rows: [] });
    const res = await request(app).delete('/api/admin/users/unknown');
    expect(res.status).toBe(404);
  });

  it('utilisateur avec commandes → soft delete (anonymisation), 200', async () => {
    db.query
      .mockResolvedValueOnce({ rows: [{ id: 'u1', full_name: 'Jean', email: 'jean@x.km', role: 'client' }] })
      .mockResolvedValueOnce({ rows: [{ count: '3' }] })
      .mockResolvedValue({ rows: [] });

    const res = await request(app).delete('/api/admin/users/u1');
    expect(res.status).toBe(200);
    expect(res.body.type).toBe('soft_delete');
  });

  it('historique de scope → soft delete même sans commande, pour préserver l’audit', async () => {
    db.query
      .mockResolvedValueOnce({ rows: [{ id: 'u1', full_name: 'Ibrahim', email: 'i@x.km', role: 'market_operator' }] })
      .mockResolvedValueOnce({ rows: [{ count: '0' }] })
      .mockResolvedValue({ rows: [] });
    marketScopes.hasUserMarketScopeHistory.mockResolvedValueOnce(true);

    const res = await request(app).delete('/api/admin/users/u1');
    expect(res.status).toBe(200);
    expect(res.body.type).toBe('soft_delete');
    expect(res.body.message).toMatch(/historique de droits marché/);
    expect(credentialStore.revokeUserActionTokens).toHaveBeenCalledWith(expect.objectContaining({query:expect.any(Function)}),'u1');
    expect(provisioning.revokeAllOperatorScopes).toHaveBeenCalled();
  });

  it('wallet avec mouvements sans commande → soft delete, ledger jamais supprimé', async () => {
    db.query
      .mockResolvedValueOnce({ rows: [{ id: 'u1', full_name: 'Jean', email: 'jean@x.km', role: 'client' }] })
      .mockResolvedValueOnce({ rows: [{ count: '0' }] })
      .mockResolvedValueOnce({ rows: [{ has_movements: true }] })
      .mockResolvedValue({ rows: [] });

    const res = await request(app).delete('/api/admin/users/u1');
    expect(res.status).toBe(200);
    expect(res.body.type).toBe('soft_delete');
    expect(res.body.message).toMatch(/historique wallet/);
    const sqls = db.query.mock.calls.map((c) => String(c[0]));
    expect(sqls.some((q) => /DELETE FROM wallet/i.test(q))).toBe(false);
  });

  it('utilisateur sans commandes ni historique de scope → hard delete, 200', async () => {
    db.query
      .mockResolvedValueOnce({ rows: [{ id: 'u1', full_name: 'Jean', email: 'jean@x.km', role: 'client' }] })
      .mockResolvedValueOnce({ rows: [{ count: '0' }] })
      .mockResolvedValue({ rows: [] });

    const res = await request(app).delete('/api/admin/users/u1');
    expect(res.status).toBe(200);
    expect(res.body.type).toBe('hard_delete');
    const sqls = db.query.mock.calls.map((c) => String(c[0]));
    expect(sqls.some((q) => /DELETE FROM wallet/i.test(q))).toBe(false);
  });
});

test('le renvoi préparé par un ancien acteur refuse avant de remplacer le lien', async () => {
  setAuth(ADMIN);
  const response = await request(app).post('/api/admin/users/00000000-0000-4000-8000-000000000001/resend-invitation')
    .set('X-Delegation-Actor', 'ancien-admin');
  expect(response.status).toBe(403);
  expect(credentialStore.createActionToken).not.toHaveBeenCalled();
});

describe('lien d’activation remis à la direction', () => {
  const previous = process.env.KOMERCE_ENV;
  const url = '/api/admin/users/00000000-0000-4000-8000-000000000001/resend-invitation';
  afterEach(() => { if (previous === undefined) delete process.env.KOMERCE_ENV; else process.env.KOMERCE_ENV = previous; });
  function pendingUser(required = true) {
    const client = { release: jest.fn(), query: jest.fn(async (sql) => (/FROM users WHERE id/.test(sql)
      ? { rows: [{ id: 'u', email: 'p@example.test', role: 'market_operator', account_activation_required: required }] } : { rows: [] })) };
    db.getClient.mockResolvedValue(client);
  }
  test('staging : lien neuf rendu, aucun e-mail envoyé', async () => {
    setAuth(ADMIN); process.env.KOMERCE_ENV = 'staging'; pendingUser(); invitations.sendCredentialLink.mockClear();
    const res = await request(app).post(url).send({ delivery: 'link' });
    expect(res.status).toBe(200);
    expect(res.body.activation_link).toMatch(/^https:.*#token=a{64}$/);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(invitations.sendCredentialLink).not.toHaveBeenCalled();
  });
  test.each([['production'], [undefined]])('hors staging (%s) : refus avant tout nouveau lien', async (value) => {
    setAuth(ADMIN); if (value) process.env.KOMERCE_ENV = value; else delete process.env.KOMERCE_ENV;
    credentialStore.createActionToken.mockClear();
    const res = await request(app).post(url).send({ delivery: 'link' });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('ACTIVATION_LINK_STAGING_ONLY');
    expect(credentialStore.createActionToken).not.toHaveBeenCalled();
  });
  test('compte déjà activé : refus, et le renvoi ordinaire ne rend jamais le lien', async () => {
    setAuth(ADMIN); process.env.KOMERCE_ENV = 'staging'; pendingUser(false);
    expect((await request(app).post(url).send({ delivery: 'link' })).status).toBe(409);
    pendingUser();
    const res = await request(app).post(url).send({});
    expect(JSON.stringify(res.body)).not.toMatch(/token|activation_link/);
  });
});
