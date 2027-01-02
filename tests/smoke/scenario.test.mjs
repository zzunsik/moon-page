// 실제 앱의 핵심 시나리오(NF-TEST-01, #47). 실행: npm run test:smoke
// 창을 닫고 줄이는 일은 Windows에서만 할 수 있다. 방화벽과 감사 로그를 바꾸는 시험은 CI에서만 돈다.

import assert from 'node:assert/strict';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import {
  copyFileSync,
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { join, win32 } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import { isDeepStrictEqual, promisify } from 'node:util';
import { By, Key, until } from 'selenium-webdriver';
import { parseChangelog } from '../../src/lib/release-notes.ts';
import { text } from '../../src/lib/strings/ko.ts';
import { inWindow } from './app-window.mjs';
import { powershell, recordConnections, split } from './connections.mjs';
import {
  application,
  launchApp,
  makeDataDir,
  removeDataDir,
  runningProcesses,
  waitForNoApp,
} from './launch.mjs';

const windows = process.platform === 'win32';
const ci = Boolean(process.env.CI) && windows;

const button = (key) => By.xpath(`//button[normalize-space()='${text(key)}']`);
const find = (driver, locator, message) =>
  driver.wait(until.elementLocated(locator), 15_000, message);
const waitForText = (driver, sentence) =>
  find(
    driver,
    By.xpath(`//*[contains(text(), '${sentence}')]`),
    `화면에 "${sentence}"가 보이지 않는다`,
  );

/** 앱이 떠 있을 때 탐색기에서 파일을 연 것처럼 앱을 한 번 더 실행한다. */
const openFile = (dataDir, path) =>
  promisify(execFile)(application, [path], {
    timeout: 15_000,
    env: { ...process.env, MOON_PAGE_DATA_DIR: dataDir },
  });

/** 제목 표시줄의 닫기 단추를 누른 것처럼 닫고, 끝나기까지 걸린 시간(ms)을 돌려준다. */
async function closeWindow() {
  assert.equal(powershell('(Get-Process moon-page).CloseMainWindow()'), 'True');
  const closing = Date.now();
  await waitForNoApp();
  return Date.now() - closing;
}

const { version } = JSON.parse(
  readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
);
const releasedVersions = parseChangelog(
  readFileSync(new URL('../../CHANGELOG.md', import.meta.url), 'utf8'),
).map((each) => each.version);
/** 앞 버전의 서재로 켰을 때 새로워진 점에 보일 버전. 시험판처럼 지금 버전의 글이 없으면 뜨지 않는다. */
const unseenNotes = releasedVersions.filter((each) => each === version);
const notesDialog = By.xpath(`//dialog[@open][.//h2[.='${text('release_notes.title')}']]`);

/** 업데이트한 뒤의 새로워진 점이 뜨기를 기다려 거기 보이는 버전을 돌려준다. */
async function shownNotes(driver) {
  const dialog = await find(driver, notesDialog, '새로워진 점이 뜨지 않았다');
  return driver.executeScript(
    `return [...arguments[0].querySelectorAll('h3')].map((each) => each.firstChild.data.trim());`,
    dialog,
  );
}

/** 지금 쪽에 온전히 보이는 문단의 번호. */
const shown = (driver) =>
  driver.executeScript(`
    return [...document.querySelectorAll('main [data-p]')]
      .filter((each) => {
        const { left, right, top, bottom } = each.getBoundingClientRect();
        return !each.closest('.clip.hidden') && each.checkVisibility({ visibilityProperty: true })
          && left >= 0 && right <= innerWidth && top >= 0 && bottom <= innerHeight;
      })
      .map((each) => parseInt(each.textContent, 10))
      .filter(Boolean);
  `);

/** 책을 열고 글꼴까지 온 뒤 첫 쪽의 문단을 돌려준다. */
async function openBook(driver, dataDir, path) {
  await openFile(dataDir, path);
  await driver.wait(async () => (await shown(driver)).length > 0, 15_000, '책이 열리지 않았다');
  await driver.executeAsyncScript(
    'const done = arguments[0]; document.fonts.ready.then(() => done());',
  );
  return shown(driver);
}

/** 원본에서 바뀌면 안 되는 것. */
const fingerprint = (folder) =>
  readdirSync(folder)
    .sort()
    .map((name) => {
      const path = join(folder, name);
      return [name, statSync(path).mtimeMs, readFileSync(path).toString('base64')];
    });

describe('책을 열어 읽고 닫았다가 다시 여는 실제 앱', { skip: !windows }, () => {
  let dataDir;
  let novels;
  let novel;
  let original;
  let connections;
  let started;
  let last;
  let app;
  before(async () => {
    dataDir = makeDataDir();
    novels = makeDataDir();
    novel = join(novels, '긴 책.txt');
    const lines = Array.from({ length: 300 }, (_, i) => `${i + 1}번째 등불이 켜졌다.`);
    writeFileSync(novel, `제1화 등대\n\n${lines.join('\n\n')}\n`);
    utimesSync(novel, 1_600_000_000, 1_600_000_000);
    original = fingerprint(novels);
    // WebView2의 데이터 폴더는 launchApp이 켤 때마다 새로 만든다. 그래서 처음 켤 때 하는 연결도 기록에 남는다.
    if (ci) connections = recordConnections();
    started = Date.now();
    app = await launchApp(dataDir);
  });
  after(async () => {
    await app?.close().catch(() => {});
    removeDataDir(dataDir);
    removeDataDir(novels);
  });

  test('업데이트 확인을 끄고 책을 열어 쪽을 넘긴다', async () => {
    const { driver } = app;
    await (await find(driver, button('update.ask.no'))).click();
    let [first] = await openBook(driver, dataDir, novel);
    assert.equal(first, 1);
    for (let i = 0; i < 3; i++) {
      const before = first;
      await driver.actions().sendKeys(Key.PAGE_DOWN).perform();
      await driver.wait(
        async () => ([first] = await shown(driver))[0] > before,
        15_000,
        '넘어가지 않았다',
      );
    }
    last = first;
  });

  test('창을 닫으면 저장소까지 닫고 끝난다', async () => {
    // WebView2가 켜고 나서 스스로 하던 연결은 10초 안에 나왔다. 그 두 배를 켜 둔다.
    if (ci) await app.driver.sleep(Math.max(0, started + 20_000 - Date.now()));
    await closeWindow();
    await app.close().catch(() => {});
    const files = readdirSync(dataDir);
    for (const name of ['library.db', 'cache.db', 'backups']) {
      assert.ok(files.includes(name), `${name}이 없다: ${files}`);
    }
    assert.deepEqual(
      files.filter((name) => name === 'running' || name.endsWith('-wal')),
      [],
      '정상 종료하지 않았다',
    );
  });

  test('업데이트 확인을 끈 실행은 네트워크에 연결하지 않는다', { skip: !ci }, () => {
    const { app: byApp, tool } = connections();
    console.log(`연결 기록: 앱 ${byApp.length}건, 시험 도구 ${tool.length}건(컴퓨터 안)`);
    assert.ok(tool.length > 0, '시험 도구의 연결도 없다. 기록이 켜지지 않았다');
    assert.deepEqual(byApp, []);
  });

  test('다시 열면 보던 쪽이 나오고 비정상 종료를 알리지 않는다', async () => {
    app = await launchApp(dataDir);
    try {
      const page = await openBook(app.driver, dataDir, novel);
      assert.ok(page.includes(last), `${last}번째 문단이 없는 쪽이 열렸다: ${page}`);
      const band = By.xpath(`//*[contains(text(), '${text('recovered.title')}')]`);
      assert.deepEqual(await app.driver.findElements(band), []);
    } finally {
      await closeWindow();
      await app.close().catch(() => {});
    }
  });

  test('원본 파일과 그 폴더가 그대로다', () => {
    assert.deepEqual(fingerprint(novels), original);
  });

  test('파일을 옮기고 켜면 서재가 알린다', async () => {
    renameSync(novel, join(novels, '옮긴 책.txt'));
    app = await launchApp(dataDir);
    await waitForText(app.driver, text('library.status.missing'));
    await waitForText(app.driver, text('library.relocate'));
  });
});

describe('끝까지 읽은 책을 다시 켠 실제 앱', { skip: !windows }, () => {
  const count = 60;
  let dataDir;
  let novels;
  let app;
  before(async () => {
    dataDir = makeDataDir();
    novels = makeDataDir();
    app = await launchApp(dataDir);
  });
  after(async () => {
    await app?.close().catch(() => {});
    removeDataDir(dataDir);
    removeDataDir(novels);
  });

  // 읽던 자리는 화면의 첫 글이라 끝이 아니다. 마지막 글까지 본 것을 따로 저장해야 남는다(#221).
  test('마지막 쪽에 닿자마자 닫아도 서재에 "다 읽음"이 보인다', async () => {
    const { driver } = app;
    await (await find(driver, button('update.ask.no'))).click();
    const path = join(novels, '짧은 책.txt');
    const lines = Array.from({ length: count }, (_, i) => `${i + 1}번째 종이 강가에 울렸다.`);
    writeFileSync(path, `제1화 강가\n\n${lines.join('\n\n')}\n`);
    let page = await openBook(driver, dataDir, path);
    assert.ok(!page.includes(count), '한 쪽에 다 들어가면 볼 것이 없다');
    while (!page.includes(count)) {
      const [before] = page;
      await driver.actions().sendKeys(Key.PAGE_DOWN).perform();
      await driver.wait(
        async () => ((page = await shown(driver))[0] ?? 0) > before,
        15_000,
        '넘어가지 않았다',
      );
    }
    await closeWindow();
    await app.close().catch(() => {});

    app = await launchApp(dataDir);
    const status = await find(app.driver, By.css('li .status'), '서재에 책이 없다');
    assert.equal(await status.getText(), text('library.status.done'));
    await app.capture('library-finished');
  });
});

// v0.1.0이 만든 서재(판 2)를 실제 앱으로 올리고, 묶음을 만들어 다시 켠다(#228).
describe('앞 버전의 서재를 이어받은 실제 앱', () => {
  const released = new URL('../fixtures/db/library-v2.db', import.meta.url);
  let dataDir;
  let app;
  before(() => {
    dataDir = makeDataDir();
    copyFileSync(released, join(dataDir, 'library.db'));
  });
  after(async () => {
    await app?.close();
    removeDataDir(dataDir);
  });

  const titles = (driver) =>
    driver.executeScript(
      `return [...document.querySelectorAll('main li .open > .title')].map((each) => each.textContent);`,
    );
  const waitForTitles = async (driver, expected) => {
    let now;
    const same = async () => isDeepStrictEqual((now = await titles(driver)), expected);
    await driver.wait(same, 15_000).catch(() => assert.deepEqual(now, expected));
  };
  /** 다른 띠나 패널이 덮어도 누르게 화면 안에서 누른다. */
  const press = async (driver, locator) =>
    driver.executeScript('arguments[0].click()', await find(driver, locator));
  /** 앱이 저장한 값을 읽는다. 파일을 잡고 있지 않게 바로 닫는다. */
  const read = (sql) => {
    const db = new DatabaseSync(join(dataDir, 'library.db'), { readOnly: true });
    try {
      return db.prepare(sql).get();
    } finally {
      db.close();
    }
  };
  const labelled = (key, values) => By.css(`button[aria-label="${text(key, values)}"]`);

  test('책을 잃지 않고, 만든 묶음과 고른 보기가 다시 켜도 남는다', async () => {
    app = await launchApp(dataDir);
    await waitForTitles(app.driver, ['달빛 정류장', '별', '연작', '해']);
    // 업데이트한 뒤라 새로워진 점이 서재를 막는다(#289).
    if (unseenNotes.length > 0) {
      const notes = await find(app.driver, notesDialog, '새로워진 점이 뜨지 않았다');
      await app.driver.actions().sendKeys(Key.ESCAPE).perform();
      await app.driver.wait(until.stalenessOf(notes), 15_000, '새로워진 점이 닫히지 않았다');
    }
    const { version } = read('SELECT user_version AS version FROM pragma_user_version');
    const copies = readdirSync(join(dataDir, 'backups'));
    assert.ok(
      copies.some((name) => name.startsWith(`library-before-v${version}-`)),
      `올리기 전의 사본이 없다: ${copies}`,
    );

    await press(app.driver, labelled('book.info.of', { title: '별' }));
    const put = By.xpath(`//button[normalize-space()='${text('group.put')}']`);
    await press(app.driver, put);
    await find(app.driver, By.css('main [role="checkbox"][aria-checked="true"]'));
    await press(app.driver, put);
    await (
      await find(app.driver, By.css('dialog[open] input'))
    ).sendKeys('밤에 읽을 책', Key.ENTER);
    await waitForTitles(app.driver, ['밤에 읽을 책', '달빛 정류장', '연작', '해']);
    await app.capture('group-made');
    await app.close();

    app = await launchApp(dataDir);
    await waitForTitles(app.driver, ['밤에 읽을 책', '달빛 정류장', '연작', '해']);
    await press(app.driver, By.css('header input[value="all"]'));
    await waitForTitles(app.driver, ['달빛 정류장', '별', '연작', '해']);
    const saved = `SELECT value FROM setting WHERE key = 'library.view'`;
    await app.driver.wait(() => read(saved)?.value === '"all"', 15_000, '보기를 저장하지 않았다');
    await app.close();

    app = await launchApp(dataDir);
    await waitForTitles(app.driver, ['달빛 정류장', '별', '연작', '해']);
    const all = await find(app.driver, By.css('header input[value="all"]'));
    assert.equal(await all.isSelected(), true);
  });

  // 폴더를 고르는 창은 운영체제의 것이라 누르지 못한다. 폴더를 추가한 뒤의 DB를 만들어 켠다.
  test('폴더의 묶음으로 들어가고, 뺀 책을 폴더로 되돌린다', async () => {
    await app.close();
    const db = new DatabaseSync(join(dataDir, 'library.db'));
    const { book, path } = db
      .prepare(
        `SELECT book.id AS book, path FROM book JOIN book_path ON book_id = book.id
         WHERE title = '해' AND is_primary = 1`,
      )
      .get();
    const folder = win32.dirname(path);
    db.prepare(
      `INSERT INTO shelf_group (title, path, path_key, created_at) VALUES ('소설', ?, ?, 1)`,
    ).run(folder, folder.replaceAll('/', '\\').toLowerCase());
    db.prepare(
      `UPDATE book SET group_by_user = 0,
         group_id = (SELECT id FROM shelf_group WHERE title = '소설') WHERE id = ?`,
    ).run(book);
    db.exec(`UPDATE setting SET value = '"groups"' WHERE key = 'library.view'`);
    db.close();

    app = await launchApp(dataDir);
    await waitForTitles(app.driver, ['밤에 읽을 책', '소설', '달빛 정류장', '연작']);
    await app.capture('folder-group');
    await (
      await find(app.driver, By.xpath(`//main//li[.//*[text()='소설']]//button[1]`))
    ).sendKeys(Key.ENTER);
    await waitForTitles(app.driver, ['해']);
    await press(app.driver, labelled('book.info.of', { title: '해' }));
    const named = (key) => By.xpath(`//button[normalize-space()='${text(key)}']`);
    await press(app.driver, named('group.take_out'));
    await waitForTitles(app.driver, ['밤에 읽을 책', '달빛 정류장', '연작', '해']);
    await press(app.driver, named('group.put_back'));
    await waitForTitles(app.driver, ['밤에 읽을 책', '소설', '달빛 정류장', '연작']);
  });
});

// 첫 설치와 업데이트를 데이터 폴더에 남은 서재로 구별한다(#289).
describe('업데이트한 뒤 처음 켠 실제 앱', () => {
  let dataDir;
  let app;
  beforeEach(() => {
    dataDir = makeDataDir();
  });
  afterEach(async () => {
    await app?.close();
    app = undefined;
    removeDataDir(dataDir);
  });

  const restart = async () => {
    await app?.close();
    app = undefined; // 다시 켜지 못하면 닫은 앱을 또 닫지 않는다
    app = await launchApp(dataDir);
    await find(app.driver, By.css('h1'));
  };
  const lastVersion = () => {
    const db = new DatabaseSync(join(dataDir, 'library.db'), { readOnly: true });
    try {
      const row = db.prepare("SELECT value FROM app_state WHERE key = 'app.last_version'").get();
      return row?.value;
    } finally {
      db.close();
    }
  };
  /** 알림은 저장소를 연 직후에 온다. 서재가 나온 뒤에 조금 더 기다려 본다. */
  const expectNoNotes = async (when) => {
    await app.driver.sleep(2_000);
    assert.deepEqual(await app.driver.findElements(By.css('dialog[open]')), [], when);
  };

  test('첫 설치에서는 뜨지 않고 버전을 적어 두며, 다시 켜도 뜨지 않는다', async () => {
    for (const when of ['첫 설치', '다시 켬']) {
      await restart();
      await waitForText(app.driver, text('library.empty.title'));
      await expectNoNotes(when);
      assert.equal(lastVersion(), version, when);
    }
  });

  test('앞 버전의 서재로 켜면 닫을 때까지 켤 때마다 뜨고, 닫으면 뜨지 않는다', async () => {
    const library = join(dataDir, 'library.db');
    copyFileSync(new URL('../fixtures/db/library-v2.db', import.meta.url), library);
    let expected = unseenNotes;
    if (expected.length === 0) {
      // 시험판에는 자기 글이 없다. 오래전에 확인한 것으로 적어 그사이 버전이 뜨는지 본다.
      const db = new DatabaseSync(library);
      db.exec("INSERT INTO app_state (key, value) VALUES ('app.last_version', '0.0.1')");
      db.close();
      expected = releasedVersions;
    }
    const before = lastVersion();

    await restart();
    assert.deepEqual(await shownNotes(app.driver), expected);
    await app.capture('release-notes');
    assert.equal(lastVersion(), before, '닫기 전에 적었다');

    await restart();
    assert.deepEqual(await shownNotes(app.driver), expected, '닫지 않고 끝냈다');
    await app.driver.actions().sendKeys(Key.ESCAPE).perform();
    const closed = async () => (await app.driver.findElements(notesDialog)).length === 0;
    await app.driver.wait(closed, 15_000, 'Esc에 닫히지 않았다');
    await app.driver.wait(() => lastVersion() === version, 15_000, '확인한 것을 적지 않았다');

    await restart();
    await find(app.driver, By.css('main li'), '서재의 책이 없다');
    await expectNoNotes('닫은 뒤');
  });
});

describe('떠 있는 실제 앱', { skip: !windows }, () => {
  let dataDir;
  let novels;
  let app;
  before(async () => {
    dataDir = makeDataDir();
    novels = makeDataDir();
    writeFileSync(join(novels, '첫 책.txt'), '제1화 등대\n\n바람이 등대를 지나갔다.\n');
    writeFileSync(join(novels, '잠긴 책.txt'), '제1화 항구\n\n배가 항구로 들어왔다.\n');
    app = await launchApp(dataDir);
    await find(app.driver, By.css('h1'));
  });
  after(async () => {
    spawnSync('taskkill', ['/F', '/IM', 'moon-page.exe'], { stdio: 'ignore' }); // 닫히지 않은 앱을 남기지 않는다
    await app?.close().catch(() => {});
    removeDataDir(dataDir);
    removeDataDir(novels);
  });

  test('최소화한 창은 파일을 열면 돌아온다', async () => {
    const isMinimized = () => inWindow('$native::IsIconic($window)');
    inWindow('$null = $native::ShowWindow($window, 6)');
    assert.equal(isMinimized(), 'True');
    await openFile(dataDir, join(novels, '첫 책.txt'));
    await waitForText(app.driver, '바람이 등대를 지나갔다.');
    assert.equal(isMinimized(), 'False');
  });

  test('본문에서 찾아 강조한다', async () => {
    const { driver } = app;
    await driver.actions().keyDown(Key.CONTROL).sendKeys('f').keyUp(Key.CONTROL).perform();
    const field = await find(driver, By.css('aside input'));
    await field.sendKeys('등대를', Key.ENTER);
    await waitForText(driver, text('search.done', { count: 1 }));
    await driver.actions().sendKeys(Key.F3).perform();
    const found = () =>
      driver.executeScript(
        `return [...(CSS.highlights.get('found') ?? [])].map((range) => range.toString());`,
      );
    await driver.wait(async () => (await found()).length > 0, 15_000, '강조하지 않았다');
    assert.deepEqual(await found(), ['등대를']);
  });

  test('다른 프로그램이 잠근 파일은 풀고 나서 다시 시도하면 열린다', async () => {
    const path = join(novels, '잠긴 책.txt');
    const holder = spawn(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        `$file = [IO.File]::Open($env:NOVEL, 'Open', 'Read', 'None')
         'locked'
         $null = [Console]::In.ReadLine()
         $file.Close()`,
      ],
      { env: { ...process.env, NOVEL: path } },
    );
    const released = once(holder, 'exit');
    try {
      const [line] = await once(holder.stdout, 'data');
      assert.match(String(line), /locked/);
      await openFile(dataDir, path);
      await waitForText(app.driver, text('error.file_locked.title'));
    } finally {
      holder.stdin.end('\n');
      await released;
    }
    await (await find(app.driver, button('action.retry'))).click();
    await waitForText(app.driver, '배가 항구로 들어왔다.');
  });

  // 처음 연 책은 장 색인이 끝나기 전이라 조각 하나에 장이 여럿이고, 제목이 쪽 중간에 온다(#128).
  test('장이 많은 책을 처음 열어도 제목이 두 쪽으로 갈라지지 않는다', async () => {
    const path = join(novels, '장이 많은 책.txt');
    const chapter = (i) =>
      `제${i}화 ${i}번째 등대\n\n바람이 불었다.\n\n등불이 ${i}번 흔들렸다.\n\n다시 조용해졌다.\n\n`;
    writeFileSync(path, Array.from({ length: 200 }, (_, i) => chapter(i + 1)).join(''));
    await openFile(dataDir, path);
    await waitForText(app.driver, '등불이 1번 흔들렸다.');
    const { all, split } = await app.driver.executeAsyncScript(`
      const done = arguments[0];
      document.fonts.ready.then(() => {
        const all = [...document.querySelectorAll('.clip:not(.hidden) h2')];
        const split = all.filter((heading) => {
          const range = document.createRange();
          range.selectNodeContents(heading);
          const lines = [...range.getClientRects()].filter(({ width }) => width > 0);
          // 한 쪽에서는 줄이 아래로만 간다. 위로 올라가면 다음 쪽이다.
          return lines.some(({ bottom }, i) => i > 0 && bottom <= lines[i - 1].top);
        });
        done({ all: all.length, split: split.map(({ textContent }) => textContent) });
      });`);
    assert.ok(all > 100, `한 조각에 제목이 ${all}개뿐이라 볼 것이 없다`);
    assert.deepEqual(split, []);
  });

  // 대사와 지문을 한 줄씩 쓰고 장면 사이에만 빈 줄을 넣은 파일(#239).
  test('문단 안에서 바꾼 줄이 파일대로 새 줄에서 시작한다', async () => {
    const path = join(novels, '줄을 바꾼 책.txt');
    const scenes = [
      ['"저 배가 보여?"', '이안이 물었다.', '노인은 대답하지 않았다.'],
      ['항구에는 안개가 끼어 있었다.', '등불은 하나뿐이었다.'],
    ];
    writeFileSync(path, `${scenes.map((lines) => lines.join('\r\n')).join('\r\n\r\n')}\r\n`);
    await openFile(dataDir, path);
    await waitForText(app.driver, '노인은 대답하지 않았다.');
    const shown = await app.driver.executeAsyncScript(`
      const done = arguments[0];
      document.fonts.ready.then(() => {
        const range = document.createRange();
        // 문단마다, 화면에서 같은 높이에 놓인 글자끼리 묶는다.
        done([...document.querySelectorAll('.clip:not(.hidden) [data-p]')].map((paragraph) => {
          const rows = new Map();
          const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
          while (walker.nextNode()) {
            const node = walker.currentNode;
            for (let i = 0; i < node.length; i += 1) {
              range.setStart(node, i);
              range.setEnd(node, i + 1);
              const rect = [...range.getClientRects()].find(({ width }) => width > 0);
              if (!rect) continue;
              const top = Math.round(rect.top);
              rows.set(top, (rows.get(top) ?? '') + node.data[i]);
            }
          }
          return [...rows.values()].map((row) => row.trim());
        }));
      });`);
    await app.capture('line-breaks');
    assert.deepEqual(shown, scenes);
  });

  // 책을 연 채로 멈춰, 웹뷰가 읽던 위치를 보내지 못한다.
  test('웹뷰가 멈췄어도 창이 닫힌다', async () => {
    // 바로 멈추면 드라이버가 이 스크립트의 답을 받지 못하고 5분을 기다린다. 답한 뒤에 멈추게 한다.
    await app.driver.executeScript('setTimeout(() => { while (true) {} }, 1_000);');
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    const took = await closeWindow();
    assert.ok(took < 5_000, `닫는 데 ${took}ms 걸렸다`);
    assert.ok(!existsSync(join(dataDir, 'running')), '정상 종료하지 않았다');
  });
});

