// 실제 앱 연기 시험. 실행: npm run test:smoke
// 문구를 src/lib/strings/ko.ts에서 가져와 목이 아닌 화면이 실제로 뜨는지 본다.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, afterEach, before, describe, test } from 'node:test';
import { compileFunction, createContext } from 'node:vm';
import { By, until, WebDriver } from 'selenium-webdriver';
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

/** 웹뷰가 앱 페이지를 열어 명령을 부를 수 있을 때까지 기다린다. 앱을 띄운 직후에는 빈 페이지일 수 있다. */
async function waitForInvoke(driver, timeout = 15_000) {
  let url;
  await driver.wait(
    async () => {
      const page = await driver.executeScript(
        'return { url: location.href, ready: Boolean(window.__TAURI_INTERNALS__?.invoke) };',
      );
      url = page.url;
      console.log(`TRIAL-PAGE ready=${page.ready} url=${url}`);
      return page.ready;
    },
    timeout,
    () => `앱 페이지가 열리지 않아 window.__TAURI_INTERNALS__.invoke가 없다(주소: ${url})`,
  );
}

/** 웹뷰에서 명령을 부르고 `{ value }`나 `{ error }`를 받는다. */
async function invoke(driver, command, args = {}) {
  await waitForInvoke(driver);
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

describe('앱 페이지가 열리기 전의 invoke', () => {
  /** 스크립트를 `checks`번 돌린 뒤에 앱 페이지가 열리는 가짜 WebDriver. */
  function fakeDriver(checks) {
    const page = createContext({ location: { href: 'about:blank' } });
    page.window = page;
    const execute = async (command) => {
      if (checks-- === 0) {
        page.location.href = 'http://tauri.localhost/';
        page.__TAURI_INTERNALS__ = { invoke: async (name, args) => ({ name, args }) };
      }
      const { script, args } = command.getParameters();
      const run = compileFunction(script, [], { parsingContext: page });
      if (command.getName() === 'executeScript') return run(...args);
      const result = await new Promise((done) => run(...args, done));
      return JSON.parse(JSON.stringify(result)); // 실제 드라이버처럼 JSON으로 주고받는다
    };
    return new WebDriver('fake', { execute });
  }

  test('열릴 때까지 기다린 뒤 명령을 부른다', async () => {
    const result = await invoke(fakeDriver(2), 'settings_get', { key: 1 }).catch(String);
    assert.deepEqual(result, { value: { name: 'settings_get', args: { key: 1 } } });
  });

  test('끝까지 열리지 않으면 무엇을 기다렸는지 알린다', async () => {
    const error = await waitForInvoke(fakeDriver(Infinity), 300).catch(String);
    assert.match(String(error), /앱 페이지가 열리지 않아 .*invoke가 없다\(주소: about:blank\)/);
  });
});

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
