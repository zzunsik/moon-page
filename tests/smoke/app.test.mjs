// 실제 앱 연기 시험. 실행: npm run test:smoke
// 문구를 src/lib/strings/ko.ts에서 가져와 목이 아닌 화면이 실제로 뜨는지 본다.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { By, until } from 'selenium-webdriver';
import { text } from '../../src/lib/strings/ko.ts';
import { launchApp } from './launch.mjs';

const cargo = readFileSync(new URL('../../Cargo.toml', import.meta.url), 'utf8');
const version = /^version = "([^"]+)"/m.exec(cargo)[1];

describe('실제 앱', () => {
  let app;
  before(async () => {
    app = await launchApp();
  });
  after(() => app?.close());

  test('시작 화면이 뜬다', async () => {
    const heading = await app.driver.wait(until.elementLocated(By.css('h1')), 15_000);
    assert.equal(await heading.getText(), text('app.name'));
  });

  test('IPC로 받은 버전이 Cargo.toml의 버전과 같다', async () => {
    const line = await app.driver.findElement(By.css('.version'));
    await app.driver.wait(
      until.elementTextIs(line, text('start.version.ready', { version })),
      15_000,
    );
  });

  test('묶은 글꼴을 웹뷰가 불러온다', async () => {
    const loaded = await app.driver.executeAsyncScript(`
      const done = arguments[arguments.length - 1];
      Promise.all(['MaruBuri', 'Pretendard'].map((name) => document.fonts.load('16px ' + name, '가')))
        .then((fonts) => done(fonts.map(([font]) => font?.status ?? '없음')), (e) => done(String(e)));
    `);
    assert.deepEqual(loaded, ['loaded', 'loaded']);
  });
});

/** Tauri의 app_local_data_dir. */
function dataDir() {
  const base =
    process.platform === 'win32'
      ? process.env.LOCALAPPDATA
      : (process.env.XDG_DATA_HOME ?? join(homedir(), '.local/share'));
  return join(base, 'io.github.zzunsik.moonpage');
}

describe('지난 실행이 비정상 종료된 실제 앱', () => {
  let app;
  before(async () => {
    mkdirSync(dataDir(), { recursive: true });
    writeFileSync(join(dataDir(), 'running'), '');
    app = await launchApp();
  });
  after(() => app?.close());

  test('다시 켜면 띠로 알린다', async () => {
    const band = await app.driver.wait(until.elementLocated(By.css('.band')), 15_000);
    assert.match(await band.getText(), new RegExp(text('recovered.title')));
  });

  // 쓰던 클립보드를 덮고 브라우저를 열므로 CI에서만 돈다.
  if (process.env.CI) {
    test('문제 보고서를 클립보드에 넣는다', async () => {
      const band = await app.driver.findElement(By.css('.band'));
      await band.findElement(By.xpath(`.//button[contains(., '${text('report.copy')}')]`)).click();
      await app.driver.wait(
        until.elementTextContains(band, text('report.copied')),
        15_000,
        '복사했다는 결과가 나오지 않았다',
      );

      const { stdout } = spawnSync(
        'powershell',
        [
          '-NoProfile',
          '-Command',
          '[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-Clipboard -Raw',
        ],
        { encoding: 'utf8' },
      );
      const report = stdout.replaceAll('\r\n', '\n');
      assert.match(report, new RegExp(`^- 앱 버전: ${version}$`, 'm'));
      assert.match(report, /^- OS와 버전: Windows \d+\.\d+\.\d+$/m);
      assert.match(report, /^- 웹뷰 버전: \d+(\.\d+)+$/m);
      assert.match(report, new RegExp(`INFO moon_page_lib 시작 ${version}\\n\`\`\``));
    });
  }
});
