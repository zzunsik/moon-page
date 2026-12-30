// 실제 앱의 접근성(#46). 실행: npm run test:smoke
// 이름과 역할은 화면 읽기 프로그램이 받는 UI Automation 트리로 본다(NF-A11Y-13). 화면 배율, 대비 테마,
// 텍스트 크기를 바꾸는 시험은 CI에서만 돈다. NVDA가 읽는 말은 nvda/nvda.test.mjs가 본다.

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { isDeepStrictEqual, promisify } from 'node:util';
import { By, Key, until } from 'selenium-webdriver';
import { text } from '../../src/lib/strings/ko.ts';
import { sharpness } from '../ui/pixels.ts';
import { cleanUp } from './clean-up.mjs';
import * as display from './display.mjs';
import { application, launchApp, makeDataDir, removeDataDir } from './launch.mjs';
import { addManyBooks, drawnBooks, scrollToBook } from './many-books.mjs';
import { readElements } from './uia.mjs';

const windows = process.platform === 'win32';
const ci = Boolean(process.env.CI) && windows;

const chapters = ['제1화 켜진 등불', '제2화 닫힌 창', '제3화 빈 찻잔'];
/** 지어낸 책의 문단. 장마다 되풀이한다. 내용이 같으면 같은 책으로 보므로 책마다 다르게 쓴다. */
const paragraphs = (title) =>
  Array.from(
    { length: 40 },
    (_, i) => `${i + 1}번째 등불이 ${title}에 켜졌다. 노인은 찻잔을 내려놓았다. 바람이 불었다.`,
  );

function writeBook(folder, title) {
  const path = join(folder, `${title}.txt`);
  const parts = chapters.map((name) => [name, ...paragraphs(title)].join('\n\n'));
  writeFileSync(path, parts.join('\n\n\n'));
  return path;
}

