/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */

'use strict';

const { buildHelmetOptions } = require('../../bootstrap/security');

test('CSP autorise uniquement l’hôte Google utilisé par la carte relais embarquée', () => {
  const frameSrc = buildHelmetOptions().contentSecurityPolicy.directives.frameSrc;
  expect(frameSrc).toContain('https://www.google.com');
  expect(frameSrc).not.toContain('https:');
  expect(frameSrc).not.toContain('*');
});

test('les vidéos ne se lisent que depuis le site, le stockage Komerce et les hôtes fournisseurs prouvés', () => {
  const { buildHelmetOptions } = require('../../bootstrap/security');
  expect(buildHelmetOptions().contentSecurityPolicy.directives.mediaSrc).toEqual(["'self'", 'https://ik.imagekit.io', 'https://video.aliexpress-media.com']);
});
