import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import importSort from 'eslint-plugin-simple-import-sort';
import globals from 'globals';
import tseslint from 'typescript-eslint';

import explicitInject from './eslint-rules/explicit-inject.js';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/coverage/**',
      '**/playwright-report/**',
      '**/test-results/**',
      '.github/**',
      '.agents/**',
      'data/**',
    ],
  },
  js.configs.recommended,
  tseslint.configs.recommended,
  // Plain JavaScript files in this repository all run on Node: config files, lint rules, scripts.
  {
    files: ['**/*.{js,mjs,cjs}'],
    languageOptions: { globals: globals.node },
  },
  {
    plugins: {
      'simple-import-sort': importSort,
      ros: { rules: { 'explicit-inject': explicitInject } },
    },
    rules: {
      // Money, tax and order state flow through every layer; `any` would break that chain silently.
      '@typescript-eslint/no-explicit-any': 'error',
      'simple-import-sort/imports': 'error',
      'simple-import-sort/exports': 'error',
    },
  },
  {
    files: ['apps/api/src/**/*.ts', 'apps/api/test/**/*.ts'],
    rules: {
      'ros/explicit-inject': 'error',
    },
  },
  // React code: the rules of hooks catch bugs that only appear as stale UI at runtime.
  {
    files: ['apps/web/src/**/*.{ts,tsx}', 'packages/ui/src/**/*.{ts,tsx}'],
    ...reactHooks.configs.flat.recommended,
  },
);
