// 껐다 켜는 사이에 Windows가 달라졌을 때의 실제 앱(#41, #44, #150). 이 PC의 설정을 바꾸므로 CI에서만 돈다.

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import { By, until } from 'selenium-webdriver';
import { text } from '../../src/lib/strings/ko.ts';
import { cleanUp } from './clean-up.mjs';
import * as display from './display.mjs';
import { openInput } from './input.mjs';
import { launchApp, makeDataDir, removeDataDir, waitForNoApp } from './launch.mjs';
import { putWindow } from './place.mjs';
import { click, invoke, openBook, shown, writeBook } from './reading.mjs';

const ci = Boolean(process.env.CI) && process.platform === 'win32';

describe('껐다 켠 실제 앱', { skip: !ci }, () => {
  let dataDir;
  let novels;
  let input;
  let app;
  let resolution;
  before(() => {
    resolution = display.readResolution();
    display.setResolution([1920, 1080]);
    input = openInput();
  });
  beforeEach(() => {
    dataDir = makeDataDir();
    novels = makeDataDir();
  });
  afterEach(() =>
    cleanUp(
      () => quit(),
      () => display.setScale(0),
      () => removeDataDir(dataDir),
      () => removeDataDir(novels),
    ),
  );
  after(() =>
    cleanUp(
      () => input?.close(),
      () => resolution && display.setResolution(resolution),
    ),
  );

  const start = async () => {
    app = await launchApp(dataDir);
    await app.driver.wait(until.elementLocated(By.css('h1')), 15_000);
    await app.driver.sleep(500);
  };
  const quit = async () => {
    const closing = app;
    app = undefined;
    await closing?.close();
  };
  const run = (script, ...args) => app.driver.executeScript(script, ...args);
  const place = async () => (await input.call('[Device]::Place()')).split(' ').map(Number);
  const inner = () => run('return [innerWidth, innerHeight, devicePixelRatio]');
  const title = () => run(`return document.querySelector('main h1')?.textContent`);
  /** 한 장짜리 책 둘을 넣고 한 작품으로 묶는다. */
  const openWork = async () => {
    const paths = ['가로등 1권', '가로등 2권'].map((name) =>
      writeBook(novels, name, { chapters: 1 }),
    );
    for (const path of paths) await openBook(app.driver, dataDir, path);
    const { items } = await invoke(app.driver, 'library_list', { sort: 'title' });
    const books = items.map(({ book }) => book);
    await invoke(app.driver, 'work_create', { title: '가로등', books });
    return paths;
  };

  test('배율을 100%에서 150%로 바꾸고 켜면 보이는 크기가 같다', async (t) => {
    await start();
    await putWindow(app.driver, input, [100, 60, 1000, 640]);
    await app.driver.sleep(1_000); // 앱이 바뀐 자리를 저장할 때까지. 0.3초 가만히 있으면 저장한다
    const [before, view] = [await place(), await inner()];
    await quit();
    display.setScale(2);
    await start();
    const [now, larger] = [await place(), await inner()];
    t.diagnostic(`${before} ${view} → ${now} ${larger}`);
    assert.equal(larger[2], view[2] * 1.5);
    for (const i of [0, 1]) assert.ok(Math.abs(larger[i] - view[i]) <= 2, `${view} → ${larger}`);
  });

  test('Windows가 끝나며 앱을 끝내도 창과 읽던 쪽이 남고 비정상 종료로 알리지 않는다', async (t) => {
    const novel = writeBook(novels, '정류장');
    await start();
    await click(app.driver, 'update.ask.no');
    await openBook(app.driver, dataDir, novel);
    await putWindow(app.driver, input, [120, 80, 1000, 700]);
    await input.front();
    for (let i = 0; i < 3; i++) {
      await input.press('PageDown');
      await app.driver.sleep(400);
    }
    const [before, view, [paragraph]] = [await place(), await inner(), await shown(app.driver)];
    await app.driver.sleep(1_000);
    t.diagnostic(`창 ${await input.call('[Device]::EndSession()')}개에 알렸다`);
    await waitForNoApp();
    await quit().catch(() => {});
    assert.ok(!existsSync(join(dataDir, 'running')), '비정상 종료로 남았다');

    await start();
    assert.deepEqual([await place(), await inner()], [before, view]);
    const page = await run('return document.body.textContent');
    assert.ok(!page.includes(text('recovered.title')), '비정상 종료로 알렸다');
    await openBook(app.driver, dataDir, novel);
    assert.ok((await shown(app.driver)).includes(paragraph), `${paragraph}번째 문단이 없다`);
  });

  // 드라이버로 닫으면 비정상 종료라, 다시 켤 때 알리는 띠가 본문을 줄여 쪽이 다르게 나뉜다. 창을 닫는다.
  test('마지막 쪽에서 닫았다 켜고 바로 PageDown을 누르면 다음 파일 카드가 나온다', async () => {
    await start();
    await click(app.driver, 'update.ask.no');
    const [first] = await openWork();
    await openBook(app.driver, dataDir, first);
    await input.front();
    for (let i = 0; i < 10 && !(await shown(app.driver)).includes(40); i++) {
      await input.press('PageDown');
      await app.driver.sleep(500);
    }
    const last = await shown(app.driver);
    assert.ok(last.includes(40), `마지막 쪽이 아니다: ${last}`);
    await app.driver.sleep(1_000);
    await input.call('[Device]::Close()');
    await waitForNoApp();
    await quit().catch(() => {});

    await start();
    await openBook(app.driver, dataDir, first);
    assert.deepEqual(await shown(app.driver), last);
    await input.front();
    await input.press('PageDown');
    await app.driver.wait(until.elementLocated(By.css('[data-next-file]')), 5_000, '카드가 없다');
    await input.press('Enter');
    await app.driver.wait(async () => (await title()) === '가로등 2권', 5_000, '넘어가지 않았다');
  });

  for (const [step, scale] of [
    [1, 125],
    [2, 150],
  ]) {
    test(`배율 ${scale}%의 스크롤 모드에서 파일 끝의 PageDown은 다음 파일을 연다`, async () => {
      display.setScale(step);
      await start();
      await invoke(app.driver, 'settings_set', {
        patch: { 'reader.mode': 'scroll', 'update.enabled': false },
      });
      const [first] = await openWork();
      await quit();
      await start();
      assert.equal((await inner())[2], scale / 100);
      await openBook(app.driver, dataDir, first);
      await input.front();
      const trail = [];
      for (let i = 0; i < 30 && (await title()) !== '가로등 2권'; i++) {
        await input.press('PageDown');
        await app.driver.sleep(400);
        trail.push(
          await run(
            `const s = document.querySelector('.scroller'); return s && s.scrollHeight - s.clientHeight - s.scrollTop`,
          ),
        );
      }
      assert.equal(await title(), '가로등 2권', `끝에서 넘어가지 않았다: ${trail}`);
    });
  }
});
