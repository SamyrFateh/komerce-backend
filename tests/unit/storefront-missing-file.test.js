'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */

const express = require('express');
const request = require('supertest');
const { mountHtmlRoutes } = require('../../bootstrap/html-routes');

describe('fichier absent de la boutique', () => {
  const app = express();
  mountHtmlRoutes(app, require('path').join(__dirname, '../..'));

  it.each(['/uploads/products/perdue.jpg', '/sitemap.xml'])('%s répond 404, jamais la boutique', async (url) => {
    const res = await request(app).get(url);
    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toContain('text/plain');
  });

  it('garde la boutique pour une page sans extension', async () => {
    const res = await request(app).get('/une-page');
    expect(res.status).toBe(200);
    expect(res.text).toContain('k-grid');
  });
});
