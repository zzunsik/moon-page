import { defineConfig, devices } from '@playwright/test';

// 스크린샷은 고정한 Linux 이미지 안의 브라우저로만 찍는다. scripts/ui-shots.mjs가 띄우고 주소를 넘긴다.
const linuxBrowser = process.env.UI_SHOTS_WS_ENDPOINT;
const output = `test-results/${linuxBrowser ? 'ui-shots' : 'ui'}`;
const site = 'http://localhost:4173';
const vite = (command: string) => `npx vite ${command} --config tests/ui/vite.config.ts`;

export default defineConfig({
  testDir: 'tests/ui',
  outputDir: output,
  // 재시도는 불안정한 시험을 가린다(docs/testing.md).
  retries: 0,
  forbidOnly: true,
  fullyParallel: true,
  reporter: [['list'], ['html', { outputFolder: `${output}-report`, open: 'never' }]],
  // 기준 이미지가 없으면 새로 만들지 않고 실패한다. 만들 때는 npm run ui:update-shots를 쓴다.
  updateSnapshots: 'none',
  snapshotPathTemplate: 'tests/ui/baseline/{arg}{ext}',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: site,
    // 앱 창의 기본 크기(src-tauri/tauri.conf.json)
    viewport: { width: 960, height: 720 },
    trace: 'retain-on-failure',
  },
  projects: linuxBrowser
    ? [
        {
          name: 'shots',
          testMatch: 'screenshots.test.ts',
          use: { connectOptions: { wsEndpoint: linuxBrowser, exposeNetwork: '<loopback>' } },
        },
      ]
    : [{ name: 'screens', testIgnore: 'screenshots.test.ts' }],
  webServer: {
    command: `${vite('build')} && ${vite('preview')}`,
    url: `${site}/app.html`,
    reuseExistingServer: false,
  },
});
