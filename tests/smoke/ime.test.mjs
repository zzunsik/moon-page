// 실제 앱에서 Windows의 한국어 입력기로 쓰기(NF-ENV-06, #126, #41). 이 PC의 입력 언어를 바꾸므로 CI에서만 돈다.

import assert from 'node:assert/strict';
import { after, afterEach, before, describe, test } from 'node:test';
import { By, until } from 'selenium-webdriver';
import { text } from '../../src/lib/strings/ko.ts';
import { cleanUp } from './clean-up.mjs';
import { powershell } from './connections.mjs';
import { openInput } from './input.mjs';
import { launchApp, makeDataDir, removeDataDir } from './launch.mjs';
import { click, invoke, openBook, shown, writeBook } from './reading.mjs';

const ci = Boolean(process.env.CI) && process.platform === 'win32';

describe('Windows의 한국어 입력기', { skip: !ci }, () => {
  let dataDir;
  let novels;
  let input;
  let app;
  let languages;
  before(async () => {
    languages = powershell('(Get-WinUserLanguageList).LanguageTag -join ","');
    powershell('Set-WinUserLanguageList ko-KR -Force -WarningAction Ignore');
    powershell('Start-Process ctfmon'); // 입력기를 앱에 잇는다. 러너에는 꺼져 있다
    dataDir = makeDataDir();
    novels = makeDataDir();
    input = openInput();
    app = await launchApp(dataDir);
    await click(app.driver, 'update.ask.no');
    await openBook(app.driver, dataDir, writeBook(novels, '정류장'));
    await click(app.driver, 'reader.guide.close');
    await openBook(app.driver, dataDir, writeBook(novels, '등대'));
    // 키가 온 차례를 적는다. 실패했을 때 입력기가 보낸 것을 본다.
    await app.driver.executeScript(`
      window.came = [];
      for (const type of ['keydown', 'keyup', 'compositionstart', 'compositionend'])
        addEventListener(type, ({ code, key, data, isComposing }) =>
          came.push([type, code ?? data, key, isComposing].filter((each) => each !== undefined).join(' ')), true);`);
  });
  after(() =>
    cleanUp(
      () => app?.close(),
      () => input?.close(),
      () =>
        languages &&
        powershell(`Set-WinUserLanguageList ${languages} -Force -WarningAction Ignore`),
      () => dataDir && removeDataDir(dataDir),
      () => novels && removeDataDir(novels),
    ),
  );

  const find = (locator, message) =>
    app.driver.wait(until.elementLocated(locator), 15_000, message);
  const value = (css) =>
    app.driver.executeScript('return document.querySelector(arguments[0])?.value', css);
  const came = () => app.driver.executeScript('return came.splice(0).join(" | ")');
  const press = async (key) => {
    await input.press(key);
    await app.driver.sleep(500);
  };
  /** `css`의 글 칸을 비우고 한글 상태로 두고 `letters`를 두벌식으로 쳐서 `expected`를 조합하는 중으로 둔다. */
  const compose = async (css, letters, expected) => {
    await input.front();
    await (await find(By.css(css))).click();
    const seen = [await input.call('[Device]::Korean()')];
    for (let i = 0; i < 3; i++) {
      await input.press('Control+a');
      await input.press('Backspace');
      await came();
      await input.type(letters);
      await app.driver.sleep(300);
      if ((await value(css)) === expected) return;
      seen.push(await came());
      await input.press('Hangul');
    }
    assert.fail(`한글을 조합하지 못했다: ${await value(css)} / ${seen.join('\n')}`);
  };

  test('검색 칸: 조합을 끝낸 Enter는 찾지 않고, 한 번 더 누르면 찾는다', async (t) => {
    await press('Control+f');
    await compose(field, 'emd', '등');
    await press('Enter');
    t.diagnostic(await came());
    assert.equal(await value(field), '등');
    const status = async () => (await find(By.css('aside [role="status"]'))).getText();
    assert.equal(await status(), '');
    await press('Enter');
    await app.driver.wait(async () => /찾았습니다/.test(await status()), 5_000, '찾지 않았다');
  });

  const field = 'aside input';
  const count = async (css) => (await app.driver.findElements(By.css(css))).length;
  const height = () => app.driver.executeScript('return innerHeight');
  // 실패한 시험이 남긴 대화 상자와 전체 화면이 다음 시험을 막지 않게 한다.
  let normal;
  afterEach(async () => {
    normal ??= await height();
    for (let i = 0; i < 3 && (await count('dialog[open]')) > 0; i++) await press('Escape');
    if ((await height()) > normal) await press('F11');
  });
  /** 검색 칸을 열고 "가"를 조합하는 중에 `key`를 누른다. */
  const composeAndPress = async (t, key) => {
    if ((await count(field)) === 0) await press('Control+f');
    await compose(field, 'rk', '가');
    await press(key);
    t.diagnostic(await came());
  };

  for (const [key, happened] of [
    ['F1', async () => (await count('dialog[open]')) === 1],
    ['F11', async (before) => (await height()) > before],
    ['Escape', async () => (await count(field)) === 0],
  ]) {
    test(`검색 칸: 조합하는 중의 ${key}는 글자만 확정하고, 한 번 더 누르면 듣는다`, async (t) => {
      const before = await height();
      await composeAndPress(t, key);
      assert.equal(await value(field), '가');
      assert.equal(await happened(before), false, `조합하는 중의 ${key}를 들었다`);
      await press(key);
      assert.equal(await happened(before), true, `한 번 더 누른 ${key}를 듣지 않았다`);
      if (key !== 'Escape') await press(key === 'F1' ? 'Escape' : key);
    });
  }

  test('검색 칸: 조합하는 중의 Space와 한자 고르기는 글자를 빠뜨리거나 두 번 넣지 않는다', async (t) => {
    await composeAndPress(t, 'Space');
    assert.equal(await value(field), '가 ');
    await composeAndPress(t, 'Hanja');
    assert.equal(await value(field), '가');
    await press('Enter');
    assert.equal(await value(field), '家');
    await press('Escape');
  });

  test('책 정보와 작품 제목에서 조합하는 중의 Enter와 Esc', async (t) => {
    await press('Control+w');
    const title = 'aside form input';
    const info = By.css('li button[aria-expanded]');
    const heading = async () => (await find(By.css('main section h2'))).getText();
    for (const key of ['Escape', 'Enter']) {
      if (!(await app.driver.findElements(By.css(title))).length) await (await find(info)).click();
      await compose(title, 'quf', '별');
      await press(key);
      t.diagnostic(`${key} 한 번: ${await value(title)} ${await heading()} / ${await came()}`);
      assert.equal(await value(title), '별', `${key}: 패널이 닫혔거나 글자가 달라졌다`);
      await press(key);
      t.diagnostic(`${key} 두 번: ${await value(title)} ${await heading()} / ${await came()}`);
      assert.equal(await value(title), null, `${key}를 한 번 더 눌렀는데 패널이 닫히지 않았다`);
    }
    assert.equal(await heading(), '별');

    await (await find(info)).click();
    await click(app.driver, 'work.group');
    await (await find(By.css('li button[aria-checked="false"]'))).click();
    await click(app.driver, 'work.pick.group');
    const name = 'dialog[open] input';
    await compose(name, 'quf', '별');
    await press('Enter');
    assert.equal(await value(name), '별', '대화 상자가 닫혔거나 글자가 달라졌다');
    await press('Enter');
    assert.equal(await value(name), null, 'Enter를 한 번 더 눌렀는데 묶지 않았다');
    assert.match(
      await (await find(By.css('main'))).getText(),
      new RegExp(text('work.place', { position: '\\d', count: 2 })),
    );
  });
});

