'use strict';

const fs = require('fs');
const path = require('path');

describe('shared chantier status registry integrity', () => {
  test('starts at its title and contains no captured truncation diagnostics', () => {
    const file = path.join(__dirname, '../../docs/chantier/STATUS.md');
    const status = fs.readFileSync(file, 'utf8');

    expect(status.startsWith('# STATUS — registre commun des chantiers Komerce')).toBe(true);
    expect(status).not.toMatch(/Warning: truncated output|Total output lines:|original token count/i);
  });
});
