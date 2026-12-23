/// <reference types="vitest/config" />
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { svelteTesting } from '@testing-library/svelte/vite';
import { defineConfig } from 'vite';

// Tauri 개발 모드용 설정: https://v2.tauri.app/start/frontend/vite/
export default defineConfig({
  plugins: [svelte(), svelteTesting()],
  // Rust 오류가 가려지지 않게 화면을 지우지 않는다.
  clearScreen: false,
  server: {
    // tauri.conf.json의 devUrl과 같은 포트. 포트가 차 있으면 실패한다.
    port: 1420,
    strictPort: true,
    host: 'localhost',
    watch: {
      ignored: ['**/src-tauri/**', '**/target/**'],
    },
  },
  envPrefix: ['VITE_', 'TAURI_ENV_*'],
  // 정하지 않았을 때도 값을 적어 두어야 계측 코드(src/lib/perf.ts)가 묶을 때 빠진다.
  define: { 'import.meta.env.VITE_PERF': JSON.stringify(process.env.VITE_PERF ?? '') },
  build: {
    // WebView2(Chromium) 기준
    target: 'chrome120',
    sourcemap: false,
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/vitest-setup.ts'],
    include: ['src/**/*.test.ts'],
    // CI에서는 실제로 돈 테스트 수를 세려고 JUnit도 쓴다(.github/workflows/ci.yml "테스트 수").
    reporters: process.env.CI ? ['default', 'junit'] : ['default'],
    outputFile: { junit: './test-results/vitest-junit.xml' },
  },
});
