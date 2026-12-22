module.exports = {
  testEnvironment: 'jsdom',
  testMatch: ['**/tests/unit/**/*.test.js'],
  transform: {
    '\\.js$': ['babel-jest', {
      presets: [['@babel/preset-env', { targets: { node: 'current' } }]],
    }],
  },
  transformIgnorePatterns: ['/node_modules/'],
  // Le navigateur accepte le cache-buster ESM ; Jest charge le même fichier canonique.
  moduleNameMapper: {
    '^\\./b-notifications\\.js\\?v=\\d+$': '<rootDir>/js/b-notifications.js',
  },
  setupFiles: ['./tests/unit/setup.js'],
  collectCoverageFrom: [
    'js/**/*.js',
    '!js/dist/**',
    '!js/**/*.test.js',
    '!js/**/__tests__/**',
  ],
  coveragePathIgnorePatterns: [
    '/js/dist/',
    '\\.test\\.js$',
  ],
  coverageReporters: ['text-summary', 'json-summary', 'lcov'],
  clearMocks: true,
  restoreMocks: true,
};
