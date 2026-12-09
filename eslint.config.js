import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist', 'node_modules', 'test-results', 'playwright-report', 'scripts', 'ios', 'android', '.ios-build'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.{ts,tsx}', 'e2e/**/*.ts'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      '@typescript-eslint/no-non-null-assertion': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  {
    // QA-09: the engine is a library. It may use the shared constants, types and utilities and the pure plan-building
    // code, and nothing from the interface. (The regional engine still reads the map loader's types; that goes in REG-01.)
    files: ['src/engine/**/*.ts', 'src/utils/**/*.ts', 'src/model/**/*.ts', 'src/analysis/**/*.ts', 'src/uq/**/*.ts'],
    ignores: ['src/engine/disaster/**', 'src/**/__tests__/**'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [{
          group: ['react', 'react-dom', 'react-router-dom', 'zustand', '**/components/**', '**/results/**', '**/report/**', '**/scan/**', '**/map/**', '**/ai/**', '**/diagnostics/**', '**/simulation/**', '**/persistence/**', '**/store', '**/settings', '**/marking/**'],
          message: 'The engine, utilities and file-format code must not depend on the interface (QA-09).',
        }],
      }],
    },
  },
);
