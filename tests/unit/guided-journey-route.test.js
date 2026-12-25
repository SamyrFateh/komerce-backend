/** @test-kind unit @test-runner jest @test-requires none */
'use strict';

const express = require('express');
const request = require('supertest');

jest.mock('../../db', () => ({}));
jest.mock('../../middleware/auth', () => ({
  authenticate: (req, _res, next) => { req.user = { id: 7, role: req.get('x-role') }; next(); },
  requireRole: roles => (req, res, next) => (roles.includes(req.user.role) ? next() : res.status(403).end()),
}));
jest.mock('../../services/guided-journey-facts-service', () => ({ readGuidedJourney: jest.fn() }));

const { readGuidedJourney } = require('../../services/guided-journey-facts-service');
const app = express().use('/api/guided-journey', require('../../routes/guided-journey'));
const get = role => request(app).get('/api/guided-journey/orders/R1').set('x-role', role);

beforeEach(() => readGuidedJourney.mockReset());

test('réponse privée non mise en cache pour un rôle autorisé', async () => {
  readGuidedJourney.mockResolvedValue({ steps: [] });
  const res = await get('agent_hub');
  expect(res.status).toBe(200);
  expect(res.headers['cache-control']).toBe('private, no-store');
  expect(readGuidedJourney).toHaveBeenCalledWith(expect.anything(), { actor: { id: 7, role: 'agent_hub' }, reference: 'R1' });
});

test('refus « introuvable » sans divulgation ; rôle client refusé avant toute lecture', async () => {
  readGuidedJourney.mockRejectedValue(Object.assign(new Error('introuvable'), { status: 404, code: 'NOT_FOUND' }));
  expect((await get('admin')).body).toEqual({ error: 'introuvable', code: 'NOT_FOUND' });
  readGuidedJourney.mockClear();
  expect((await get('client')).status).toBe(403);
  expect(readGuidedJourney).not.toHaveBeenCalled();
});
