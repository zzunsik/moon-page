// 실제 앱 연기 시험. 실행: npm run test:smoke
// 문구를 src/lib/strings/ko.ts에서 가져와 목이 아닌 화면이 실제로 뜨는지 본다.

import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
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
