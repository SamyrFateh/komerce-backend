/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const mockLog = { warn: jest.fn(), error: jest.fn() };
jest.mock('../../utils/logger', () => ({ child: () => mockLog }));
const { applyBundle, readStorefront, sendStorefront } = require('../../bootstrap/storefront-bundle');
const { build } = require('../../public/boutique/scripts/build-storefront');

const BOUTIQUE = path.join(__dirname, '../../public/boutique');
const PAGE = '<link href="/boutique/css/a.css?v=2"><script src="/boutique/js/main.js?v=3"></script><script src="/boutique/js/autre.js?v=1"></script>';
const response = () => { const res = { setHeader: jest.fn() }; res.send = jest.fn(() => res); res.status = jest.fn(() => res); return res; };

describe('fichiers regroupés de la boutique', () => {
  let dir;
  const write = (name, content) => { fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true }); fs.writeFileSync(path.join(dir, name), content); };
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boutique-')); jest.clearAllMocks(); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('remplace les seuls fichiers construits', () => {
    expect(applyBundle(PAGE, { '/boutique/js/main.js': '/boutique/build/dist/main-1.js' }))
      .toBe(PAGE.replace('/boutique/js/main.js?v=3', '/boutique/build/dist/main-1.js'));
  });

  test('build absent, illisible ou incomplet : la page garde ses fichiers d’origine', async () => {
    write('index.html', PAGE);
    expect(await readStorefront(dir)).toBe(PAGE);
    expect(mockLog.warn).not.toHaveBeenCalled();
    for (const manifest of ['{', JSON.stringify({ files: { '/boutique/js/main.js': '/boutique/build/dist/main-1.js' } })]) {
      const other = path.join(dir, `m${manifest.length}`);
      fs.mkdirSync(path.join(other, 'build', 'dist'), { recursive: true });
      fs.writeFileSync(path.join(other, 'index.html'), PAGE);
      fs.writeFileSync(path.join(other, 'build', 'dist', 'manifest.json'), manifest);
      expect(await readStorefront(other)).toBe(PAGE);
    }
    expect(mockLog.warn).toHaveBeenCalledTimes(2);
  });

  test('page envoyée sans cache ; 503 si elle manque', async () => {
    write('index.html', PAGE);
    let res = response();
    await sendStorefront(res, dir);
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-cache');
    expect(res.send).toHaveBeenCalledWith(PAGE);
    res = response();
    await sendStorefront(res, path.join(dir, 'absent'));
    expect(res.status).toHaveBeenCalledWith(503);
  });

  test('le vrai build couvre tous les scripts et styles de la page, sauf ceux du serveur et du service worker', async () => {
    const out = path.join(dir, 'build');
    const files = await build({ out });
    for (const url of Object.values(files)) expect(fs.statSync(path.join(out, path.basename(url))).size).toBeGreaterThan(50);
    const page = fs.readFileSync(path.join(BOUTIQUE, 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    const left = [...applyBundle(page, files).matchAll(/\s(?:src|href)="(\/boutique\/(?:js|css)\/[^"?]+)/g)].map(match => match[1]);
    expect([...new Set(left)].sort()).toEqual(['/boutique/js/b-service-worker-refresh.js', '/boutique/js/market-registry.js']);
  });
});
