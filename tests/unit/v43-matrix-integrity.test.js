/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Protects the V43 proof matrix from truncation and lost gesture identifiers.
 */
'use strict';

const fs = require('fs');
const path = require('path');

describe('V43 R1 proof matrix integrity', () => {
  test('retains the complete 422-gesture inventory and contains no truncation artefact', () => {
    const file = path.join(__dirname, '../../docs/recette/v43-r1/MATRICE_PREUVE.md');
    const matrix = fs.readFileSync(file, 'utf8');
    const ids = [...matrix.matchAll(/^\| (G\d{4}) \|/gm)].map((match) => match[1]);
    const expected = Array.from({ length: 422 }, (_, index) => `G${String(index + 1).padStart(4, '0')}`);

    expect(matrix).not.toMatch(/Warning: truncated output|original token count|truncated output/i);
    expect(ids).toHaveLength(422);
    expect(new Set(ids).size).toBe(422);
    expect(ids).toEqual(expected);
  });
});
