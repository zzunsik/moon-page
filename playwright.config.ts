import { defineConfig, devices } from '@playwright/test';
import { uiPort } from './scripts/ui-port.mjs';

// 스크린샷은 고정한 Linux 이미지 안의 브라우저로만 찍는다. scripts/ui-shots.mjs가 띄우고 주소를 넘긴다.
const linuxBrowser = process.env.UI_SHOTS_WS_ENDPOINT;
// 그림이 그린 순서에 따라 달라지지 않게 한다(docs/testing.md "스크린샷이 늘 같게 그려지는 조건", #99).
const drawingArgs = [
  // 바뀐 곳만 다시 그리면 그 경계에 걸친 둥근 모서리의 색이 처음부터 그린 것과 달라진다.
  '--disable-partial-raster',
  // 위 인자가 브라우저에 닿았는지 screenshots.test.ts가 읽어 볼 수 있게 한다.
  '--enable-automation',
];
const output = `test-results/${linuxBrowser ? 'ui-shots' : 'ui'}`;
const site = `http://localhost:${uiPort()}`;
const vite = (command: string) => `npx vite ${command} --config tests/ui/vite.config.ts`;

export default defineConfig({
  testDir: 'tests/ui',
  outputDir: output,
  // 재시도는 불안정한 시험을 가린다(docs/testing.md).
  retries: 0,
  forbidOnly: true,
  fullyParallel: true,
  reporter: [['list'], ['html', { outputFolder: `${output}-report`, open: 'never' }]],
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
          use: {
            connectOptions: { wsEndpoint: linuxBrowser, exposeNetwork: '<loopback>' },
            launchOptions: { args: drawingArgs },
          },
        },
      ]
    : [{ name: 'screens', testIgnore: 'screenshots.test.ts' }],
  webServer: {
    command: `${vite('build')} && ${vite('preview')}`,
    url: `${site}/app.html`,
    reuseExistingServer: false,
  },
});
