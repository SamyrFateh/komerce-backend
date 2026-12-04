/** @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const { installChild } = require('../../scripts/v43-front/sourcing-legacy-panel');

test('le cadre Sourcing charge ses styles et suit la hauteur du contenu', async () => {
  const assets = [];
  let height = 300;
  let resize;
  const frame = {
    style: {},
    closest: () => ({}),
    getAttribute: () => 'sourcing',
  };
  const doc = {
    body: { getBoundingClientRect: () => ({ height }) },
    createElement: () => ({}),
    head: { appendChild(element) { assets.push(element.href || element.src); element.onload(); } },
  };
  const location = { origin: 'https://komerce.test' };
  const win = {
    location, parent: { location }, frameElement: frame, addEventListener: jest.fn(),
    ResizeObserver: function (callback) { resize = callback; this.observe = jest.fn(); },
  };
  await expect(installChild(win, doc)).resolves.toBe(true);
  expect(assets.slice(0, 3)).toEqual([
    '/dashboards/canonical/css/tokens.css',
    '/dashboards/canonical/css/base.css',
    '/dashboards/canonical/css/operations-workspace.css',
  ]);
  expect(frame.style.height).toBe('300px');
  height = 900;
  resize();
  expect(frame.style.height).toBe('900px');
});
