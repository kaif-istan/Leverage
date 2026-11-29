import type { Config } from 'jest'

const config: Config = {
  moduleFileExtensions: ['js', 'json', 'ts'],
  rootDir: 'src',
  testRegex: '.*\\.spec\\.ts$',
  transform: {
    '^.+\\.(t|j)s$': 'ts-jest',
  },
  // Everything with logic is measured. Excluded: bootstrap (main.ts), Nest module
  // wiring (*.module.ts), env config factories, the Drizzle schema declaration,
  // standalone DB scripts and migrations, and test helpers.
  collectCoverageFrom: [
    '**/*.(t|j)s',
    '!main.ts',
    '!**/*.module.ts',
    '!config/**',
    '!database/schema.ts',
    '!database/migrate.ts',
    '!database/seed.ts',
    '!database/migrations/**',
    '!test-utils/**',
    '!**/*.spec.ts',
    '!**/*.d.ts',
  ],
  coverageDirectory: '../coverage',
  testEnvironment: 'node',
  moduleNameMapper: {
    '^@job-hunter/shared$': '<rootDir>/../../../packages/shared/src/index.ts',
  },
  coverageThreshold: {
    // Every measured file must be fully covered. Add tests with every change.
    global: {
      statements: 100,
      branches: 100,
      functions: 100,
      lines: 100,
    },
  },
}

export default config
