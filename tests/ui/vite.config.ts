import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';
import { uiPort } from '../../scripts/ui-port.mjs';

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

// 배포 CSP를 그대로 붙인다. 개발 서버의 devCsp는 'unsafe-inline'을 허용해 위반을 가린다(docs/architecture.md 7.3절).
const { csp } = JSON.parse(readFileSync(path('../../src-tauri/tauri.conf.json'), 'utf8')).app
  .security as { csp: Record<string, string> };

/** 화면 시험용 페이지를 앱과 같은 설정으로 빌드해 보여 준다. 앱 빌드(dist/)와 섞이지 않는다. */
export default defineConfig({
  root: path('./pages'),
  publicDir: path('../../public'),
  plugins: [svelte({ configFile: path('../../svelte.config.js') })],
  build: {
    target: 'chrome120',
    outDir: path('../../dist-ui'),
    emptyOutDir: true,
    rollupOptions: {
      input: ['app', 'components', 'csp'].map((name) => path(`./pages/${name}.html`)),
    },
  },
  preview: {
    port: uiPort(),
    strictPort: true,
    host: 'localhost',
    headers: {
      'Content-Security-Policy': Object.entries(csp)
        .map(([name, value]) => `${name} ${value}`)
        .join('; '),
    },
  },
});
