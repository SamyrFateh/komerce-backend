/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Protects the frozen V44 mockup and its documented reference hash.
 */
'use strict';

const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

test('V44 mockup matches the frozen SHA-256', () => {
  const directory = join(__dirname, '../../docs/recette/v44');
  const expected = 'ac91ee2ef3d5a52be4e675ecba1166be705b5582c218a6cd67572dd88088e6cc';
  const mockup = readFileSync(join(directory, 'Komerce_V44_maquette.html'));
  const readme = readFileSync(join(directory, 'README.md'), 'utf8');

  expect(createHash('sha256').update(mockup).digest('hex')).toBe(expected);
  expect(readme.split('\n')).toContain('- SHA-256 V44 gelée `' + expected + '`');
});