describe('네트워크가 막힌 실제 앱', { skip: !ci }, () => {
  const rule = 'moon-page-smoke';
  let dataDir;
  let app;
  before(() => {
    dataDir = makeDataDir();
    powershell(
      `$ErrorActionPreference = 'Stop'
       $null = New-NetFirewallRule -Name ${rule} -DisplayName ${rule} -Direction Outbound -Action Block -Program $env:APP`,
      { APP: application },
    );
  });
  after(async () => {
    await app?.close();
    powershell(`Remove-NetFirewallRule -Name ${rule}`);
    removeDataDir(dataDir);
  });

  // 앱 프로세스의 연결도 기록에 남는지 함께 본다. 막았으므로 GitHub에 닿지 않는다.
  test('업데이트 확인을 켜면 연결하려 하고, 실패를 알린다', async () => {
    const connections = recordConnections();
    app = await launchApp(dataDir);
    await (await find(app.driver, button('update.ask.yes'))).click();
    await waitForText(app.driver, text('error.network_unavailable.title'));
    await find(app.driver, button('action.retry'));
    const { app: byApp } = connections();
    assert.ok(byApp.length > 0, '앱의 연결이 기록에 없다');
    for (const each of byApp) assert.match(each, /^moon-page\.exe .*:443 \(막힘\)$/);
  });
});

