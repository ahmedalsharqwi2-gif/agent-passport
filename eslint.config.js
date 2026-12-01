import js from '@eslint/js';
import globals from 'globals';
export default [
  js.configs.recommended,
  { ignores: ['site/runtime/**', 'site/vendor/**', 'node_modules/**', 'dist/**'] },
  { files: ['site/**/*.js', 'functions/**', 'services/**'], languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: { ...globals.browser } } },
  { files: ['tests/**', 'scripts/**'], languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: { ...globals.node, ...globals.browser, axe: 'readonly' } } },
];