async function click(driver, key) {
  const locator = By.xpath(`//button[normalize-space()='${text(key)}']`);
  await (await driver.wait(until.elementLocated(locator), 15_000, `단추가 없다: ${key}`)).click();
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

/** 앱이 떠 있을 때 탐색기에서 파일을 연 것처럼 책을 연다. */
async function openBook(driver, dataDir, path) {
  await promisify(execFile)(application, [path], {
    timeout: 15_000,
    env: { ...process.env, MOON_PAGE_DATA_DIR: dataDir },
  });
  const title = basename(path, '.txt');
  const opened = async () =>
    (await driver.executeScript(`return document.querySelector('main h1')?.textContent`)) ===
      title && (await shown(driver)).length > 0;
  await driver.wait(opened, 15_000, `책이 열리지 않았다: ${title}`);
  await driver.executeAsyncScript(
    'const done = arguments[0]; document.fonts.ready.then(() => done());',
  );
}

/** 앱을 처음 띄워 책을 연다. 처음 한 번 묻는 것과 안내는 닫는다. 실패하면 앱을 닫는다. */
async function start(dataDir, book) {
  const app = await launchApp(dataDir);
  try {
    await click(app.driver, 'update.ask.no');
    await openBook(app.driver, dataDir, book);
    await click(app.driver, 'reader.guide.close');
    return app;
  } catch (error) {
    await app.close().catch((left) => console.error(left)); // 처음 난 오류를 가리지 않는다
    throw error;
  }
}

const press = (driver, key, control = false) => {
  const actions = driver.actions();
  return (
    control ? actions.keyDown(Key.CONTROL).sendKeys(key).keyUp(Key.CONTROL) : actions.sendKeys(key)
  ).perform();
};

/** 이름이 없으면 무엇인지 알 수 없는 역할. */
const named = [
  ...['button', 'checkbox', 'combobox', 'dialog', 'link', 'radio', 'radiogroup', 'slider'],
  ...['spinbutton', 'switch', 'tab', 'tablist', 'tabpanel', 'textbox'],
];
const nameless = (elements) =>
  elements.filter(({ role, name }) => named.includes(role) && !name.trim());

describe('화면 읽기 프로그램이 받는 이름과 역할', { skip: !windows }, () => {
  let dataDir;
  let novels;
  let app;
  before(async () => {
    dataDir = makeDataDir();
    novels = makeDataDir();
    app = await start(dataDir, writeBook(novels, '정류장'));
  });
  after(() =>
    cleanUp(
      () => app?.close(),
      () => dataDir && removeDataDir(dataDir),
      () => novels && removeDataDir(novels),
    ),
  );

  /** `ready`가 참인 요소가 나올 때까지 읽는다. 그 화면의 모든 컨트롤에 이름이 있어야 한다. */
  async function screen(ready) {
    let elements = [];
    await app.driver.wait(
      () => (elements = readElements()).some(ready),
      20_000,
      () => `기다린 요소가 없다: ${JSON.stringify(elements)}`,
    );
    assert.deepEqual(nameless(elements), []);
    const list = (role) => elements.filter((each) => each.role === role);
    return {
      elements,
      names: (role) => list(role).map(({ name }) => name),
      only: (role, name) => {
        const found = list(role).filter((each) => each.name === name);
        assert.equal(found.length, 1, `${role} "${name}"이 하나가 아니다: ${list(role).length}`);
        return found[0];
      },
    };
  }

  test('본문은 제목과 문단이 하나씩 차례로 읽힌다', async () => {
    const expected = paragraphs('정류장');
    const { elements } = await screen(({ name }) => name === expected[0]);
    const from = elements.findIndex(({ role }) => role === 'article');
    const read = elements.slice(from + 1, from + 2 + expected.length);
    assert.equal(read[0].role, 'heading');
    assert.equal(read[0].name.replace(/\s+/g, ' '), chapters[0]);
    assert.deepEqual(
      read.slice(1).map(({ name }) => name),
      expected,
    );
  });

  test('목차는 지금 장에 초점이 있는 목록이다', async () => {
    await press(app.driver, 't', true);
    const { names, only } = await screen(({ role, name }) => role === 'dialog' && name);
    assert.deepEqual(names('dialog'), ['정류장']);
    assert.deepEqual(names('tab'), ['목차', '검색', '북마크 0']);
    assert.equal(only('tab', '목차').selected, true);
    assert.equal(only('tab', '검색').selected, false);
    assert.equal(names('listitem').length, chapters.length);
    const current = only('button', `${chapters[0]} ${text('toc.current')}`);
    assert.equal(current.focused, true);
  });

  // 처음 연 짧은 책은 한 덩어리로 그린다. 목차로 옮기면 그 장만 보이고 앞뒤 장은 보이지 않게 미리 만든다.
  // 다음 장은 이어 읽게 읽히고, 앞 장은 읽는 곳을 따라가기 전까지 읽히지 않는다(#151).
  test('목차에서 고른 장에 이어 다음 장이 읽히고, 화면에는 고른 장만 보인다', async () => {
    const chapter = By.xpath(`//button[contains(normalize-space(), '닫힌 창')]`);
    await (await app.driver.findElement(chapter)).click();
    const pieces = () =>
      app.driver.executeScript(`return document.querySelectorAll('main article').length`);
    await app.driver.wait(async () => (await pieces()) === 3, 15_000, '앞뒤 장이 준비되지 않았다');
    // 본문 칸의 어디를 짚어도 고른 장의 글이다.
    const seen = await app.driver.executeScript(`
      const { left, top, width, height } = document.querySelector('.view').getBoundingClientRect();
      const found = new Set();
      for (let x = 5; x < width; x += 20) {
        for (let y = 5; y < height; y += 10) {
          const article = document.elementFromPoint(left + x, top + y)?.closest('article');
          if (article) found.add(article.querySelector('h2').textContent);
        }
      }
      return [...found];`);
    assert.deepEqual(seen, [chapters[1]]);
    // 장마다 같은 문단이 있다. 지금 장의 이름은 화면 아래 줄에도 있어 제목만 센다. 트리는 화면보다 늦게 바뀌기도 한다.
    const texts = paragraphs('정류장');
    const expected = [chapters[1], ...texts, chapters[2], ...texts];
    let read;
    const same = () => {
      read = readElements()
        .map(({ role, name }) => ({ role, name: name.replace(/\s+/g, ' ') }))
        .filter(({ role, name }) => (role === 'heading' ? chapters : texts).includes(name))
        .map(({ name }) => name);
      return isDeepStrictEqual(read, expected);
    };
    await app.driver.wait(same, 20_000).catch(() => {});
    assert.deepEqual(read, expected);
  });

  test('Enter로 부른 막대는 이름이 있고 초점을 받는다', async () => {
    await press(app.driver, Key.ENTER);
    const { only } = await screen(({ role, focused }) => role === 'toolbar' && focused);
    assert.equal(only('toolbar', text('reader.toolbar')).focused, true);
    await press(app.driver, Key.ENTER);
    const bar = async () => (await app.driver.findElements(By.css('[role="toolbar"]'))).length;
    await app.driver.wait(async () => (await bar()) === 0, 5_000, '막대가 닫히지 않았다');
  });

  test('검색은 찾은 수를 알리고 결과의 차례를 읽는다', async () => {
    await press(app.driver, 'f', true);
    await screen(({ role, focused }) => role === 'textbox' && focused);
    await press(app.driver, '찻잔');
    await press(app.driver, Key.ENTER);
    // 문단마다 하나이고, 제3화의 제목에 하나 더 있다.
    const count = chapters.length * paragraphs('정류장').length + 1;
    const found = text('search.done', { count });
    const { elements, only } = await screen(({ name }) => name === found);
    assert.equal(only('textbox', text('search.query')).value, '찻잔');
    const [first] = elements.filter(({ role }) => role === 'listitem');
    assert.deepEqual([first.position, first.size], [1, count]);
  });

  test('설정은 묶음과 값을 함께 읽는다', async () => {
    await press(app.driver, ',', true);
    const { names, only } = await screen(({ name }) => name === text('settings.title'));
    assert.ok(names('radiogroup').includes('테마'));
    assert.equal(only('radio', '밝게').selected, true);
    assert.equal(only('radio', '어둡게').selected, false);
    assert.equal(only('switch', 'OS 따르기').toggled, 1);
    assert.equal(only('slider', '최대 줄 길이').value, '38자');
    assert.equal(only('combobox', '밝을 때').value, '밝게');
    only('button', '글자 크게');
  });

  test('서재는 책마다 제목과 진행률을 읽는다', async () => {
    await openBook(app.driver, dataDir, writeBook(novels, '등대'));
    await press(app.driver, 'w', true);
    const { names, only } = await screen(({ role, name }) => role === 'list' && name === '모든 책');
    assert.deepEqual(names('heading'), ['서재', '등대', '모든 책', '고른 책', '등대']);
    assert.equal(only('list', '모든 책').size, 2);
    assert.match(names('button').join(), /,등대 \d+% · [^,]+,등대 책 정보,정류장 \d+% · [^,]+,/);
    only('combobox', '정렬');
    only('button', '이어 읽기');
    // 읽다가 돌아온 책이 골라져 있다.
    only('button', '등대 이어 읽기');
    only('button', text('library.details.close'));
    only('main', '');
  });

  // 100칸을 넘으면 화면 근처의 칸만 그린다(#132).
  test('책이 많은 서재는 그리지 않은 책까지 센 전체 수와 몇 번째인지를 읽는다', async (t) => {
    const count = await addManyBooks(app.driver, dataDir, novels);
    for (const position of [1, 60, count]) {
      await scrollToBook(app.driver, position);
      let read;
      let drawn;
      // 트리는 화면보다 늦게 바뀌기도 한다.
      const same = async () => {
        const books = await drawnBooks(app.driver);
        drawn = books.map(({ position, count, title }) => `${position}/${count} ${title}`);
        const elements = readElements();
        const cells = elements.flatMap((each, i) =>
          each.role === 'listitem' && elements[i + 1]?.role === 'button'
            ? [{ ...each, name: elements[i + 1].name }]
            : [],
        );
        // 여는 단추의 이름은 제목 뒤에 읽은 상태가 붙는다.
        read = cells.map(({ position, size, name }, i) => {
          const title = books[i]?.title;
          return `${position}/${size} ${title && name.startsWith(title) ? title : name}`;
        });
        return isDeepStrictEqual(read, drawn);
      };
      await app.driver.wait(same, 20_000).catch(() => {});
      assert.deepEqual(read, drawn);
      assert.ok(read.some((each) => each.startsWith(`${position}/${count} `)));
      assert.ok(read.length < count, `${read.length}칸을 모두 그렸다`);
      t.diagnostic(`${position}번째 근처: ${read.length}칸을 그렸고 전체는 ${count}권`);
    }
    assert.deepEqual(nameless(readElements()), []);
  });

  test('이름을 지운 단추는 이름이 없는 것으로 잡힌다', async () => {
    await app.driver.executeScript(`
      const button = document.querySelector('button[aria-label="설정"]');
      button.removeAttribute('aria-label');
      button.removeAttribute('title');`);
    await app.driver.wait(
      () =>
        nameless(readElements())
          .map(({ role }) => role)
          .join() === 'button',
      20_000,
      '이름 없는 단추를 찾지 못했다',
    );
  });
});

describe('Windows의 대비 테마, 화면 배율, 텍스트 크기', { skip: !ci }, () => {
  let dataDir;
  let novels;
  let app;
  let original;
  let place;
  before(async () => {
    original = {
      contrast: display.readContrast(),
      resolution: display.readResolution(),
      textSize: display.readTextSize(),
    };
    dataDir = makeDataDir();
    novels = makeDataDir();
    app = await start(dataDir, writeBook(novels, '정류장'));
    for (let i = 0; i < 2; i++) {
      const [from] = await shown(app.driver);
      await press(app.driver, Key.PAGE_DOWN);
      await app.driver.wait(async () => (await shown(app.driver))[0] > from, 15_000);
    }
    [place] = await shown(app.driver);
  });
  after(() =>
    cleanUp(
      () => app?.close(),
      () => original && display.setContrast(original.contrast),
      () => original && display.setTextSize(original.textSize),
      () => dataDir && removeDataDir(dataDir),
      () => novels && removeDataDir(novels),
    ),
  );

  const look = () =>
    app.driver.executeScript(`
      const probe = document.body.appendChild(document.createElement('i'));
      probe.style.background = 'Canvas';
      const canvas = getComputedStyle(probe).backgroundColor;
      probe.remove();
      const { backgroundColor } = getComputedStyle(document.documentElement);
      return {
        forced: matchMedia('(forced-colors: active)').matches,
        dark: matchMedia('(prefers-color-scheme: dark)').matches,
        system: backgroundColor === canvas,
      };`);

  test('대비 테마를 켜고 끄면 앱을 다시 켜지 않아도 시스템 색으로 바뀌고 되돌아온다', async () => {
    const became = (expected) =>
      app.driver.wait(
        async () => isDeepStrictEqual(await look(), expected),
        15_000,
        `${JSON.stringify(expected)}가 되지 않았다`,
      );
    const usual = await look();
    assert.deepEqual([usual.forced, usual.system], [false, false]);
    const on = original.contrast.flags | 1; // HCF_HIGHCONTRASTON
    for (const [scheme, dark] of [
      ['High Contrast Black', true],
      ['High Contrast White', false],
    ]) {
      display.setContrast({ flags: on, scheme });
      await became({ forced: true, dark, system: true });
      assert.ok((await shown(app.driver)).includes(place));
      display.setContrast({ flags: on & ~1, scheme });
      await became(usual);
    }
  });

  test('읽는 중에 화면 배율이 바뀌면 다시 또렷하게 그리고 읽던 자리를 지킨다', async (t) => {
    t.after(() => {
      display.setScale(0);
      display.setResolution(original.resolution);
    });
    display.setResolution([1920, 1080]);
    for (const [step, scale] of [
      [2, 1.5],
      [3, 1.75],
      [0, 1],
    ]) {
      display.setScale(step);
      const ratio = () => app.driver.executeScript('return devicePixelRatio');
      await app.driver.wait(async () => (await ratio()) === scale, 15_000, `${scale}배가 아니다`);
      await app.driver.wait(
        async () => (await shown(app.driver)).includes(place),
        15_000,
        `${scale}배에서 읽던 자리가 아니다`,
      );
      const png = await app.driver.takeScreenshot();
      const width = Buffer.from(png, 'base64').readUInt32BE(16);
      const inner = await app.driver.executeScript('return innerWidth');
      assert.ok(Math.abs(width - inner * scale) <= 2, `${scale}배: 그림 ${width}px, 창 ${inner}px`);
      const sharp = await app.driver.executeScript(sharpness, png);
      t.diagnostic(`배율 ${scale * 100}%: 창 안쪽 ${inner}px, 그림 ${width}px, 또렷함 ${sharp}`);
      assert.ok(sharp > 0.6, `${scale}배에서 흐리다: ${sharp}`);
    }
  });

  // 화면 시험(tests/ui/large-text.test.ts)이 글자 200%를 창 안쪽 480×360으로 보는 근거다.
  test('텍스트 크기 200%는 화면 전체를 2배로 키운다', async (t) => {
    await app.close();
    // 앱은 창이 화면보다 크면 줄여서 연다. 러너의 1024×768에는 기본 창(960×720)이 다 들어가지 않는다.
    t.after(() => display.setResolution(original.resolution));
    display.setResolution([1920, 1080]);
    display.setTextSize(200);
    app = await launchApp();
    // 드라이버는 앱의 화면을 불러오기 전의 빈 문서에도 붙는다. 이때 배율은 이미 2인데 웹뷰의 크기는 아직 창에
    // 맞지 않아 956×516으로 나온다(#207). 앱의 화면이 나온 뒤에 잰다.
    await app.driver.wait(until.elementLocated(By.css('h1')), 15_000, '첫 화면이 나오지 않았다');
    const size = () =>
      app.driver.executeScript(
        'return [devicePixelRatio, innerWidth, innerHeight, getComputedStyle(document.documentElement).fontSize]',
      );
    await app.driver.wait(async () => (await size())[0] === 2, 15_000, '커지지 않았다');
    assert.deepEqual(await size(), [2, 480, 360, '16px']);
  });
});
