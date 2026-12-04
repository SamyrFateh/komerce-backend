/** @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../../public/dashboards/v43/b5-legacy-frame.js'), 'utf8');

test.each([false, true])('les assets sont séquentiels, isolés et nettoyés en cas de refus (%s)', async fail => {
  const events = [];
  const root = { before: jest.fn() };
  let height = 220;
  let resize;
  const disconnect = jest.fn();
  const doc = {
    documentElement: {},
    createElement: tag => ({ tag }),
    head: { append: element => {
      events.push(element.href || element.src);
      if (fail && element.src) element.onerror();
      else element.onload();
    } },
    body: { append: jest.fn(), style: {}, getBoundingClientRect: () => ({ height }) },
  };
  const frame = {
    contentDocument: doc, contentWindow: { document: doc, addEventListener: jest.fn(), ResizeObserver: function (callback) { resize = callback; this.observe = jest.fn(); this.disconnect = disconnect; } }, style: {},
    isConnected: true, remove: jest.fn(),
  };
  const window = {};
  vm.runInNewContext(source, { window, document: { createElement: () => frame } });
  expect(events).toEqual([]);
  const opening = window.V43B5LegacyFrame(root, 'Actions', ['market-team'], ['admin-context', 'market-team']);
  if (fail) {
    await expect(opening).rejects.toThrow('Action historique indisponible');
    expect(frame.remove).toHaveBeenCalledTimes(1);
    expect(doc.body.append).not.toHaveBeenCalled();
  } else {
    await expect(opening).resolves.toBe(frame.contentWindow);
    expect(events.slice(-3)).toEqual([
      '/dashboards/canonical/css/market-team.css',
      '/dashboards/canonical/js/admin-context.js',
      '/dashboards/canonical/js/market-team.js',
    ]);
    expect(doc.body.append).toHaveBeenCalledWith(root);
    expect(events).toContain('/dashboards/canonical/css/tokens.css');
    expect(events).toContain('/dashboards/canonical/css/base.css');
    expect(frame.style.height).toBe('220px');
    height = 740;
    resize();
    expect(frame.style.height).toBe('740px');
    height = 180;
    resize();
    expect(frame.style.height).toBe('180px');
  }
});
