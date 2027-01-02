import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig, type Plugin } from 'vite';
import { uiPort } from '../../scripts/ui-port.mjs';

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

// 배포 CSP를 그대로 붙인다. 개발 서버의 devCsp는 'unsafe-inline'을 허용해 위반을 가린다(docs/architecture.md 7.3절).
const { csp } = JSON.parse(readFileSync(path('../../src-tauri/tauri.conf.json'), 'utf8')).app
  .security as { csp: Record<string, string> };

/** Edge는 페이지마다 아이콘을 찾는다. 없으면 콘솔 오류가 되어 시험이 모두 실패하므로 빈 답을 준다(#185). */
const noIcon: Plugin = {
  name: 'no-icon',
  configurePreviewServer({ middlewares }) {
    middlewares.use('/favicon.ico', (_, response) => {
      response.statusCode = 204;
      response.end();
    });
  },
};

/**
 * 새로워진 점의 글을 지어낸 것으로 바꾼다. 실제 CHANGELOG.md를 쓰면 릴리스할 때마다 기준 이미지가 달라진다(#289).
 * 실제 글은 src/lib/release-notes.test.ts와 연기 시험이 본다.
 */
const madeUpChangelog: Plugin = {
  name: 'made-up-changelog',
  enforce: 'pre',
  load(id) {
    if (!id.endsWith('/CHANGELOG.md?raw')) return null;
    return `export default ${JSON.stringify(readFileSync(path('./pages/changelog.md'), 'utf8'))};`;
  },
};

/** 화면 시험용 페이지를 앱과 같은 설정으로 빌드해 보여 준다. 앱 빌드(dist/)와 섞이지 않는다. */
export default defineConfig({
  root: path('./pages'),
  publicDir: path('../../public'),
  plugins: [svelte({ configFile: path('../../svelte.config.js') }), noIcon, madeUpChangelog],
  build: {
    target: 'chrome120',
    outDir: path('../../dist-ui'),
    emptyOutDir: true,
    rollupOptions: {
      input: ['app', 'components', 'csp', 'tab-start'].map((name) => path(`./pages/${name}.html`)),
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
