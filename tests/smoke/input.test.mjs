// 실제 앱에 키보드와 마우스로 넣은 입력(#41, #127). 맨 앞의 창이 받으므로 CI의 Windows에서만 돈다.

import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { By, until } from 'selenium-webdriver';
import { text } from '../../src/lib/strings/ko.ts';
import { cleanUp } from './clean-up.mjs';
import { powershell } from './connections.mjs';
import * as display from './display.mjs';
import { openInput } from './input.mjs';
import { launchApp, makeDataDir, removeDataDir } from './launch.mjs';
import { putWindow, waitForPlace } from './place.mjs';
import { click, invoke, openBook, shown, writeBook } from './reading.mjs';

const ci = Boolean(process.env.CI) && process.platform === 'win32';
/** 빠르기마다 몇 번 올려 볼지. */
const REPEAT = 2;

describe('실제 키보드와 마우스', { skip: !ci }, () => {
  let dataDir;
  let novels;
  let novel;
  let input;
  let app;
  let resolution;
  before(async () => {
    resolution = display.readResolution();
    display.setResolution([1920, 1080]);
    dataDir = makeDataDir();
    novels = makeDataDir();
    novel = writeBook(novels, '정류장');
    input = openInput();
    app = await launchApp(dataDir);
    await click(app.driver, 'update.ask.no');
    await input.front();
  });
  after(() =>
    cleanUp(
      () => app?.close(),
      () => input?.close(),
      () => resolution && display.setResolution(resolution),
      () => dataDir && removeDataDir(dataDir),
      () => novels && removeDataDir(novels),
    ),
  );

  const exists = async (css) => (await app.driver.findElements(By.css(css))).length > 0;
  const appears = (css, message) =>
    app.driver.wait(until.elementLocated(By.css(css)), 5_000, message);
  const gone = (css, message) => app.driver.wait(async () => !(await exists(css)), 5_000, message);
  const bar = '[role="toolbar"]';
  const browsers = () => powershell('@(Get-Process msedge -ErrorAction Ignore).Count');

  // 러너의 WebView2는 앱이 F1의 기본 동작을 막지 않아도 Edge 도움말을 열지 않았다. 도움말을 막는지는 이 시험으로 알 수 없다.
  test('F1은 서재와 읽기 화면에서 단축키 목록을 띄우고, 다른 창이 앞에 나오지 않는다', async () => {
    const before = browsers();
    for (const place of ['서재', '읽기 화면']) {
      if (place === '읽기 화면') {
        await openBook(app.driver, dataDir, novel);
        await click(app.driver, 'reader.guide.close');
        await input.front();
      }
      await input.press('F1');
      const title = await appears('dialog[open] h2', `${place}에서 목록이 뜨지 않았다`);
      assert.equal(await title.getText(), text('keys.title'));
      await app.driver.sleep(1_500); // 도움말은 다른 프로세스가 늦게 띄운다
      assert.match(await input.foreground(), /^moon-page /, `${place}에서 다른 창이 앞에 나왔다`);
      assert.equal(browsers(), before, `${place}에서 브라우저가 열렸다`);
      await input.press('Escape');
      await gone('dialog[open]', '목록이 닫히지 않았다');
    }
  });

  // 두 번 누르는 간격은 Windows의 설정을 따른다(#238).
  test('서재에서 책을 한 번 누르면 골라지고, 두 번 누르면 열리고 쪽이 넘어가지 않는다', async () => {
    await input.press('Control+w');
    const cell = 'main li .open';
    await appears(cell, '서재로 돌아가지 않았다');
    const { left, top } = await place(() => true, '창의 자리를 읽지 못했다');
    const [x, y] = await app.driver.executeScript(`
      document.activeElement.blur();
      const { left, top } = document.querySelector('${cell}').getBoundingClientRect();
      return [(left + 60) * devicePixelRatio, (top + 60) * devicePixelRatio];`);
    const at = [Math.round(left + x), Math.round(top + y)];
    await input.move([at[0] - 5, at[1] - 5], at);
    const button = '[Device]::Button($false); [Device]::Button($true)';
    await input.call(button);
    await app.driver.sleep(1_000);
    assert.ok(await exists(`${cell}[aria-current="true"]`), '한 번 눌러 골라지지 않았다');
    assert.ok(!(await exists('main [data-p]')), '한 번 눌렀는데 열렸다');

    await input.call(`${button}; Start-Sleep -Milliseconds 80; ${button}; ${button}`);
    await appears('main [data-p]', '두 번 눌렀는데 열리지 않았다');
    await app.driver.sleep(500);
    assert.equal((await shown(app.driver))[0], 1, '남은 누름이 쪽을 넘겼다');
  });

  test('작품을 빠르게 여러 번 눌러도 안으로 들어가기만 하고, Backspace로 나온다', async () => {
    for (const name of ['가로등 1권', '가로등 2권']) {
      await openBook(app.driver, dataDir, writeBook(novels, name, { chapters: 1 }));
    }
    const { items } = await invoke(app.driver, 'library_list', { sort: 'title' });
    const books = items.filter(({ title }) => title.startsWith('가로등')).map(({ book }) => book);
    await invoke(app.driver, 'work_create', { title: '가로등', books });
    await input.front();
    await input.press('Control+w');
    const work = 'main li[data-entry^="work-"] .open';
    await appears(work, '작품이 서재에 없다');
    const heading = (title) =>
      app.driver.wait(
        async () => (await app.driver.findElement(By.css('h1')).getText()) === title,
        5_000,
        `머리가 "${title}"이 아니다`,
      );

    const { left, top } = await place(() => true, '창의 자리를 읽지 못했다');
    const [x, y] = await app.driver.executeScript(`
      const { left, top } = document.querySelector('${work}').getBoundingClientRect();
      return [(left + 60) * devicePixelRatio, (top + 60) * devicePixelRatio];`);
    const at = [Math.round(left + x), Math.round(top + y)];
    await input.move([at[0] - 5, at[1] - 5], at);
    const button = '[Device]::Button($false); [Device]::Button($true)';
    await input.call(`${button}; Start-Sleep -Milliseconds 80; ${button}; ${button}; ${button}`);
    await heading('가로등');
    await app.driver.sleep(500);
    assert.ok(!(await exists('main [data-p]')), '남은 누름이 파일을 열었다');
    assert.equal((await app.driver.findElements(By.css('main li .open'))).length, 2);

    await input.press('Backspace');
    await heading(text('library.title'));
    const focused = `return document.activeElement.closest('li')?.dataset.entry`;
    await app.driver.wait(
      async () => /^work-/.test(await app.driver.executeScript(focused)),
      5_000,
      '나온 뒤 초점이 작품에 없다',
    );

    await input.press('Enter');
    await heading('가로등');
    await input.press('Enter');
    await appears('main [data-p]', '안에서 Enter로 파일이 열리지 않았다');
    // 다음 시험은 앞에서 읽던 책으로 한다.
    await openBook(app.driver, dataDir, novel);
    await input.front();
  });

  test('글자 크기 키는 본문의 글자만 바꾸고 웹뷰를 확대하지 않는다', async () => {
    // 글꼴마다 크기를 보정하므로 화면의 글자는 설정한 크기에 비례한다.
    const look = () =>
      app.driver.executeScript(`
        const { fontSize } = getComputedStyle(document.querySelector('main [data-p]'));
        return [parseFloat(fontSize), devicePixelRatio, innerWidth];`);
    const [drawn, ...view] = await look();
    const { 'typo.size': size } = await invoke(app.driver, 'settings_get');
    const sized = (to) => Math.round((drawn / size) * to * 100) / 100;
    for (const [larger, smaller, reset] of [
      ['Control+Equal', 'Control+Minus', 'Control+0'],
      ['Control+Shift+Equal', 'Control+Minus', 'Control+0'],
      ['Control+NumpadAdd', 'Control+NumpadSubtract', 'Control+Numpad0'],
    ]) {
      const became = async (combo, expected) => {
        await input.press(combo);
        const now = async () => {
          const [font, ...rest] = await look();
          return [Math.round(font * 100) / 100, ...rest];
        };
        const right = [sized(expected), ...view];
        await app.driver.wait(async () => (await now())[0] === right[0], 5_000).catch(() => {});
        assert.deepEqual(await now(), right, combo);
      };
      await became(larger, size + 1);
      await became(larger, size + 2);
      await became(smaller, size + 1);
      await became(reset, size);
    }
  });

  test('Enter를 누르고 있어도 막대만 나오고 막대의 단추를 누르지 않는다', async () => {
    await input.press('Enter', { hold: 1_000 });
    await app.driver.sleep(500);
    assert.ok(await exists(bar), '막대가 나오지 않았다');
    assert.ok(await exists('main [data-p]'), '서재로 나갔다');
    // 막대에 초점이 있다. 뗐다가 새로 누르면 막대만 닫힌다.
    await input.press('Enter');
    await gone(bar, '막대가 닫히지 않았다');
    await app.driver.sleep(500);
    assert.ok(await exists('main [data-p]'), '새로 누른 Enter가 서재로 나갔다');
  });

  const place = (check, message) => waitForPlace(app.driver, input, check, message);
  const hideBar = async () => {
    if (await exists(bar)) await input.press('Escape');
    await gone(bar, '막대가 닫히지 않았다');
  };

  // 막대나 패널을 닫으면 초점은 본문이 아니라 문서(body)에 있다(#216). 키와 Tab은 본문에 있을 때와 같아야 한다.
  test('막대와 패널을 닫은 뒤에도 앱의 키가 듣고 Tab이 본문부터 이어진다', async () => {
    const run = (script) => app.driver.executeScript(script);
    const focused = () =>
      run(`const { activeElement: at } = document;
        return at === document.body ? 'body' : at.getAttribute('aria-label') ?? at.localName;`);
    const seen = async () => (await shown(app.driver)).join();
    const turns = async (key) => {
      const before = await seen();
      await input.press(key);
      await app.driver.wait(async () => (await seen()) !== before, 5_000, `${key}가 듣지 않는다`);
    };
    for (const mode of ['page', 'scroll']) {
      for (const [open, css] of [
        ['Enter', bar],
        ['Control+t', 'aside'],
        ['Control+Comma', 'aside'],
      ]) {
        const where = `${mode}, ${open}`;
        await input.press(open);
        await appears(css, `${where}: 열리지 않았다`);
        await app.driver.sleep(300);
        await input.press('Escape');
        await gone(css, `${where}: 닫히지 않았다`);
        await hideBar();
        await app.driver.sleep(500);
        assert.equal(await focused(), 'body', where);
        await turns('PageDown');
        await turns('PageUp');
        await turns('Space');
        await turns('Shift+Space');
      }
      // 서랍을 마우스로 닫으면 막대는 남고, 본문은 막대의 다음이다.
      await input.press('Control+t');
      await appears('aside', '서랍이 열리지 않았다');
      await (await app.driver.findElement(By.css('aside header button'))).click();
      await gone('aside', '서랍이 닫히지 않았다');
      await app.driver.sleep(500);
      assert.equal(await focused(), 'body', mode);
      if (mode === 'scroll') {
        await input.press('Tab');
        assert.equal(await focused(), text('reader.body'));
      }
      await input.press('Shift+Tab');
      assert.ok(
        await run(`return document.activeElement.closest('[role="toolbar"]') !== null`),
        `${mode}: Shift+Tab이 막대로 가지 않았다`,
      );
      await hideBar();
      await input.press('Control+m');
      await app.driver.sleep(1_000);
    }
  });

  test('최대화한 창에서 포인터를 어떤 빠르기로 맨 위까지 올려도 막대가 나온다', async (t) => {
    await app.driver.manage().window().maximize();
    await input.front();
    const { bottom } = await place(
      ({ maximized, top, right }) => maximized && top > 0 && right === 1920,
      '최대화하지 못했다',
    );
    const middle = [960, Math.round(bottom / 2)];
    const slow = [];
    for (const speed of [500, 1_250, 2_500, 5_000, 10_000]) {
      let opened = 0;
      for (let i = 0; i < REPEAT; i++) {
        await input.move(middle, [960, 0], speed);
        await appears(bar).then(
          () => (opened += 1),
          () => {},
        );
        await input.move([960, 0], middle, 20_000);
        await hideBar();
      }
      t.diagnostic(`${speed}px/s: ${opened}/${REPEAT}`);
      if (opened < REPEAT) slow.push(speed);
    }
    assert.deepEqual(slow, []);
  });

  test('막대가 나온 뒤 포인터를 제목 표시줄에 두면 숨고, 막대로 내려오면 숨지 않는다', async () => {
    const { top } = await place(({ maximized }) => maximized, '최대화한 창이 아니다');
    await input.move([960, 500], [960, top / 2], 2_500);
    await appears(bar, '막대가 나오지 않았다');
    await app.driver.sleep(2_000);
    assert.ok(await exists(bar), '3초가 되기 전에 숨었다');
    await app.driver.sleep(2_000);
    assert.ok(!(await exists(bar)), '3초가 지나도 숨지 않았다');

    await input.move([960, 500], [960, top / 2], 2_500);
    await appears(bar, '막대가 나오지 않았다');
    await input.move([960, top / 2], [960, top + 26], 500);
    await app.driver.sleep(4_000);
    assert.ok(await exists(bar), '막대 위에 있는데 숨었다');
    await input.move([960, top + 26], [960, 500], 2_500);
    await hideBar();
  });

  test('옆이나 아래로 빠르게 나가면 막대가 나오지 않는다', async () => {
    await input.restore();
    await place(({ maximized }) => !maximized, '최대화를 풀지 못했다');
    // 나가는 자리가 모두 화면 안이어야 한다. 창이 화면 끝에 있으면 포인터가 창을 벗어나지 못한다.
    const { left, top, right, bottom } = await putWindow(app.driver, input, [400, 200, 1000, 700]);
    await input.front();
    const middle = [(left + right) / 2, (top + bottom) / 2];
    for (const to of [
      [left - 200, middle[1]],
      [right + 200, middle[1]],
      [middle[0], bottom + 100],
    ]) {
      for (const speed of [2_500, 10_000]) {
        await input.move(middle, to, speed);
        await app.driver.sleep(400);
        assert.ok(!(await exists(bar)), `${to}로 ${speed}px/s`);
      }
    }
    await input.move([right + 200, middle[1]], middle, 20_000);
  });

  test('글을 끌다가 네 여백이나 창 밖으로 나가도, 조금 비스듬해도 보이는 글만 골라지고 복사된다', async (t) => {
    const at = await putWindow(app.driver, input, [400, 200, 1000, 700]);
    await input.front();
    await hideBar();
    const before = (await shown(app.driver))[0];
    await input.press('PageDown');
    await app.driver.wait(
      async () => (await shown(app.driver))[0] > before,
      5_000,
      '쪽이 넘어가지 않았다',
    );
    // 가운데 줄의 다섯째 글자를 누른다. 문단은 모두 한 줄이다.
    const { press, view, lines, middle, ratio } = await app.driver.executeScript(`
      const box = document.querySelector('.view').getBoundingClientRect();
      const seen = [...document.querySelectorAll('.clip:not(.hidden) [data-p]')].filter((each) => {
        const { left, top, bottom } = each.getBoundingClientRect();
        return left >= box.left - 1 && left < box.right && top >= box.top - 1 && bottom <= box.bottom + 1;
      });
      const middle = Math.floor(seen.length / 2);
      const range = document.createRange();
      range.setStart(seen[middle].firstChild, 4);
      range.setEnd(seen[middle].firstChild, 5);
      const { left, right, top, bottom } = range.getBoundingClientRect();
      return {
        press: [left + (right - left) / 4, (top + bottom) / 2],
        view: { left: box.left, right: box.right, top: box.top, bottom: box.bottom },
        lines: seen.map((each) => each.textContent),
        middle,
        ratio: devicePixelRatio,
      };`);
    assert.ok(middle > 0 && middle < lines.length - 1, '위아래에 글이 있어야 한다');
    const plain = (some) => some.join('').replace(/\s/g, '');
    const [head, tail] = [lines[middle].slice(0, 4), lines[middle].slice(4)];
    const above = plain([...lines.slice(0, middle), head]);
    const below = plain([tail, ...lines.slice(middle + 1)]);
    const [x, y] = press;
    const [width, height] = [(at.right - at.left) / ratio, (at.bottom - at.top) / ratio];
    const screen = ([x, y]) => [Math.round(at.left + x * ratio), Math.round(at.top + y * ratio)];
    for (const [name, to, expected] of [
      ['오른쪽 여백', [(view.right + width) / 2, y], plain([tail])],
      ['왼쪽 여백', [view.left / 2, y], plain([head])],
      ['아래 여백', [x, (view.bottom + height) / 2], below],
      ['위 여백', [x, (view.top + 20) / 2 + 10], above],
      // 손은 똑바로 옆으로 가지 않는다. 줄이 차지하는 높이(35px) 안에서 벗어난다.
      ['오른쪽 여백, 14px 위', [(view.right + width) / 2, y - 14], plain([tail])],
      ['오른쪽 여백, 14px 아래', [(view.right + width) / 2, y + 14], plain([tail])],
      ['왼쪽 여백, 14px 위', [view.left / 2, y - 14], plain([head])],
      ['왼쪽 여백, 14px 아래', [view.left / 2, y + 14], plain([head])],
      ['창 밖 오른쪽', [width + 100, y], plain([tail])],
      ['창 밖 왼쪽', [-100, y], plain([head])],
      ['창 밖 아래', [x, height + 60], below],
      ['창 밖 위', [x, -100], above],
    ]) {
      for (const speed of [600, 6_000]) {
        await app.driver.executeScript('getSelection().removeAllRanges()');
        await app.driver.sleep(700); // 같은 자리를 이어 누르면 두 번 누르기가 된다
        await input.drag(screen(press), screen(to), speed);
        const where = `${name}, ${speed}px/s`;
        const selected = await app.driver.executeScript('return String(getSelection())');
        assert.equal(plain([selected]), expected, where);
        await input.press('Control+c');
        await app.driver.sleep(200);
        const copied = await input.call(`(Get-Clipboard -Raw) -replace '\\s', ''`);
        assert.equal(copied, expected, `${where}, 복사`);
      }
      t.diagnostic(`${name}: ${expected.length}자`);
    }
    assert.ok(!(await exists(bar)), '끄는 동안 막대가 나왔다');
    await app.driver.executeScript('getSelection().removeAllRanges()');
  });
});
