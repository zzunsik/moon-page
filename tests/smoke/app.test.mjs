// 실제 앱 연기 시험. 실행: npm run test:smoke
// 문구를 src/lib/strings/ko.ts에서 가져와 목이 아닌 화면이 실제로 뜨는지 본다.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, afterEach, before, describe, test } from 'node:test';
import { By, until } from 'selenium-webdriver';
import { text } from '../../src/lib/strings/ko.ts';
import { launchApp, makeDataDir, removeDataDir } from './launch.mjs';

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

describe('지난 실행이 비정상 종료된 실제 앱', () => {
  let dataDir;
  let app;
  before(async () => {
    dataDir = makeDataDir();
    writeFileSync(join(dataDir, 'running'), '');
    app = await launchApp(dataDir);
  });
  after(async () => {
    await app?.close();
    removeDataDir(dataDir);
  });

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

/** 웹뷰에서 명령을 부르고 `{ value }`나 `{ error }`를 받는다. */
function invoke(driver, command, args = {}) {
  return driver.executeAsyncScript(
    `
      const [command, args, done] = arguments;
      window.__TAURI_INTERNALS__.invoke(command, args)
        .then((value) => done({ value }), (error) => done({ error }));
    `,
    command,
    args,
  );
}

describe('실제 앱의 저장소', () => {
  let dataDir;
  let app;
  before(() => {
    dataDir = makeDataDir();
  });
  after(() => removeDataDir(dataDir));
  afterEach(() => app?.close());

  const copies = () => {
    const dir = join(dataDir, 'backups');
    return existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith('.db')) : [];
  };

  test('빈 데이터 폴더에서 저장소와 하루 사본을 만든다', async () => {
    app = await launchApp(dataDir);
    const { value } = await invoke(app.driver, 'settings_set', { patch: { 'typo.size': 22 } });
    assert.equal(value?.['typo.size'], 22);

    await app.driver.wait(() => copies().length > 0, 15_000, '하루 사본이 생기지 않았다');
    assert.match(copies().join(), /^library-daily-\d{4}-\d{2}-\d{2}\.db$/);
    for (const name of ['library.db', 'cache.db', 'running']) {
      assert.ok(existsSync(join(dataDir, name)), `${name}이 없다`);
    }
  });

  test('다시 켜면 저장한 설정이 그대로다', async () => {
    app = await launchApp(dataDir);
    const { value } = await invoke(app.driver, 'settings_get');
    assert.equal(value?.['typo.size'], 22);
    assert.equal(value?.['typo.max_line'], 38, '바꾸지 않은 설정은 기본값이다');
  });
});

describe('업데이트 확인을 묻는 실제 앱', () => {
  let dataDir;
  let app;
  before(() => {
    dataDir = makeDataDir();
  });
  after(() => removeDataDir(dataDir));
  afterEach(() => app?.close());

  const question = By.xpath(`//p[text()='${text('update.ask.title')}']`);

  // 켜기는 누르지 않는다. 실제 GitHub에 요청한다.
  test('첫 실행에 묻고, 끄기를 고르면 저장한다', async () => {
    app = await launchApp(dataDir);
    const asked = await app.driver.wait(until.elementLocated(question), 15_000);
    const unanswered = await invoke(app.driver, 'app_update_check_now');
    assert.deepEqual(unanswered, { value: { type: 'off' } }, '답하기 전에 확인했다');

    await app.driver.findElement(By.xpath(`//button[.='${text('update.ask.no')}']`)).click();
    await app.driver.wait(until.stalenessOf(asked), 15_000, '답했는데 질문이 남았다');
    const { value } = await invoke(app.driver, 'settings_get');
    assert.equal(value?.['update.enabled'], false);
  });

  test('다시 켜면 묻지 않고 꺼진 채로 있다', async () => {
    app = await launchApp(dataDir);
    await app.driver.wait(until.elementLocated(By.css('h1')), 15_000);
    const off = await invoke(app.driver, 'app_update_check_now');
    assert.deepEqual(off, { value: { type: 'off' } });
    // 질문은 저장소를 연 직후에 온다. 앞의 명령이 끝났으면 이미 열렸으므로 조금만 더 기다린다.
    await app.driver.sleep(2_000);
    assert.deepEqual(await app.driver.findElements(question), []);
  });
});

describe('더 새 스키마의 DB로 켠 실제 앱', () => {
  let dataDir;
  let app;
  before(async () => {
    dataDir = makeDataDir();
    const db = new DatabaseSync(join(dataDir, 'library.db'));
    db.exec('PRAGMA user_version = 99');
    db.close();
  });
  after(async () => {
    await app?.close();
    removeDataDir(dataDir);
  });

  test('화면은 뜨고 웹뷰가 db_newer를 받는다', async () => {
    const before = readFileSync(join(dataDir, 'library.db'));
    app = await launchApp(dataDir);
    const heading = await app.driver.wait(until.elementLocated(By.css('h1')), 15_000);
    assert.equal(await heading.getText(), text('app.name'));

    const { error } = await invoke(app.driver, 'settings_get');
    assert.deepEqual(error, { code: 'db_newer', retry: false });
    assert.deepEqual(readFileSync(join(dataDir, 'library.db')), before, 'DB를 건드렸다');
  });
});
