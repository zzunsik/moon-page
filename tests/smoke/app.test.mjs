// 실제 앱 연기 시험. 실행: npm run test:smoke
// 문구를 src/lib/strings/ko.ts에서 가져와 목이 아닌 화면이 실제로 뜨는지 본다.

import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, afterEach, before, describe, test } from 'node:test';
import { promisify } from 'node:util';
import { compileFunction, createContext } from 'node:vm';
import { By, Key, until, WebDriver } from 'selenium-webdriver';
import { text } from '../../src/lib/strings/ko.ts';
import { powershell } from './connections.mjs';
import {
  application,
  launchApp,
  makeDataDir,
  removeDataDir,
  removeWebviewDir,
  runningProcesses,
  waitForFreePorts,
  waitForNoApp,
} from './launch.mjs';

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
    assert.equal(await heading.getText(), text('library.title'));
  });

  test('앱 정보의 버전이 Cargo.toml의 버전과 같다', async () => {
    const click = async (locator) => {
      const control = await app.driver.wait(until.elementLocated(locator), 15_000);
      // 시트의 바닥에 붙은 줄이 덮지 않게 가운데로 올린다.
      await app.driver.executeScript("arguments[0].scrollIntoView({ block: 'center' })", control);
      await control.click();
    };
    await click(By.css(`button[aria-label="${text('settings.open')}"]`));
    await click(By.xpath(`//button[normalize-space()='${text('about.title')}']`));
    const name = `dt[normalize-space()='${text('app.name')}']`;
    const shown = By.xpath(`//dialog[@open]//${name}/following-sibling::dd[1]`);
    const value = await app.driver.wait(until.elementLocated(shown), 15_000, '버전이 없다');
    assert.equal(await value.getText(), version);

    // 뒤의 시험은 서재에서 시작한다. 대화 상자, 시트 순으로 닫는다.
    for (const css of ['dialog[open]', 'aside']) {
      await app.driver.actions().sendKeys(Key.ESCAPE).perform();
      const left = async () => (await app.driver.findElements(By.css(css))).length;
      await app.driver.wait(async () => (await left()) === 0, 5_000, `닫히지 않았다: ${css}`);
    }
  });

  // `perf`를 켜지 않은 빌드다. 배포 빌드도 같은 기능으로 만든다(docs/architecture.md 9장).
  test('성능 계측이 들어 있지 않다', async () => {
    assert.ok(!readFileSync(application).includes('perf.jsonl'), '계측 기록을 쓰는 코드가 있다');
    const marks = await app.driver.executeScript(
      `return performance.getEntriesByType('mark').map(({ name }) => name);`,
    );
    assert.deepEqual(marks, []);
  });

  test('묶은 글꼴을 웹뷰가 불러온다', async () => {
    const loaded = await app.driver.executeAsyncScript(`
      const done = arguments[arguments.length - 1];
      Promise.all(['MaruBuri', 'Pretendard'].map((name) => document.fonts.load('16px ' + name, '가')))
        .then((fonts) => done(fonts.map(([font]) => font?.status ?? '없음')), (e) => done(String(e)));
    `);
    assert.deepEqual(loaded, ['loaded', 'loaded']);
  });

  test('다 뜬 시작 화면을 찍는다', async () => {
    const empty = await app.driver.wait(until.elementLocated(By.css('main h2')), 15_000);
    await app.driver.wait(until.elementTextIs(empty, text('library.empty.title')), 15_000);
    await app.capture('start');
  });
});

