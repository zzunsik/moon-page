// 실제 앱의 대화 상자에 실제 키보드로 Tab과 스크롤하는 키를 넣는다(#203, #234). 끝에서 누른 Tab은 웹뷰 밖으로 나갔다가
// 곧바로 돌아온다. WebDriver의 키로는 돌아오지 않아 실제 앱과 다르다. 맨 앞의 창이 받으므로 CI의 Windows에서만 돈다.
//
// 라이선스 고지는 디버그 빌드에 없고 이어 읽을 책 고르기는 내용이 같은 책이 여럿이어야 떠서, 묶음 풀기는 서재에서
// 빼기와 같은 모양이라 넣지 않았다.

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { promisify } from 'node:util';
import { By, until } from 'selenium-webdriver';
import { text } from '../../src/lib/strings/ko.ts';
import { cleanUp } from './clean-up.mjs';
import { openInput } from './input.mjs';
import { application, launchApp, makeDataDir, removeDataDir } from './launch.mjs';
import { addManyBooks } from './many-books.mjs';
import { click, openBook, writeBook } from './reading.mjs';

const ci = Boolean(process.env.CI) && process.platform === 'win32';

describe('실제 앱의 대화 상자', { skip: !ci }, () => {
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
    await addManyBooks(app.driver, dataDir, novels);
    await input.front();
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
  const find = (by, message) => app.driver.wait(until.elementLocated(by), 15_000, message);
  /** 시트의 바닥 줄에 가린 단추도 보이게 옮긴 뒤 누른다. */
  const reveal = async (by) => {
    const found = await find(by);
    await run(`arguments[0].scrollIntoView({ block: 'center' })`, found);
    await found.click();
  };
  const openDialogs = () => run(`return document.querySelectorAll('dialog[open]').length`);
  const press = async (combo) => {
    await input.press(combo);
    await app.driver.sleep(150);
  };
  /** 초점이 맨 위의 대화 상자 안 몇 번째 요소에 있는지. 밖이면 -1이다. */
  const focused = () =>
    run(`const dialog = [...document.querySelectorAll('dialog[open]')].at(-1);
         return [...dialog.querySelectorAll('*')].indexOf(document.activeElement);`);
  /** 문서의 스크롤 자리. 화면 배율 때문에 소수일 수 있다. */
  const scrolled = () => run('return Math.round(scrollY)');

  async function closeAll() {
    for (let i = 0; i < 5 && (await openDialogs()) > 0; i += 1) await press('Escape');
    assert.equal(await openDialogs(), 0, '대화 상자가 닫히지 않았다');
    if (await run(`return document.querySelector('aside') !== null`)) await press('Escape');
  }

  async function tabStaysInside(t) {
    const start = await focused();
    assert.notEqual(start, -1, '처음부터 초점이 밖에 있다');
    for (const key of ['Tab', 'Shift+Tab']) {
      const seen = [];
      for (let i = 0; i < 9; i += 1) {
        await press(key);
        seen.push(await focused());
      }
      t.diagnostic(`${key}: ${seen.join(' ')}`);
      assert.ok(!seen.includes(-1), `${key}: 초점이 대화 상자 밖으로 나갔다(${seen.join(' ')})`);
      assert.ok(new Set(seen).size > 1, `${key}: 초점이 움직이지 않는다`);
    }
  }

  async function shelfStays(t) {
    await run('scrollTo(0, 300)');
    const before = await scrolled();
    assert.ok(before > 0, '서재가 스크롤되지 않는 크기다');
    const seen = {};
    for (const key of ['PageDown', 'PageUp', 'End', 'Home', 'Down', 'Up']) {
      await input.press(key);
      await app.driver.sleep(400);
      seen[key] = await scrolled();
      await run('scrollTo(0, arguments[0])', before);
    }
    t.diagnostic(`${before} → ${JSON.stringify(seen)}`);
    const moved = Object.keys(seen).filter((key) => seen[key] !== before);
    assert.deepEqual(moved, [], '뒤의 서재가 움직였다');
  }

  /** 서재가 쓰는 너비와 스크롤 막대의 너비(px). */
  const widths = () =>
    run(`const { clientWidth } = document.querySelector('#app');
         return { shelf: clientWidth, bar: innerWidth - clientWidth };`);
  /** 대화 상자 밖, 창의 왼쪽 가운데에서 휠을 아래로 한 칸 굴린다. */
  const roll = async () => {
    const { left, top, bottom } = await input.place();
    await input.roll([left + 20, (top + bottom) / 2], -120);
    await app.driver.sleep(500);
  };

  const info = 'li button[aria-expanded]';
  const onShelf = {
    단축키: () => input.press('F1'),
    '앱 정보': async () => {
      await (await find(By.css(`button[aria-label="${text('settings.open')}"]`))).click();
      await reveal(By.xpath(`//button[.='${text('about.title')}']`));
    },
    '새로워진 점': async () => {
      await (await find(By.css(`button[aria-label="${text('settings.open')}"]`))).click();
      await reveal(By.xpath(`//button[.='${text('release_notes.title')}']`));
    },
    '서재에서 빼기': async () => {
      await (await find(By.css(info))).click();
      await click(app.driver, 'book.remove');
    },
    오류: async () => {
      const empty = join(novels, '빈 책.txt');
      writeFileSync(empty, '');
      await promisify(execFile)(application, [empty], {
        timeout: 15_000,
        env: { ...process.env, MOON_PAGE_DATA_DIR: dataDir },
      });
    },
    묶기: async () => {
      await (await find(By.css(info))).click();
      await click(app.driver, 'work.group');
      await (await find(By.css('li button[aria-checked="false"]'))).click();
      await click(app.driver, 'work.pick.group');
    },
  };

  for (const [name, open] of Object.entries(onShelf)) {
    describe(`서재 위의 ${name}`, () => {
      let atFirst;
      before(async () => {
        await run('scrollTo(0, 0)');
        atFirst = await widths();
        await input.front();
        await open();
        await find(By.css('dialog[open]'), '대화 상자가 뜨지 않았다');
        await app.driver.sleep(300);
      });
      after(async () => {
        await closeAll();
        // 책을 고르던 중이면 그것도 그만둔다.
        if (name === '묶기') await press('Escape');
      });
      test('Tab과 Shift+Tab이 안에서 돈다', tabStaysInside);
      test('스크롤하는 키에 뒤의 서재가 움직이지 않는다', shelfStays);
      test('떠 있는 동안과 닫은 뒤에 서재의 너비가 같고, 휠은 닫은 뒤에만 듣는다', async (t) => {
        assert.ok(atFirst.bar > 0, '스크롤 막대가 자리를 차지하지 않아 밀리는지 알 수 없다');
        await run('scrollTo(0, 300)');
        const before = await scrolled();
        await roll();
        const over = { ...(await widths()), scrolled: await scrolled() };
        await closeAll();
        const closed = await widths();
        // 초점이 연 단추로 돌아가며 서재가 그 자리로 스크롤될 수 있다.
        await run('scrollTo(0, arguments[0])', before);
        await roll();
        const after = await scrolled();
        t.diagnostic(JSON.stringify({ atFirst, before, over, closed, after }));
        assert.deepEqual(over, { ...atFirst, scrolled: before }, '떠 있는 동안 서재가 움직였다');
        assert.deepEqual(closed, atFirst, '닫은 뒤에 서재의 너비가 달라졌다');
        assert.ok(after > before, '닫은 뒤에도 휠이 듣지 않는다');
      });
    });
  }

  test('닫으면 PageDown에 서재가 다시 스크롤된다', async () => {
    await run('document.activeElement.blur(); scrollTo(0, 0)');
    await input.front();
    await press('PageDown');
    await app.driver.wait(async () => (await scrolled()) > 0, 5_000, '서재가 스크롤되지 않는다');
  });

  test('읽기 화면의 인코딩 고르기: Tab과 Shift+Tab이 안에서 돈다', async (t) => {
    await openBook(app.driver, dataDir, writeBook(novels, '정류장'));
    await click(app.driver, 'reader.guide.close');
    await input.front();
    await press('Control+Comma');
    await reveal(By.css(`button[aria-label="${text('encoding.change')}"]`));
    await find(By.css('dialog[open]'), '대화 상자가 뜨지 않았다');
    await app.driver.sleep(300);
    await tabStaysInside(t);
  });
});
