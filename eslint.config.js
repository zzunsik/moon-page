import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import svelte from 'eslint-plugin-svelte';
import globals from 'globals';
import ts from 'typescript-eslint';
import svelteConfig from './svelte.config.js';

// 네트워크는 Rust의 update.rs만 쓴다(docs/architecture.md 7.5절).
const noNetwork = '웹뷰는 네트워크를 쓰지 않습니다.';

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
    files: ['src/**'],
    rules: {
      'no-restricted-globals': [
        'error',
        {
          globals: [
            'fetch',
            'XMLHttpRequest',
            'WebSocket',
            'WebSocketStream',
            'WebTransport',
            'EventSource',
            'RTCPeerConnection',
          ].map((name) => ({ name, message: noNetwork })),
          // window.fetch, globalThis.fetch, self.fetch도 막는다.
          checkGlobalObject: true,
        },
      ],
      'no-restricted-properties': ['error', { property: 'sendBeacon', message: noNetwork }],
    },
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
