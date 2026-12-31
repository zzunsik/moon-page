// NVDA가 실제 앱에서 읽는 말(NF-A11Y-08, NF-A11Y-13, #46). NVDA를 켜고 끄므로 CI에서만 돈다.
// NVDA와 Guidepup은 이 폴더의 package.json으로만 받는다. 준비하는 명령은 ci.yml의 smoke job에 있다.

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { promisify } from 'node:util';
import { By, until } from 'selenium-webdriver';
import { readingLines } from '../../../src/lib/reader/reading-lines.ts';
import { text } from '../../../src/lib/strings/ko.ts';
import { cleanUp } from '../clean-up.mjs';
import { powershell } from '../connections.mjs';
import { application, launchApp, makeDataDir, removeDataDir } from '../launch.mjs';
import { addManyBooks, drawnBooks, scrollToBook } from '../many-books.mjs';
import { invoke, openBook, shown, writeBook } from '../reading.mjs';

const ci = Boolean(process.env.CI) && process.platform === 'win32';

// 지어낸 책.
const paragraphs = Array.from(
  { length: 40 },
  (_, i) => `${i + 1}번째 등불이 켜졌다. 노인은 말없이 찻잔을 내려놓았다. 바람이 창틀을 두드렸다.`,
);
const chapters = ['제1화 켜진 등불', '제2화 닫힌 창', '제3화 빈 찻잔'];

/** 앱의 창을 맨 앞으로 가져온다. NVDA는 앞에 있는 창을 읽는다. */
const bringToFront = () =>
  powershell(`
    $native = Add-Type -PassThru -Name Front -Namespace Moon -MemberDefinition '
      [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
      [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();'
    $window = (Get-Process moon-page).MainWindowHandle
    [void]$native::SetForegroundWindow($window)
    $native::GetForegroundWindow() -eq $window`);

