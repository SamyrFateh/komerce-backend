'use strict';

/** @test-kind unit @test-runner jest @test-requires none */

const express = require('express');
const request = require('supertest');
const { accept, detect } = require('../../middleware/product-video-upload');

const app = express();
app.post('/video', accept, (req, res) => res.json({ type: req.file.detectedMimeType }));
const box = brand => Buffer.from(`0000ftyp${brand}0000`);
const webm = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.from('0000webm0000')]);

test('le type est lu dans le fichier, jamais dans son nom', () => {
  expect(detect(box('isom'))).toBe('video/mp4');
  expect(detect(box('qt  '))).toBe('video/quicktime');
  expect(detect(webm)).toBe('video/webm');
  expect(detect(Buffer.from('<script>alert(1)</script>'))).toBeNull();
  expect(detect(Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.from('0000matroska')]))).toBeNull();
  expect(detect(Buffer.alloc(3))).toBeNull();
  expect(detect(undefined)).toBeNull();
});

test('accepte une vraie vidéo et refuse un faux fichier ou un envoi vide', async () => {
  const ok = await request(app).post('/video').attach('video', box('isom'), 'demo.mp4');
  expect(ok.body).toEqual({ type: 'video/mp4' });
  const fake = await request(app).post('/video').attach('video', Buffer.from('pas une vidéo du tout'), 'demo.mp4');
  expect(fake.status).toBe(422);
  expect((await request(app).post('/video')).status).toBe(422);
  expect((await request(app).post('/video').attach('autre', box('isom'), 'demo.mp4')).status).toBe(400);
});

test('refuse une vidéo de plus de 40 Mo', async () => {
  const big = Buffer.concat([box('isom'), Buffer.alloc(40 * 1024 * 1024)]);
  const res = await request(app).post('/video').attach('video', big, 'demo.mp4');
  expect(res.status).toBe(413);
  expect(res.body.error).toContain('40 Mo');
});
