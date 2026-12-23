'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const { mountStagingAdminTools } = require('../../public/js/golden-recipe-staging-tools');
test('missing configuration group cannot trigger network or DOM access', async () => {
  const doc = { createElement: jest.fn() };
  await expect(mountStagingAdminTools(doc, null)).resolves.toBe(false);
  expect(doc.createElement).not.toHaveBeenCalled();
});
