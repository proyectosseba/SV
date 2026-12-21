module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  moduleNameMapper: {
    '^@sv/domain$': '<rootDir>/../domain/src',
    '^@sv/shared$': '<rootDir>/../shared/src'
  },
  testMatch: ['**/tests/**/*.spec.ts']
};