describe('앱과 드라이버를 띄우고 닫는 도구', () => {
  test('닫으면 앱과 드라이버의 프로세스가 남지 않는다', async () => {
    const app = await launchApp();
    const whileOpen = runningProcesses();
    await app.close();
    const afterClose = runningProcesses();
    assert.equal(whileOpen.length, 3, `앱과 드라이버 둘이 떠 있어야 한다: ${whileOpen}`);
    assert.deepEqual(afterClose, []);
  });

  test('다른 프로세스가 드라이버의 포트를 쓰고 있으면 그렇게 알린다', async () => {
    const other = createServer().listen(4445, '127.0.0.1');
    await once(other, 'listening');
    try {
      const error = await waitForFreePorts(300).catch(String);
      assert.match(String(error), /드라이버를 띄우지 못했습니다.*4445 포트/);
    } finally {
      other.close();
    }
    assert.equal(await waitForFreePorts(300), undefined);
  });

  test(
    'WebView2 데이터는 켤 때마다 새 폴더에 두고 닫으면 그 폴더만 지운다',
    { skip: process.platform !== 'win32' },
    async () => {
      const parent = process.env.RUNNER_TEMP || tmpdir();
      const dataDir = makeDataDir();
      const neighbor = mkdtempSync(join(parent, 'moon-page-webview-'));
      const used = [];
      try {
        for (let i = 0; i < 2; i++) {
          const app = await launchApp(dataDir);
          try {
            used.push(app.webviewDir);
            assert.deepEqual(readdirSync(app.webviewDir), ['EBWebView'], 'WebView2가 쓰지 않았다');
          } finally {
            await app.close();
          }
        }
        assert.deepEqual(used.map(dirname), [parent, parent]);
        assert.notEqual(used[0], used[1]);
        assert.deepEqual(used.filter(existsSync), [], '닫은 뒤에도 남았다');
        assert.ok(existsSync(neighbor), '만들지 않은 폴더를 지웠다');
      } finally {
        removeDataDir(neighbor);
        removeDataDir(dataDir);
      }
    },
  );

  test(
    '다른 프로세스가 쥔 WebView2 데이터 폴더는 지우지 못해도 알리기만 한다',
    { skip: process.platform !== 'win32' },
    async (t) => {
      const dir = mkdtempSync(join(tmpdir(), 'moon-page-webview-'));
      // Windows는 어떤 프로세스의 작업 폴더인 폴더를 지우지 못한다.
      const holder = spawn(
        process.execPath,
        ['-e', `console.log('held'); setInterval(() => {}, 1_000);`],
        { cwd: dir },
      );
      const released = once(holder, 'exit');
      const told = t.mock.method(console, 'error', () => {});
      try {
        await once(holder.stdout, 'data');
        assert.doesNotThrow(() => removeWebviewDir(dir));
        assert.ok(existsSync(dir), '쥐고 있는데 지워졌다');
        assert.equal(told.mock.callCount(), 1);
        assert.match(told.mock.calls[0].arguments[0], /WebView2 데이터 폴더를 지우지 못했습니다/);
      } finally {
        holder.kill();
        await released;
      }
      removeWebviewDir(dir);
      assert.ok(!existsSync(dir), '놓았는데 지우지 못했다');
    },
  );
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
      // 러너가 느리면 저장소가 늦게 열렸다는 경고가 뒤에 붙는다(#282).
      const late =
        'WARN moon_page_lib::window_state 저장소가 늦게 열려 창을 기본 크기와 바탕색으로 연다';
      assert.match(
        report,
        new RegExp(`INFO moon_page_lib 시작 ${version}\\n(?:\\S+ ${late}\\n)?\`\`\``),
      );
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

describe('실제 앱의 앱 정보', () => {
  let dataDir;
  let app;
  before(async () => {
    dataDir = makeDataDir();
    app = await launchApp(dataDir);
  });
  after(async () => {
    await app?.close();
    removeDataDir(dataDir);
  });

  // Tauri는 없는 파일을 달라고 하면 index.html을 준다. 그것을 고지로 보면 안 된다.
  test('고지가 없는 빌드라고 알린다', async () => {
    const { value } = await invoke(app.driver, 'app_info');
    assert.equal(value?.version, version);
    assert.match(value.webview_version, /^\d+(\.\d+)+$/);
    assert.equal(value.notices_available, false);
    const { error } = await invoke(app.driver, 'app_notices');
    assert.deepEqual(error, { code: 'internal', retry: false });
  });

  test('웹뷰가 넘긴 주소는 열지 않는다', async () => {
    for (const target of ['https://example.com', '', null, { repository: 'https://example.com' }]) {
      const { value, error } = await invoke(app.driver, 'app_open_external', { target });
      assert.equal(value, undefined, JSON.stringify(target));
      assert.match(String(error), /invalid args `target`/);
    }
  });

  // 탐색기 창을 띄우므로 CI에서만 돈다.
  if (process.env.CI) {
    test('데이터 폴더를 탐색기로 열고 경로를 로그에 남기지 않는다', async () => {
      const opened = await invoke(app.driver, 'app_open_data_folder');
      assert.deepEqual(opened, { value: null });
      const name = basename(dataDir);
      // 찾으면 닫는다. 남아 있으면 폴더를 지우지 못한다.
      const found = powershell(`
        $shell = New-Object -ComObject Shell.Application
        for ($i = 0; $i -lt 60; $i++) {
          $folder = @($shell.Windows() | Where-Object { $_.LocationURL -like '*${name}' })
          if ($folder) { $folder | ForEach-Object { $_.Quit() }; 'opened'; break }
          Start-Sleep -Milliseconds 250
        }`);
      assert.equal(found, 'opened', '탐색기 창이 뜨지 않았다');
      const log = readFileSync(join(dataDir, 'logs', 'moon-page.log'), 'utf8');
      assert.ok(!log.includes(name), log);
    });
  }
});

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

describe('실제 앱의 서재', () => {
  let dataDir;
  let app;
  before(() => {
    dataDir = makeDataDir();
  });
  after(() => removeDataDir(dataDir));
  afterEach(() => app?.close());

  const element = async (css) => app.driver.wait(until.elementLocated(By.css(css)), 15_000);

  test('읽던 책이 카드에 보이고, 제목을 고치고 서재에서 빼도 원본은 그대로다', async () => {
    app = await launchApp(dataDir);
    await invoke(app.driver, 'settings_get'); // 저장소를 연다
    await app.close();
    const novel = join(dataDir, '달빛 정류장.txt');
    const content = '바람이 불었다.\n비가 왔다.\n';
    writeFileSync(novel, content);
    const db = new DatabaseSync(join(dataDir, 'library.db'));
    try {
      db.exec(`INSERT INTO book (id, title, title_source, added_at, last_opened_at)
               VALUES (1, '달빛 정류장', 'file_name', 1, ${Date.now()})`);
      db.prepare(
        'INSERT INTO book_path (book_id, path, path_key, is_primary) VALUES (1, ?, ?, 1)',
      ).run(novel, novel.toLowerCase());
    } finally {
      db.close();
    }

    app = await launchApp(dataDir);
    assert.equal(await (await element('main section h2')).getText(), '달빛 정류장');
    await (await element('li button[aria-expanded]')).click();
    const title = await element('aside form input');
    await title.clear();
    await title.sendKeys('별빛 정류장', Key.ENTER);
    await app.driver.wait(
      async () => (await (await element('main section h2')).getText()) === '별빛 정류장',
      15_000,
      '고친 제목이 보이지 않는다',
    );

    await (await element('li button[aria-expanded]')).click();
    const press = async (key) =>
      (
        await app.driver.wait(until.elementLocated(By.xpath(`//button[.='${text(key)}']`)), 15_000)
      ).click();
    await press('book.remove');
    await press('book.remove.confirm');
    const empty = By.xpath(`//h2[.='${text('library.empty.title')}']`);
    await app.driver.wait(until.elementLocated(empty), 15_000, '뺀 책이 남았다');
    assert.equal(readFileSync(novel, 'utf8'), content);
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
    assert.equal(await heading.getText(), text('library.title'));

    const { error } = await invoke(app.driver, 'settings_get');
    assert.deepEqual(error, { code: 'db_newer', retry: false });
    assert.deepEqual(readFileSync(join(dataDir, 'library.db')), before, 'DB를 건드렸다');
  });
});

describe('연결 프로그램으로 파일을 여는 실제 앱', () => {
  let dataDir;
  let novels;
  let app;
  before(async () => {
    dataDir = makeDataDir();
    novels = makeDataDir();
    writeFileSync(join(novels, '첫 책.txt'), '제1화 등대\n\n바람이 등대를 지나갔다.\n');
    writeFileSync(join(novels, '둘째 책.txt'), '제1화 항구\n\n배가 항구로 들어왔다.\n');
    writeFileSync(join(novels, '빈 책.txt'), '');
    app = await launchApp(dataDir);
  });
  after(async () => {
    await app?.close();
    removeDataDir(dataDir);
    removeDataDir(novels);
  });

  const waitForText = (sentence) =>
    app.driver.wait(
      until.elementLocated(By.xpath(`//*[contains(text(), '${sentence}')]`)),
      15_000,
      `화면에 "${sentence}"가 보이지 않는다`,
    );
  /** 앱이 떠 있을 때 탐색기에서 파일을 연 것처럼 앱을 한 번 더 실행한다. */
  const runAgain = (...args) =>
    promisify(execFile)(application, args, {
      timeout: 15_000,
      env: { ...process.env, MOON_PAGE_DATA_DIR: dataDir },
    });

  test('떠 있는 앱이 두 번째 실행의 파일을 연다', async () => {
    await runAgain(join(novels, '첫 책.txt'));
    await waitForText('바람이 등대를 지나갔다.');
    await runAgain(join(novels, '둘째 책.txt'));
    await waitForText('배가 항구로 들어왔다.');
  });

  test('두 번째 실행의 열 수 없는 파일을 알린다', async () => {
    await runAgain(join(novels, '빈 책.txt'));
    await waitForText(text('error.empty_file.title'));
  });

  test('두 번째 실행은 실행 표시 파일과 로그를 건드리지 않고 끝난다', () => {
    assert.ok(existsSync(join(dataDir, 'running')), '떠 있는 앱의 실행 표시가 없다');
    const log = readFileSync(join(dataDir, 'logs', 'moon-page.log'), 'utf8');
    assert.equal(log.split(`시작 ${version}`).length - 1, 1, `한 번만 시작했어야 한다:\n${log}`);
  });

  test('연 뒤에도 원본 폴더에 새 파일이 없다', () => {
    assert.deepEqual(readdirSync(novels).sort(), ['둘째 책.txt', '빈 책.txt', '첫 책.txt'].sort());
  });
});

test('앱을 켜면서 넘긴 파일이 열린다', async () => {
  const dataDir = makeDataDir();
  const novels = makeDataDir();
  const novel = join(novels, '첫 책.txt');
  writeFileSync(novel, '제1화 등대\n\n바람이 등대를 지나갔다.\n');
  await waitForNoApp();
  // WebDriver는 앱 인자를 `--`로 시작하는 플래그로 바꾼다. 직접 띄우고, 화면이 책을 연 것은 로그로 본다.
  const app = spawn(application, [novel], {
    stdio: 'ignore',
    env: { ...process.env, MOON_PAGE_DATA_DIR: dataDir },
  });
  try {
    const log = join(dataDir, 'logs', 'moon-page.log');
    const read = () => (existsSync(log) ? readFileSync(log, 'utf8') : '');
    for (let i = 0; i < 120 && !read().includes('책 1을 1로 열었다'); i++) {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    assert.match(read(), /책 1을 1로 열었다: UTF-8/);
  } finally {
    app.kill();
    await waitForNoApp();
    removeDataDir(dataDir);
    removeDataDir(novels);
  }
});

describe('여러 쪽짜리 책을 읽다가 끝낸 실제 앱', () => {
  const windows = process.platform === 'win32';
  let dataDir;
  let novels;
  let novel;
  let app;
  before(() => {
    dataDir = makeDataDir();
    novels = makeDataDir();
    novel = join(novels, '긴 책.txt');
    // 문단마다 한 줄이라 쪽의 첫 문단이 앞쪽에 걸치지 않는다.
    const lines = Array.from({ length: 900 }, (_, i) => `${i + 1}번째 등불이 켜졌다.`);
    writeFileSync(novel, `제1화 등대\n\n${lines.join('\n\n')}\n`);
  });
  afterEach(() => app?.close().catch(() => {})); // 시험이 앱을 이미 끝냈으면 닫을 것이 없다
  after(() => {
    removeDataDir(dataDir);
    removeDataDir(novels);
  });

  /** 지금 쪽에 온전히 보이는 문단의 번호. */
  const shown = () =>
    app.driver.executeScript(`
      const view = document.querySelector('.view')?.getBoundingClientRect();
      if (!view) return [];
      return [...document.querySelectorAll('.clip:not(.hidden) [data-p]')]
        .filter((each) => {
          const { left, right, top, bottom } = each.getBoundingClientRect();
          return left >= view.left - 1 && right <= view.right + 1 && top >= view.top - 1 && bottom <= view.bottom + 1;
        })
        .map((each) => parseInt(each.textContent, 10))
        .filter(Boolean);
    `);
  /** 앱을 켜고 책을 연다. 처음 보인 쪽을 돌려준다. */
  const open = async () => {
    app = await launchApp(dataDir);
    await app.driver.wait(until.elementLocated(By.css('h1')), 15_000);
    await promisify(execFile)(application, [novel], {
      timeout: 15_000,
      env: { ...process.env, MOON_PAGE_DATA_DIR: dataDir },
    });
    await app.driver.wait(async () => (await shown()).length > 0, 15_000, '책이 열리지 않았다');
    await app.driver.executeAsyncScript(
      'const done = arguments[0]; document.fonts.ready.then(() => done());',
    );
    return shown();
  };
  const press = (key) => app.driver.actions().sendKeys(key).perform();
  /** 넘긴 쪽의 첫 문단. */
  const turn = async (key = Key.PAGE_DOWN) => {
    const [before] = await shown();
    await press(key);
    await app.driver.wait(async () => (await shown())[0] !== before, 15_000, '넘어가지 않았다');
    return (await shown())[0];
  };
  const assertShown = (page, paragraph) =>
    assert.ok(page.includes(paragraph), `${paragraph}번째 문단이 없는 쪽이 열렸다: ${page}`);

  test('넘기고 1초 뒤 강제로 끝내도 그 쪽에서 다시 열린다', async () => {
    await open();
    for (let i = 0; i < 3; i++) await turn();
    const last = await turn();
    await app.driver.sleep(1_000);
    const [command, ...args] = windows
      ? ['taskkill', '/F', '/IM', 'moon-page.exe']
      : ['pkill', '-KILL', '-x', 'moon-page'];
    execFileSync(command, args);
    await waitForNoApp();
    await app.close().catch(() => {});
    assert.ok(existsSync(join(dataDir, 'running')), '정상 종료했다');

    assertShown(await open(), last);
  });

  /** 닫은 앱의 책을 어제 낮 12시에 읽은 것으로 적는다. */
  const readYesterday = () => {
    const noon = new Date();
    noon.setDate(noon.getDate() - 1);
    noon.setHours(12, 0, 0, 0);
    const db = new DatabaseSync(join(dataDir, 'library.db'));
    try {
      // 둘 가운데 늦은 것을 책에서 떠난 때로 본다.
      for (const column of ['book SET last_opened_at', 'reading_position SET updated_at']) {
        const { changes } = db.prepare(`UPDATE ${column} = ?`).run(noon.getTime());
        assert.equal(changes, 1, `고친 줄의 수: ${column}`);
      }
    } finally {
      db.close();
    }
  };
  /** 어디서 이어 읽는지 알리는 글에 적힌 때. 알리지 않았으면 빈 글이다. */
  const toldWhen = async () => {
    // 알릴지는 장 이름을 받을 때까지 정해진다. 알림이 없으면 그 자리에 장 이름이 나온다.
    const told = await app.driver.wait(
      () =>
        app.driver.executeScript(
          `
            const toast = document.querySelector('.toast > span');
            if (toast) return { said: toast.innerText };
            const chapter = document.querySelector('main > p > .chapter')?.textContent;
            return chapter && chapter !== arguments[0] ? { said: '' } : null;
          `,
          text('reader.pending'),
        ),
      15_000,
      '알림도 장 이름도 나오지 않았다',
    );
    if (told.said) assert.ok(told.said.endsWith(text('resumed.from')), told.said);
    return told.said.split(text('reader.separator'))[0];
  };

  // 창을 닫는 메시지는 Windows에서만 보낼 수 있다.
  test('넘기자마자 창을 닫아도 그 쪽에서 다시 열린다', { skip: !windows }, async () => {
    await open();
    const told = [];
    for (let i = 0; i < 3; i++) {
      // 넘길 쪽을 미리 보고 돌아와, 넘긴 뒤에는 아무것도 기다리지 않고 닫는다.
      const last = await turn();
      await turn(Key.PAGE_UP);
      await app.driver.sleep(1_000);
      const closer = spawn('powershell', [
        '-NoProfile',
        '-Command',
        `$app = Get-Process moon-page
         "창 $($app.MainWindowHandle)"
         $null = [Console]::In.ReadLine()
         $app.CloseMainWindow()`,
      ]);
      await once(closer.stdout, 'data');
      await press(Key.PAGE_DOWN);
      closer.stdin.end('\n');
      await waitForNoApp();
      await app.close().catch(() => {});
      assert.ok(!existsSync(join(dataDir, 'running')), '정상 종료하지 않았다');

      if (i === 1) readYesterday();
      assertShown(await open(), last);
      told.push(await toldWhen());
    }
    // 어제 읽은 책에만 알린다. 그 책도 닫고 바로 열면 알리지 않는다(#225).
    assert.deepEqual(told, ['', '어제 오후 12:00', '']);
  });

  // 스크롤은 멈춘 뒤에 알리므로, 창을 닫을 때 아직 알리지 않은 자리가 있다.
  test('스크롤하자마자 창을 닫아도 그 자리에서 다시 열린다', { skip: !windows }, async () => {
    app = await launchApp(dataDir);
    await app.driver.wait(until.elementLocated(By.css('h1')), 15_000);
    const patch = { 'reader.mode': 'scroll' };
    assert.equal((await invoke(app.driver, 'settings_set', { patch })).error, undefined);
    await app.close();

    /** 맨 위에 온전히 보이는 문단의 번호. */
    const top = () =>
      app.driver.executeScript(`
        const scroller = document.querySelector('.scroller');
        if (!scroller) return null;
        const { top } = scroller.getBoundingClientRect();
        const first = [...scroller.querySelectorAll('[data-p]')].find(
          (each) => each.getBoundingClientRect().top >= top - 1,
        );
        return first ? parseInt(first.textContent, 10) : null;
      `);
    const openScrolling = async () => {
      app = await launchApp(dataDir);
      await app.driver.wait(until.elementLocated(By.css('h1')), 15_000);
      await promisify(execFile)(application, [novel], {
        timeout: 15_000,
        env: { ...process.env, MOON_PAGE_DATA_DIR: dataDir },
      });
      await app.driver.wait(async () => (await top()) !== null, 15_000, '책이 열리지 않았다');
      await app.driver.executeAsyncScript(
        'const done = arguments[0]; document.fonts.ready.then(() => done());',
      );
    };
    await openScrolling();
    for (let i = 0; i < 3; i++) {
      await app.driver.sleep(1_000);
      const before = await top();
      const closer = spawn('powershell', [
        '-NoProfile',
        '-Command',
        `$app = Get-Process moon-page
         "창 $($app.MainWindowHandle)"
         $null = [Console]::In.ReadLine()
         $app.CloseMainWindow()`,
      ]);
      await once(closer.stdout, 'data');
      // 옮긴 뒤에도 조금씩 흔들어, 닫기가 늦게 닿아도 멈춘 것으로 보고 알리지 않게 한다.
      await app.driver.executeScript(`
        const scroller = document.querySelector('.scroller');
        scroller.scrollTop += 700;
        const { scrollTop } = scroller;
        let moved = 0;
        setInterval(() => {
          moved = 3 - moved;
          scroller.scrollTop = scrollTop + moved;
        }, 50);
      `);
      const last = await top();
      closer.stdin.end('\n');
      const closing = Date.now();
      await waitForNoApp();
      const took = Date.now() - closing;
      await app.close().catch(() => {});
      assert.ok(!existsSync(join(dataDir, 'running')), '정상 종료하지 않았다');
      assert.ok(took < 5_000, `닫는 데 ${took}ms 걸렸다`);

      await openScrolling();
      assert.ok(last > before, `스크롤하지 않았다: ${before} → ${last}`);
      const now = await top();
      assert.ok(Math.abs(now - last) <= 1, `${last}번째에서 닫았는데 ${now}번째에서 열렸다`);
    }
  });
});

/** 화면 바탕색이 바뀌기를 기다린다. */
async function waitForBackground(driver, expected, message) {
  const read = () =>
    driver.executeScript('return getComputedStyle(document.documentElement).backgroundColor');
  await driver
    .wait(async () => (await read()) === expected, 15_000)
    .catch(async () => assert.equal(await read(), expected, message));
}

describe('사용자 글꼴을 고른 실제 앱', () => {
  // 앱에 넣은 마루 부리(SIL OFL 1.1)를 불러온 것으로 한다. 이름은 내용의 BLAKE3다(docs/architecture.md 6.2절).
  const source = new URL('../../public/fonts/maruburi/MaruBuri-Regular.otf', import.meta.url);
  const fileName = 'b9f14dfab8f1bc969f42793b1d6a73752e2b86a5856fa82bc20cb1911563021d.otf';
  let dataDir;
  let app;
  before(async () => {
    dataDir = makeDataDir();
    // 저장소는 앱이 만든다.
    app = await launchApp(dataDir);
    await invoke(app.driver, 'settings_get');
    await app.close();
    app = undefined;
    const db = new DatabaseSync(join(dataDir, 'library.db'));
    db.prepare('INSERT INTO font VALUES (?, ?, ?, ?)').run(1, '지어낸 글꼴', fileName, 1);
    db.prepare('INSERT INTO setting VALUES (?, ?)').run('typo.font', '{"user":1}');
    db.close();
    mkdirSync(join(dataDir, 'fonts'), { recursive: true });
    copyFileSync(source, join(dataDir, 'fonts', fileName));
  });
  afterEach(() => app?.close());
  after(() => removeDataDir(dataDir));

  const loaded = () =>
    app.driver.executeScript(
      "return [...document.fonts].some((font) => /user-font-1/.test(font.family) && font.status === 'loaded')",
    );

  test('복사본을 웹뷰가 불러온다', async () => {
    app = await launchApp(dataDir);
    await app.driver.wait(loaded, 15_000, '글꼴을 불러오지 못했다');
  });

  test('복사본이 없어졌으면 앱이 뜨고 알린다', async () => {
    rmSync(join(dataDir, 'fonts', fileName));
    app = await launchApp(dataDir);
    // 앞의 시험이 앱을 끝낸 방식 때문에 다른 띠도 함께 뜰 수 있다.
    const notice = By.xpath(
      `//*[contains(@class, 'band')][contains(., '${text('font_unusable.title')}')]`,
    );
    await app.driver.wait(until.elementLocated(notice), 15_000, '알리지 않았다');
    assert.equal(await loaded(), false);
  });
});

// docs/DESIGN.md 3.1절의 --bg
const lightBackground = 'rgb(251, 248, 241)';
const darkBackground = 'rgb(30, 27, 23)';

describe('실제 앱의 테마', () => {
  let dataDir;
  let app;
  before(() => {
    dataDir = makeDataDir();
  });
  after(() => removeDataDir(dataDir));
  afterEach(() => app?.close());

  test('시작할 때 저장소 오류가 있으면 화면에 알린다', async () => {
    const broken = makeDataDir();
    const db = new DatabaseSync(join(broken, 'library.db'));
    db.exec('PRAGMA user_version = 99');
    db.close();
    try {
      app = await launchApp(broken);
      const title = await app.driver.wait(
        until.elementLocated(By.css('dialog[open] h2')),
        15_000,
        '오류 대화 상자가 뜨지 않았다',
      );
      assert.equal(await title.getText(), text('error.db_newer.title'));
    } finally {
      await app?.close();
      app = undefined;
      removeDataDir(broken);
    }
  });

  test('설정 시트에서 고른 테마로 다시 켜진다', async () => {
    app = await launchApp(dataDir);
    const button = By.css(`button[aria-label="${text('settings.open')}"]`);
    await (await app.driver.wait(until.elementLocated(button), 15_000)).click();
    const sepia = By.css('input[type="radio"][value="sepia"]');
    await (await app.driver.wait(until.elementLocated(sepia), 15_000)).click();
    const sepiaBackground = 'rgb(241, 231, 208)';
    await waitForBackground(app.driver, sepiaBackground, '고른 테마가 화면에 적용되지 않았다');
    // 화면은 저장이 끝나기 전에 바뀐다. 드라이버는 창을 닫는 길을 거치지 않고 앱을 끝낸다.
    await app.driver.wait(
      async () => (await invoke(app.driver, 'settings_get')).value?.['theme.name'] === 'sepia',
      15_000,
      '고른 테마가 저장되지 않았다',
    );
    await app.close();

    app = await launchApp(dataDir);
    await waitForBackground(app.driver, sepiaBackground, '다시 켜니 고른 테마가 아니다');
  });

  /**
   * 웹뷰가 앱 창 위에 띄운 창의 수. 펼친 목록과 색 고르기 창은 DOM에 없어 Windows에서 센다.
   *
   * 도움말 풍선도 같은 종류의 창이지만 마우스를 통과시킨다(WS_EX_TRANSPARENT). 그것은 세지 않는다.
   */
  const popups = () =>
    Number(
      powershell(`$ErrorActionPreference = 'Stop'
        $native = Add-Type -Name Popup -Namespace Moon -PassThru -MemberDefinition '
          [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string name, string title);
          [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr window);
          [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr window, uint relation);
          [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr window, int index);
          [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);'
        $app = (Get-Process moon-page).Id
        $count = 0
        $window = [IntPtr]::Zero
        while (($window = $native::FindWindowEx([IntPtr]::Zero, $window, 'Chrome_WidgetWin_1', [NullString]::Value)) -ne [IntPtr]::Zero) {
          $owner = 0
          $null = $native::GetWindowThreadProcessId($native::GetWindow($window, 4), [ref]$owner)
          $transparent = $native::GetWindowLong($window, -20) -band 0x20
          if ($owner -eq $app -and $native::IsWindowVisible($window) -and -not $transparent) { $count++ }
        }
        $count`),
    );

  // 펼친 목록과 색 고르기 창은 웹뷰가 그린다. Windows의 WebView2에서만 확인한다.
  for (const [name, selector] of [
    ['고르기 상자의 목록', 'aside select'],
    ['색 고르기 창', 'aside input[type="color"]'],
  ]) {
    test(
      `${name}에서 누른 Esc는 설정 시트를 닫지 않는다`,
      { skip: process.platform !== 'win32' },
      async () => {
        app = await launchApp();
        const { driver } = app;
        const button = By.css(`button[aria-label="${text('settings.open')}"]`);
        await driver.wait(until.elementLocated(button), 15_000);
        // OS를 따르며 밝을 때와 어두울 때 모두 사용자 색을 쓰면 두 컨트롤이 함께 보인다.
        const { error } = await invoke(driver, 'settings_set', {
          patch: { 'theme.light_pair': 'custom', 'theme.dark_pair': 'custom' },
        });
        assert.equal(error, undefined);
        await driver.navigate().refresh();
        await (await driver.wait(until.elementLocated(button), 15_000)).click();
        const control = await driver.wait(until.elementLocated(By.css(selector)), 15_000);
        const sheets = async () => (await driver.findElements(By.css('aside'))).length;

        // 드라이버는 시트 바닥 줄에 가린 컨트롤도 화면에 있는 것으로 보고 스크롤하지 않는다.
        await driver.executeScript("arguments[0].scrollIntoView({ block: 'center' })", control);
        assert.equal(popups(), 0, '누르기 전에 이미 열린 것이 있다');
        await control.click();
        // 색 고르기 창은 누른 뒤 늦게 뜬다. 뜨기 전에 보낸 Esc는 사라진다.
        await driver.wait(() => popups() === 1, 15_000, `${name}이 열리지 않았다`);
        // 앱을 켜고 처음 연 색 고르기 창은 보인 뒤에도 잠시 Esc를 놓친다. 재 보니 0.17초까지 놓치고 0.57초부터
        // 들었다. 준비된 때를 알 방법이 없어 넉넉히 기다린다.
        await driver.sleep(1_000);
        assert.equal(popups(), 1, `Esc를 보내기 전에 ${name}이 저절로 닫혔다`);
        await driver.actions().sendKeys(Key.ESCAPE).perform();
        await driver.wait(() => popups() === 0, 15_000, `첫 Esc로 ${name}이 닫혀야 한다`);
        await driver.sleep(500);
        assert.equal(await sheets(), 1, '열린 것만 닫혀야 하는데 시트까지 닫혔다');

        await driver.actions().sendKeys(Key.ESCAPE).perform();
        await driver.wait(
          async () => (await sheets()) === 0,
          15_000,
          '다음 Esc로 시트가 닫혀야 한다',
        );
      },
    );
  }
});

// 이 PC의 Windows 설정을 바꾸므로 CI에서만 돈다.
describe(
  'Windows의 앱 밝기 설정',
  { skip: !(process.env.CI && process.platform === 'win32') },
  () => {
    const key = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize';
    let original;
    let app;

    const powershell = (script) =>
      execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], {
        encoding: 'utf8',
      }).trim();

    /** 설정 앱처럼 레지스트리 값을 바꾸고 모든 창에 알린다. */
    const setLightApps = (value) =>
      powershell(`
        $ErrorActionPreference = 'Stop'
        New-ItemProperty -Path '${key}' -Name AppsUseLightTheme -Value ${value} -PropertyType DWord -Force | Out-Null
        $native = Add-Type -Name Native -Namespace Moon -PassThru -MemberDefinition '
          [DllImport("user32.dll", CharSet = CharSet.Unicode)]
          public static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr wParam, string lParam, uint flags, uint timeout, out IntPtr result);'
        $result = [IntPtr]::Zero
        $native::SendMessageTimeout([IntPtr]0xffff, 0x1A, [IntPtr]::Zero, 'ImmersiveColorSet', 2, 1000, [ref]$result) | Out-Null
      `);

    before(() => {
      powershell(`if (-not (Test-Path '${key}')) { New-Item -Path '${key}' -Force | Out-Null }`);
      original = powershell(
        `(Get-ItemProperty -Path '${key}' -Name AppsUseLightTheme -ErrorAction SilentlyContinue).AppsUseLightTheme`,
      );
      setLightApps(1);
    });
    after(async () => {
      await app?.close();
      setLightApps(original || 1);
    });

    test('바꾸면 앱을 다시 켜지 않아도 테마가 바뀐다', async () => {
      app = await launchApp();
      await waitForBackground(app.driver, lightBackground, '밝게로 시작하지 않았다');
      setLightApps(0);
      await waitForBackground(app.driver, darkBackground, '어둡게로 바뀌지 않았다');
      setLightApps(1);
      await waitForBackground(app.driver, lightBackground, '밝게로 돌아오지 않았다');
    });
  },
);

describe('처음 책을 여는 실제 앱', () => {
  let dataDir;
  let novels;
  let novel;
  let app;
  before(() => {
    dataDir = makeDataDir();
    novels = makeDataDir();
    novel = join(novels, '장이 셋인 책.txt');
    const chapters = ['등대', '항구', '정류장'].map((name, i) => {
      const lines = Array.from({ length: 60 }, (_, n) => `${name}에서 ${n + 1}번째 밤이 지났다.`);
      return `제${i + 1}화 ${name}\n\n${lines.join('\n\n')}`;
    });
    writeFileSync(novel, `${chapters.join('\n\n')}\n`);
  });
  afterEach(() => app?.close());
  after(() => {
    removeDataDir(dataDir);
    removeDataDir(novels);
  });

  const guide = By.xpath(`//button[normalize-space()='${text('reader.guide.close')}']`);
  const waitFor = (css, pattern) =>
    app.driver.wait(
      async () => {
        const [found] = await app.driver.findElements(By.css(css));
        return found && pattern.test(await found.getText().catch(() => ''));
      },
      15_000,
      `${css}가 ${pattern}이 아니다`,
    );
  const open = async () => {
    app = await launchApp(dataDir);
    await app.driver.wait(until.elementLocated(By.css('h1')), 15_000);
    await promisify(execFile)(application, [novel], {
      timeout: 15_000,
      env: { ...process.env, MOON_PAGE_DATA_DIR: dataDir },
    });
  };
  const press = (...keys) => {
    const actions = app.driver.actions();
    for (const key of keys) actions.keyDown(key);
    for (const key of [...keys].reverse()) actions.keyUp(key);
    return actions.perform();
  };

  test('안내를 한 번 보이고, 목차로 옮긴 뒤 원래 자리로 돌아온다', async () => {
    await open();
    await (await app.driver.wait(until.elementLocated(guide), 15_000)).click();
    await waitFor('main > p', /^제1화 등대\s*·\s*0%$/);

    await press(Key.CONTROL, 't');
    const third = By.xpath("//aside//button[contains(., '제3화 정류장')]");
    await (await app.driver.wait(until.elementLocated(third), 15_000)).click();
    await waitFor('main > p', /^제3화 정류장/);
    await press(Key.ALT, Key.ARROW_LEFT);
    await waitFor('main > p', /^제1화 등대\s*·\s*0%$/);
  });

  test('북마크는 껐다 켜도 남고, 고르면 그 자리로 간다', async () => {
    const before = readFileSync(novel);
    await open();
    await waitFor('main > p', /^제1화 등대/);
    await press(Key.CONTROL, Key.END);
    await waitFor('main > p', /^제3화 정류장/);
    await press(Key.CONTROL, 'b');
    const lit = By.css('[role="toolbar"] [aria-pressed="true"]');
    await app.driver.wait(until.elementLocated(lit), 15_000);
    await press(Key.CONTROL, Key.HOME);
    await waitFor('main > p', /^제1화 등대/);
    await app.close();

    await open();
    await waitFor('main > p', /^제1화 등대/);
    await press(Key.CONTROL, Key.SHIFT, 'b');
    await waitFor('aside .go', /제3화 정류장[^]*정류장에서/);
    await app.driver.findElement(By.css('aside .go')).click();
    await waitFor('main > p', /^제3화 정류장/);
    assert.deepEqual(readFileSync(novel), before, '원본이 바뀌었다');
  });

  test('다시 켜면 안내하지 않는다', async () => {
    await open();
    await waitFor('main > p', /^제1화 등대/);
    await app.driver.sleep(1_000);
    assert.deepEqual(await app.driver.findElements(guide), []);
  });
});