describe('앱을 되풀이해 띄우기', () => {
  test('드라이버의 포트가 차 있으면 앱을 띄우지 않고 까닭을 알린다', async () => {
    const other = createServer().listen(4445, '127.0.0.1');
    await once(other, 'listening');
    try {
      const error = await launchApp(undefined, { portTimeout: 300 }).then(
        (app) => app.close(),
        String,
      );
      assert.match(String(error), /드라이버를 띄우지 못했습니다.*4445 포트/);
      assert.deepEqual(runningProcesses(), []);
    } finally {
      other.close();
    }
  });

  test('닫자마자 다시 띄우기를 되풀이해도 매번 뜬다', async () => {
    for (let i = 0; i < 5; i++) {
      const app = await launchApp();
      try {
        const heading = await find(app.driver, By.css('h1'));
        assert.equal(await heading.getText(), text('library.title'), `${i + 1}번째`);
      } finally {
        await app.close();
      }
    }
  });
});

test('연결 기록에서 시험 도구의 연결만 가려낸다', () => {
  const event = (program, from, to, blocked = false) => {
    const end = ([ip, port]) => ({ ip, port });
    return { program, from: end(from), to: end(to), blocked };
  };
  const { app, tool } = split([
    // 드라이버가 디버그 포트로 붙는다. 양쪽이 이벤트를 남긴다.
    event('msedgedriver.exe', ['127.0.0.1', '5000'], ['127.0.0.1', '9222']),
    event('msedgewebview2.exe', ['127.0.0.1', '9222'], ['127.0.0.1', '5000']),
    event('msedgewebview2.exe', ['::1', '5001'], ['::1', '80']),
    event('moon-page.exe', ['10.0.0.4', '5002'], ['192.0.2.1', '443'], true),
    event('svchost.exe', ['10.0.0.4', '5003'], ['192.0.2.1', '53']),
  ]);
  assert.deepEqual(tool, ['msedgewebview2.exe 127.0.0.1:9222 → 127.0.0.1:5000']);
  assert.deepEqual(app, [
    'msedgewebview2.exe ::1:5001 → ::1:80',
    'moon-page.exe 10.0.0.4:5002 → 192.0.2.1:443 (막힘)',
  ]);
});