// 저장된 바꾼 키(#227)를 실제 키보드와 입력기로 누른다. 화면 시험은 브라우저가 만든 키로 본다.
describe('바꾼 단축키', { skip: !ci }, () => {
  const custom = {
    next: ['→', 'F8', 'Ctrl+1'],
    bookmark: ['Ctrl+D'],
    open_bar: ['Enter', 'F2'],
  };
  let dataDir;
  let novels;
  let input;
  let app;
  let languages;
  before(async () => {
    languages = powershell('(Get-WinUserLanguageList).LanguageTag -join ","');
    powershell('Set-WinUserLanguageList ko-KR -Force -WarningAction Ignore');
    powershell('Start-Process ctfmon'); // 입력기를 앱에 잇는다. 러너에는 꺼져 있다
    dataDir = makeDataDir();
    novels = makeDataDir();
    input = openInput();
    app = await launchApp(dataDir);
    await click(app.driver, 'update.ask.no');
    await invoke(app.driver, 'settings_set', { patch: { 'keys.custom': custom } });
    // 저장한 값을 다시 켠 앱이 읽어 듣는지 본다.
    await app.close();
    app = undefined;
    app = await launchApp(dataDir);
    await openBook(app.driver, dataDir, writeBook(novels, '정류장'));
    await click(app.driver, 'reader.guide.close');
  });
  after(() =>
    cleanUp(
      () => app?.close(),
      () => input?.close(),
      () =>
        languages &&
        powershell(`Set-WinUserLanguageList ${languages} -Force -WarningAction Ignore`),
      () => dataDir && removeDataDir(dataDir),
      () => novels && removeDataDir(novels),
    ),
  );

  const field = 'aside input';
  const press = async (combo) => {
    await input.front();
    await input.press(combo);
    await app.driver.sleep(500);
  };
  const first = async () => (await shown(app.driver))[0];
  /** 누르면 다음 쪽으로 가는지. */
  const turns = async (combo) => {
    const from = await first();
    await press(combo);
    assert.ok((await first()) > from, `${combo}: ${from}에서 넘어가지 않았다`);
  };
  /** 저장된 북마크의 수. */
  const bookmarks = async () => {
    await press('Control+Shift+b');
    const list = By.css('aside [role="tabpanel"]');
    const panel = await app.driver.wait(until.elementLocated(list), 5_000, '북마크 탭');
    await app.driver.sleep(300);
    const count = (await panel.findElements(By.css('li'))).length;
    await press('Control+Shift+b');
    return count;
  };
  const value = () =>
    app.driver.executeScript('return document.querySelector(arguments[0])?.value', field);
  /** 검색 칸을 열어 비우고 "가"를 조합하는 중으로 둔다. */
  const compose = async () => {
    await press('Control+f');
    await (await app.driver.wait(until.elementLocated(By.css(field)), 5_000, '검색 칸')).click();
    const seen = [await input.call('[Device]::Korean()')];
    for (let i = 0; i < 3; i += 1) {
      await press('Control+a');
      await press('Backspace');
      await input.type('rk');
      await app.driver.sleep(300);
      seen.push(await value());
      if (seen.at(-1) === '가') return;
      await press('Hangul');
    }
    assert.fail(`한글을 조합하지 못했다: ${seen.join(' / ')}`);
  };

  test('다시 켠 앱이 F 키, 위쪽 자판, 숫자판의 바꾼 키를 듣는다', async () => {
    await turns('F8');
    await turns('Control+1');
    await turns('Control+Numpad1');
  });

  test('F2로 막대를 열고 닫는다', async () => {
    const bars = async () => (await app.driver.findElements(By.css('[role="toolbar"]'))).length;
    await press('F2');
    assert.equal(await bars(), 1);
    await press('F2');
    assert.equal(await bars(), 0);
  });

  test('조합하는 중의 F8은 글자만 확정하고, 한 번 더 누르면 넘긴다', async () => {
    await compose();
    const from = await first();
    await press('F8');
    assert.equal(await value(), '가');
    assert.equal(await first(), from, '조합하는 중의 F8을 들었다');
    await turns('F8');
  });

  test('한글 상태에서 Ctrl+D가 북마크를 넣고, 조합하는 중에는 글자만 확정한다', async () => {
    await compose();
    await press('Control+d');
    assert.equal(await value(), '가');
    assert.equal(await bookmarks(), 0, '조합하는 중의 Ctrl+D를 들었다');
    await press('Control+d');
    assert.equal(await bookmarks(), 1);
    await press('Control+b');
    assert.equal(await bookmarks(), 1, '바꾸기 전의 키를 들었다');
  });
});
