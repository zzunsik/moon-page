import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import svelte from 'eslint-plugin-svelte';
import globals from 'globals';
import ts from 'typescript-eslint';
import svelteConfig from './svelte.config.js';

export default ts.config(
  {
    ignores: [
      'dist/',
      'dist-ui/',
      'node_modules/',
      'target/',
      'src-tauri/target/',
      'src-tauri/gen/',
      'coverage/',
      'test-results/',
    ],
  },
  js.configs.recommended,
  ...ts.configs.recommended,
  ...svelte.configs.recommended,
  prettier,
  ...svelte.configs.prettier,
  {
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
    },
  },
  {
    files: ['**/*.svelte', '**/*.svelte.ts', '**/*.svelte.js'],
    languageOptions: {
      parserOptions: {
        projectService: true,
        extraFileExtensions: ['.svelte'],
        parser: ts.parser,
        svelteConfig,
      },
    },
  },
  {
    // 본문은 믿을 수 없는 입력이라 텍스트 노드로만 넣는다(docs/architecture.md 2.4절, 7.1절).
    files: ['**/*.svelte'],
    rules: { 'svelte/no-at-html-tags': 'error' },
  },
  {
    // 명령 이름을 한 파일에 모아 Rust 시험이 build.rs 목록과 맞대게 한다(docs/architecture.md 2.4절, 3.2절).
    files: ['src/**'],
    ignores: ['src/lib/ipc/commands.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@tauri-apps/api/core',
              message: 'src/lib/ipc/commands.ts의 함수를 쓰세요.',
            },
            {
              name: '@tauri-apps/api',
              importNames: ['core'],
              message: 'src/lib/ipc/commands.ts의 함수를 쓰세요.',
            },
          ],
        },
      ],
    },
  },
);
