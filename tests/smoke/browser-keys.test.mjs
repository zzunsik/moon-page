// 웹뷰가 스스로 쓰는 단축키(찾기, 인쇄, 새로 고침)가 앱에서 듣지 않고, 복사, 전체 선택, 창 닫기는 그대로 듣는지 실제
// 키보드로 본다(#211). WebDriver의 키는
// 이런 단축키를 거치지 않는다. 맨 앞의 창이 받으므로 CI의 Windows에서만 돈다.
//
// 웹뷰의 찾기 창은 따로 뜨는 창이라, 열리면 맨 앞의 창이 바뀌고 문서가 초점을 잃는다. 인쇄 창은 앱의 창 안에 떠서 문서의
// 초점만 옮긴다.

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { By, until } from 'selenium-webdriver';
import { text } from '../../src/lib/strings/ko.ts';
import { cleanUp } from './clean-up.mjs';
import { powershell } from './connections.mjs';
import { openInput } from './input.mjs';
import { launchApp, makeDataDir, removeDataDir, waitForNoApp } from './launch.mjs';
import { click, openBook, shown, writeBook } from './reading.mjs';

const ci = Boolean(process.env.CI) && process.platform === 'win32';

describe('웹뷰의 기본 단축키', { skip: !ci }, () => {
  let dataDir;
  let novels;
  let input;
  let app;
  before(async () => {
    dataDir = makeDataDir();
    novels = makeDataDir();
    input = openInput();
    app = await launchApp(dataDir);
    await click(app.driver, 'update.ask.no');
  });
  after(() =>
    cleanUp(
      () => app?.close(),
      () => input?.close(),
      () => dataDir && removeDataDir(dataDir),
      () => novels && removeDataDir(novels),
    ),
  );

  const run = (script, ...args) => app.driver.executeScript(script, ...args);
  const appears = (css) => app.driver.wait(until.elementLocated(By.css(css)), 5_000, css);
  const gone = (css) =>
    app.driver.wait(
      () => run('return !document.querySelector(arguments[0])', css),
      5_000,
      `${css}가 닫히지 않았다`,
    );
  const search = 'aside input';

  /** 키마다 누른 뒤의 모습. 키가 페이지에 왔는지도 적어, 눌리지 않은 키를 막힌 것으로 잘못 보지 않는다. */
  async function pressEach(combos) {
    const seen = {};
    for (const combo of combos) {
      await input.front();
      await run(`
        window.stillHere = true;
        window.came = false;
        addEventListener('keydown', ({ key }) => {
          if (!['Control', 'Shift'].includes(key)) window.came = true;
        }, { capture: true });`);
      await input.press(combo);
      await app.driver.sleep(1_000);
      const [front] = (await input.foreground()).split(' ');
      const page = await run(`
        return { came: window.came === true, reloaded: !window.stillHere,
                 focus: document.hasFocus(), search: document.querySelector('${search}') !== null };`);
      seen[combo] = { front, ...page };
      // 열린 것이 있으면 닫아, 다음 키가 거기로 가지 않게 한다.
      if (front !== 'moon-page' || !page.focus) await input.press('Escape');
      await app.driver.sleep(300);
    }
    return seen;
  }
  const quiet = { front: 'moon-page', came: true, reloaded: false, focus: true, search: false };
  const allQuiet = (combos) => Object.fromEntries(combos.map((combo) => [combo, quiet]));

  const finds = ['Control+F', 'Control+G', 'Control+Shift+G', 'F3', 'Shift+F3'];
  const others = ['Control+P', 'F5', 'Control+R'];

  async function overDialog() {
    await input.front();
    await input.press('F1');
    await appears('dialog[open]');
    assert.deepEqual(await pressEach(finds), allQuiet(finds));
    assert.ok(await run(`return !!document.querySelector('dialog[open]')`), '대화 상자가 닫혔다');
    await input.press('Escape');
    await gone('dialog[open]');
  }

  test('서재에서 찾기가 열리지 않는다', async () => {
    assert.deepEqual(await pressEach(finds), allQuiet(finds));
  });
  test('서재의 대화 상자 위에서 찾기가 열리지 않는다', overDialog);
  test('서재에서 인쇄와 새로 고침이 듣지 않는다', async () => {
    assert.deepEqual(await pressEach(others), allQuiet(others));
  });

  describe('읽기 화면', () => {
    let novel;
    before(async () => {
      novel = writeBook(novels, '정류장');
      await openBook(app.driver, dataDir, novel);
      await click(app.driver, 'reader.guide.close');
    });

    test('찾기 가운데 앱이 쓰지 않는 키는 아무것도 열지 않는다', async () => {
      const unused = ['Control+G', 'Control+Shift+G'];
      assert.deepEqual(await pressEach(unused), allQuiet(unused));
    });
    test('대화 상자 위에서 찾기가 열리지 않는다', overDialog);
    test('Ctrl+F, F3, Shift+F3은 앱의 찾기를 연다', async () => {
      for (const combo of ['Control+F', 'F3', 'Shift+F3']) {
        assert.deepEqual(await pressEach([combo]), { [combo]: { ...quiet, search: true } });
        await input.press('Escape');
        await gone(search);
      }
    });

    test('검색칸에서 편집하는 키가 그대로 듣는다', async () => {
      await input.front();
      await input.press('Control+F');
      const field = await appears(search);
      await input.type('abc');
      for (const [combo, expected] of [
        ['Control+A', 'abc'],
        ['Control+C', 'abc'],
        ['End', 'abc'],
        ['Control+V', 'abcabc'],
        ['Control+Z', 'abc'],
        ['Control+Y', 'abcabc'],
        ['Control+A', 'abcabc'],
        ['Control+X', ''],
        ['Control+V', 'abcabc'],
      ]) {
        await input.press(combo);
        await app.driver.sleep(300);
        assert.equal(await run('return arguments[0].value', field), expected, combo);
      }
      await input.press('Escape');
      await gone(search);
    });

    const selected = () => run('return String(getSelection())');
    /** 고른 글을 Ctrl+C로 복사해 클립보드의 글을 돌려준다. */
    const copy = async () => {
      powershell(`Set-Clipboard 'before'`);
      await input.press('Control+C');
      await app.driver.sleep(500);
      const copied = powershell(
        '[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-Clipboard -Raw',
      );
      return copied.replaceAll('\r\n', '\n').trim();
    };

    test('본문에서 고른 글을 Ctrl+C로 복사한다', async () => {
      await input.front();
      await run(`
        const third = [...document.querySelectorAll('main [data-p]')]
          .find((each) => each.textContent.startsWith('3번째 '));
        getSelection().selectAllChildren(third);`);
      assert.equal((await selected()).trim(), '3번째 등불이 정류장에 켜졌다.');
      assert.equal(await copy(), '3번째 등불이 정류장에 켜졌다.');
    });

    test('본문의 Ctrl+A는 지금 조각의 글을 모두 고르고, 그대로 복사된다', async () => {
      await run('getSelection().removeAllRanges()');
      await input.front();
      await input.press('Control+A');
      await app.driver.sleep(300);
      const numbers = (from) => [...from.matchAll(/(\d+)번째 등불이/g)].map(([, n]) => Number(n));
      // 처음 연 책은 색인 전이라 조각이 장보다 길다. 작은 책은 파일 전체가 조각 하나다(architecture.md 4.1절).
      const drawn = await run(`
        return [...document.querySelectorAll('main .clip:not(.hidden) [data-p]')]
          .map((each) => each.textContent).join('\\n');`);
      const all = numbers(drawn);
      assert.deepEqual(
        all.slice(0, 40),
        Array.from({ length: 40 }, (_, i) => i + 1),
      );
      assert.deepEqual(numbers(await selected()), all);
      assert.deepEqual(numbers(await copy()), all);
      await run('getSelection().removeAllRanges()');
    });

    test('Ctrl+휠에 웹뷰가 확대되지 않는다', async () => {
      const view = () => run('return [devicePixelRatio, innerWidth, innerHeight]');
      const before = await view();
      await input.front();
      await run(`
        window.wheels = [];
        addEventListener('wheel', ({ ctrlKey, deltaY }) => {
          window.wheels.push([ctrlKey, Math.sign(deltaY)]);
        }, { capture: true, passive: true });`);
      const { left, top, right, bottom } = await input.place();
      const middle = [(left + right) / 2, (top + bottom) / 2];
      for (const [delta, sign] of [
        [120, -1],
        [-120, 1],
      ]) {
        await run('window.wheels = []');
        await input.roll(middle, delta, { control: true });
        await app.driver.sleep(500);
        // Ctrl을 누른 휠이 페이지에 와야 확대를 막은 것인지 알 수 있다.
        assert.deepEqual(await run('return window.wheels[0]'), [true, sign]);
        assert.deepEqual(await view(), before, `${delta}만큼 굴린 뒤`);
      }
    });

    // 새로 고쳐지면 서재로 돌아가므로 맨 뒤에 둔다.
    test('인쇄와 새로 고침이 듣지 않는다', async () => {
      assert.deepEqual(await pressEach(others), allQuiet(others));
    });

    // 앱을 끝내므로 맨 뒤에 둔다.
    test('Alt+F4에 앱이 닫히고, 다시 열면 읽던 쪽이 나온다', async () => {
      const first = await shown(app.driver);
      await input.front();
      for (let i = 0; i < 2; i += 1) {
        await input.press('PageDown');
        await app.driver.sleep(500);
      }
      const last = await shown(app.driver);
      assert.ok(last[0] > first[0], `쪽이 넘어가지 않았다: ${first} → ${last}`);
      await input.press('Alt+F4');
      await waitForNoApp();
      const closed = app;
      app = undefined;
      await closed.close().catch(() => {}); // 앱은 이미 끝났다. 드라이버만 닫는다
      assert.ok(!existsSync(join(dataDir, 'running')), '비정상 종료로 남았다');

      app = await launchApp(dataDir);
      await app.driver.wait(until.elementLocated(By.css('h1')), 15_000);
      const page = await run('return document.body.textContent');
      assert.ok(!page.includes(text('recovered.title')), '비정상 종료로 알렸다');
      await openBook(app.driver, dataDir, novel);
      assert.deepEqual(await shown(app.driver), last);
    });
  });
});