describe('NVDA가 읽는 말', { skip: !ci }, () => {
  let nvda;
  let app;
  let dataDir;
  let novels;
  before(async () => {
    ({ nvda } = await import('@guidepup/guidepup'));
    dataDir = makeDataDir();
    novels = makeDataDir();
    const book = join(novels, '정류장.txt');
    writeFileSync(book, chapters.map((name) => [name, ...paragraphs].join('\n\n')).join('\n\n\n'));

    app = await launchApp(dataDir);
    await click('update.ask.no');
    await promisify(execFile)(application, [book], {
      timeout: 15_000,
      env: { ...process.env, MOON_PAGE_DATA_DIR: dataDir },
    });
    await click('reader.guide.close');
    await nvda.start();
    assert.equal(bringToFront(), 'True');
    // 켠 직후의 키는 아무 말 없이 지나가기도 한다.
    for (let i = 0; i < 10 && !(await nvda.lastSpokenPhrase()); i++) await nvda.next();
    await enterDocument();
  });
  after(() =>
    cleanUp(
      // NVDA가 뜨지 못했으면 끄는 것도 실패한다. 그래도 앱은 닫아야 시험이 끝난다.
      () => nvda?.stop().catch((error) => console.error(error)),
      () => app?.close(),
      () => dataDir && removeDataDir(dataDir),
      () => novels && removeDataDir(novels),
    ),
  );

  async function click(key) {
    const locator = By.xpath(`//button[normalize-space()='${text(key)}']`);
    const button = await app.driver.wait(until.elementLocated(locator), 15_000, `없다: ${key}`);
    await button.click();
  }

  /**
   * NVDA의 초점을 웹 문서 안에 둔다. 켠 직후에는 초점이 아직 문서 밖에 있을 때가 많고, 그때는 장 제목을 다르게 나눠
   * 읽는다(#273). 서랍을 열어 문서 안의 요소를 읽는지 보고, 서랍과 막대를 도로 닫는다.
   */
  async function enterDocument() {
    await press('Control+t');
    const heard = await nvda.lastSpokenPhrase();
    console.log(`문서에 들어가며 읽은 말: ${heard}`);
    assert.ok(heard.includes('정류장, dialog'), `서랍을 읽지 않았다: ${heard}`);
    for (const css of ['aside', '[role="toolbar"]']) {
      await press('Escape');
      const gone = () => app.driver.executeScript(`return !document.querySelector('${css}')`);
      await app.driver.wait(gone, 5_000, `닫히지 않았다: ${css}`);
    }
  }

  /** `action`을 하는 동안 NVDA가 말한 것. NVDA가 숫자 뒤에 넣는 빈칸은 뺀다. */
  async function spoken(t, action) {
    await nvda.clearSpokenPhraseLog();
    await action();
    const phrases = await nvda.spokenPhraseLog();
    t.diagnostic(phrases.join(' | '));
    return phrases.map((phrase) => phrase.replace(/\s/g, ''));
  }
  /** 키를 누르고 이어지는 말까지 모두 듣는다. */
  const press = (key) => nvda.press(key, { capture: true });

  /** `parts`가 이 차례로 들어 있는지 본다. */
  function hears(phrases, ...parts) {
    const all = phrases.join('|');
    let from = 0;
    for (const part of parts) {
      const at = all.indexOf(part.replace(/\s/g, ''), from);
      assert.notEqual(at, -1, `"${part}"을 읽지 않았다: ${all}`);
      from = at + 1;
    }
  }

  test('장 제목으로 옮겨 가고 본문을 문단 하나씩 읽는다', async (t) => {
    // NVDA의 탐색 키다. 문서의 처음으로 가서 2단계 제목을 찾는다.
    await press('Control+Home');
    hears(await spoken(t, () => press('2')), `${chapters[0]}, heading, level 2`);
    const phrases = await spoken(t, async () => {
      for (let i = 0; i < 4; i++) await nvda.next();
    });
    // 제목은 앞에서 한 번에 읽었다.
    assert.deepEqual(
      phrases,
      paragraphs.slice(0, 4).map((phrase) => phrase.replace(/\s/g, '')),
    );
  });

  test('목차를 열면 서랍의 이름과 지금 장을 읽는다', async (t) => {
    const phrases = await spoken(t, () => press('Control+t'));
    hears(phrases, '정류장, dialog', chapters[0]);
  });

  test('검색칸의 이름과 찾은 수를 읽는다', async (t) => {
    hears(await spoken(t, () => press('Control+f')), text('search.query'), 'edit');
    // Guidepup은 한글을 누르지 못한다.
    await app.driver.actions().sendKeys('찻잔').perform();
    const count = chapters.length * paragraphs.length + 1;
    hears(await spoken(t, () => press('Enter')), text('search.done', { count }));
  });

  test('설정의 묶음과 컨트롤의 값을 읽는다', async (t) => {
    hears(await spoken(t, () => press('Control+,')), '보기 설정, dialog');
    const phrases = await spoken(t, async () => {
      for (let i = 0; i < 6; i++) await press('Tab');
    });
    hears(phrases, '글꼴, region', '글자 크기, grouping', '줄 간격, slider, 1.85', '테마, region');
  });

  test('서재의 책을 제목과 진행률로 읽는다', async (t) => {
    await press('Escape');
    await press('Control+w');
    const phrases = await spoken(t, async () => {
      for (let i = 0; i < 6; i++) await press('Tab');
    });
    hears(phrases, '모든 책, list', '정류장', '퍼센트', 'button');
  });

  const run = (script) => app.driver.executeScript(script);
  const cell = 'main li .open';
  /** 읽기 화면에서 서재로 돌아와 책 칸에 초점을 둔다. */
  const toCell = async () => {
    if (!(await run(`return !!document.querySelector('${cell}')`))) await press('Control+w');
    await app.driver.wait(until.elementLocated(By.css(cell)), 5_000, '서재로 돌아오지 않았다');
    await run(`document.activeElement.blur(); document.querySelector('${cell}').focus()`);
    await setTimeout(1000);
  };

  test('초점이 간 책이 골라지고, 고른 책이라고 읽는다', async (t) => {
    await toCell();
    assert.equal(await run(`return document.activeElement.ariaCurrent`), 'true');
    // 정보 칸으로 갔다가 돌아온다.
    await press('Tab');
    hears(await spoken(t, () => press('Shift+Tab')), '정류장', 'current');
  });

  // 웹뷰는 NVDA의 누르기를 마우스처럼 보낸다(click의 detail이 1). 고르기만 하면 책을 열 길이 없다(#238).
  test('책 칸에서 Enter나 Space를 누르면 책이 열린다', async (t) => {
    for (const key of ['Enter', 'Space']) {
      await toCell();
      await run(`
        window.pressed = [];
        for (const type of ['keydown', 'mousedown', 'click', 'dblclick']) {
          addEventListener(type, ({ detail, key }) => pressed.push([type, key ?? detail]), true);
        }`);
      await press(key);
      const opened = () => run(`return !!document.querySelector('main [data-p]')`);
      await app.driver.wait(opened, 5_000).catch(() => {});
      t.diagnostic(`${key}: ${JSON.stringify(await run('return window.pressed'))}`);
      assert.ok(await opened(), `${key}로 책이 열리지 않았다`);
    }
    await press('Control+w');
  });

  // 100칸을 넘으면 화면 근처의 칸만 그린다(#132). 화살표로 가는 동안 새 줄을 그리고 지난 줄을 지운다.
  // 탐색 모드의 화살표는 NVDA가 쓰므로 초점 모드로 바꾼다.
  test('책이 많은 서재의 가운데에서도 다음 책을 차례로 읽는다', async (t) => {
    const count = await addManyBooks(app.driver, dataDir, novels);
    await scrollToBook(app.driver, 50);
    await app.driver.executeScript(
      `document.querySelector('main li[aria-posinset="50"] .open').focus()`,
    );
    const drawn = await drawnBooks(app.driver);
    assert.ok(drawn.length < count, `${drawn.length}칸을 모두 그렸다`);
    const next = drawn.filter(({ position }) => position > 50 && position <= 60);
    assert.equal(next.length, 10);
    const mode = nvda.keyboardCommands.toggleBetweenBrowseAndFocusMode;
    await nvda.perform(mode, { capture: true });
    const phrases = await spoken(t, async () => {
      for (let i = 0; i < 10; i++) await press('Right');
    });
    await nvda.perform(mode, { capture: true });
    hears(phrases, ...next.map(({ title }) => title));
  });

  // NVDA가 긴 문단을 나누는 자리를 앱도 똑같이 센다. NVDA가 규칙을 바꾸면 여기서 실패한다(#212).
  test('긴 문단의 중간에서 다시 열면 보이는 줄에서 앞뒤로 한 줄씩 이어 읽는다', async (t) => {
    const path = join(novels, '긴 골목.txt');
    // 문단마다 200자쯤이고, 셋에 하나는 안에서 줄을 바꾼다.
    const body = Array.from({ length: 12 }, (_, i) =>
      Array.from(
        { length: 7 },
        (_, k) => `${i * 7 + k + 1}번 등불이 켜지고 노인은 찻잔을 내려놓았다.`,
      ).join(i % 3 === 2 ? '\n' : ' '),
    );
    writeFileSync(path, ['제1화 긴 골목', ...body].join('\n\n'));
    const lines = body.flatMap(readingLines).map((line) => line.replace(/\s/g, ''));

    /** 편 쪽과, 그 쪽에 있는 줄의 번호. */
    const shownLines = () =>
      app.driver.executeScript(`
        const view = document.querySelector('.view').getBoundingClientRect();
        const article = document.querySelector('.clip:not(.hidden) article');
        const inside = ({ left }) => left >= view.left - 1 && left < view.right;
        const lines = [...article.querySelectorAll('[data-line]')];
        return {
          page: article.style.transform,
          lines: lines.flatMap((line, i) => ([...line.getClientRects()].some(inside) ? [i] : [])),
          middle: lines.findIndex((line) => inside(line.getClientRects()[0])) > 0 &&
            !!lines.find((line) => inside(line.getClientRects()[0])).previousSibling,
        };`);
    await press('Control+w');
    await openBook(app.driver, dataDir, path);
    let before = await shownLines();
    for (let i = 0; i < 6 && (i === 0 || !before.middle); i++) {
      await app.driver.executeScript(`
        document.body.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'PageDown', code: 'PageDown', bubbles: true }),
        );`);
      await setTimeout(500);
      before = await shownLines();
    }
    assert.ok(before.middle, '문단의 중간에서 시작하는 쪽이 없다');

    for (const [key, step] of [
      ['Down', 1],
      ['Up', -1],
    ]) {
      await press('Control+w');
      await openBook(app.driver, dataDir, path);
      assert.equal(bringToFront(), 'True');
      // NVDA가 새 글을 받아들이고, 초점을 받은 줄을 읽을 때까지 기다린다.
      await setTimeout(3000);
      const { page, lines: seen } = await shownLines();
      assert.equal(page, before.page, '다시 열면 읽던 쪽이다');
      const phrases = [];
      for (let i = 1; i <= 4; i++) {
        phrases.push((await spoken(t, () => press(key))).join(''));
        const now = await shownLines();
        const at = seen[0] + i * step;
        assert.ok(now.lines.includes(at), `${key} ${i}번: 읽는 줄이 화면에 없다`);
        if (seen.includes(at)) assert.equal(now.page, page, `${key} ${i}번: 쪽이 바뀌었다`);
      }
      assert.deepEqual(
        phrases,
        [1, 2, 3, 4].map((i) => lines[seen[0] + i * step]),
      );
    }
  });

  // 막대나 패널을 닫을 때 `main`에 초점을 주면 NVDA가 책 제목으로 가서, 다음 ↓에 장의 첫 쪽으로 돌아간다(#216).
  test('옮기거나 막대와 패널을 닫은 뒤 보이는 자리부터 이어 읽는다', async (t) => {
    const run = (script) => app.driver.executeScript(script);
    const gone = (css) =>
      app.driver.wait(
        () => run(`return !document.querySelector('${css}')`),
        5_000,
        `닫히지 않았다: ${css}`,
      );
    /** 앱의 단축키. 탐색 모드의 NVDA가 가로채지 않게 웹뷰에 바로 넣는다. */
    const key = async (name, ctrlKey = false) => {
      await app.driver.executeScript(
        `const [key, ctrlKey] = arguments;
         const code = key.length === 1 ? 'Key' + key.toUpperCase() : key;
         document.activeElement.dispatchEvent(
           new KeyboardEvent('keydown', { key, code, ctrlKey, bubbles: true, cancelable: true }),
         );`,
        name,
        ctrlKey,
      );
      await setTimeout(700);
    };
    await press('Control+w');
    await openBook(app.driver, dataDir, writeBook(novels, '돌다리'));
    assert.equal(bringToFront(), 'True');

    /** 둘째 장의 둘째 쪽으로 간다. */
    const toMiddle = async () => {
      await key('Home', true);
      await key('PageDown', true);
      await key('PageDown');
      return shown(app.driver);
    };
    const next = async (count) =>
      spoken(t, async () => {
        for (let i = 0; i < count; i++) await press('Down');
      });

    for (const [open, css] of [
      [() => key('Enter'), '[role="toolbar"]'],
      [() => key('t', true), 'aside'],
    ]) {
      const [first] = await toMiddle();
      assert.ok(first > 41, `둘째 장의 둘째 쪽이 아니다: ${first}`);
      await open();
      await press('Escape');
      await gone(css);
      if (css === 'aside') {
        await press('Escape');
        await gone('[role="toolbar"]');
      }
      await setTimeout(1500);
      hears(await next(1), `${first + 1}번째 등불`);
      assert.equal((await shown(app.driver))[0], first, `${css}: 쪽이 바뀌었다`);
    }

    await toMiddle();
    await key('t', true);
    await run(`document.querySelectorAll('aside ol button')[2].focus()`);
    await press('Enter');
    await gone('aside');
    await setTimeout(1500);
    // 장 제목에 읽을 줄이 남아 있으면 그것부터 읽는다.
    hears(await next(3), '81번째 등불', '82번째 등불');
    assert.equal((await shown(app.driver))[0], 81);
  });

  // 다음 파일 카드는 마지막 쪽을 넘겨야 나오는데, 탐색 모드에서는 넘기는 키가 앱에 오지 않는다(#204).
  test('작품의 파일을 끝까지 읽으면 다음 파일과 단추를 읽고, Enter로 연다', async (t) => {
    const names = ['가로등 1권', '가로등 2권'];
    // 첫 권을 나중에 열어 둔다.
    for (const name of [...names].reverse()) {
      await openBook(app.driver, dataDir, writeBook(novels, name, { chapters: 1, lines: 3 }));
    }
    const { items } = await invoke(app.driver, 'library_list', { sort: 'title' });
    const books = names.map((name) => items.find(({ title }) => title === name).book);
    await invoke(app.driver, 'work_create', { title: '가로등', books });
    await press('Control+w');
    await openBook(app.driver, dataDir, join(novels, `${names[0]}.txt`));
    assert.equal(bringToFront(), 'True');

    await press('Control+Home');
    const phrases = await spoken(t, async () => {
      // 알림 띠가 떠 있으면 본문보다 먼저 읽혀 몇 번 만에 닿을지 모른다.
      for (let i = 0; i < 15; i++) {
        await nvda.next();
        if ((await nvda.lastSpokenPhrase()).includes(text('next.open'))) break;
      }
    });
    hears(
      phrases,
      `3번째 등불이 ${names[0]}에 켜졌다.`,
      text('next.finished', { name: names[0] }),
      text('next.file', { name: names[1] }),
      `button, ${text('next.open')}`,
    );
    await press('Enter');
    const title = `return document.querySelector('main h1')?.textContent`;
    const opened = async () => (await app.driver.executeScript(title)) === names[1];
    await app.driver.wait(opened, 5_000, '다음 파일이 열리지 않았다');
  });
});
