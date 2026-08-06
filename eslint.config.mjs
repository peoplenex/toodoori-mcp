import { defineConfig } from 'eslint/config';
import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';

// toodoori-server의 설정을 따라간다(같은 사람이 오가며 고치는 코드라 규칙이 갈리면 손해).
export default defineConfig([
  {
    ignores: ['**/*.js', '**/*.mjs', '**/*.cjs', 'dist/**', 'node_modules/**'],
  },

  eslint.configs.recommended,
  ...tseslint.configs.recommended,

  {
    files: ['**/*.ts'],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: { ecmaVersion: 'latest', sourceType: 'module' },
    },
    plugins: { '@typescript-eslint': tseslint.plugin },
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      // stdout은 MCP 프로토콜 전용이라 로그는 stderr로만 나가야 한다.
      'no-console': ['error', { allow: ['error'] }],
    },
  },
]);
