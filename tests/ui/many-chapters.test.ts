// 장이 수천 개인 책의 목차(#32).
import type { Page } from '@playwright/test';
import { mockBook } from '../../src/lib/ipc/mock/reader';
import { resizeWindow, scaledTest } from './scaled';
import { expect, test } from './screens';

// 추적이 동작마다 화면을 떠내면 보이지 않아 그리지 않은 줄까지 모두 배치한다. 앱은 60ms에 여는 목차가 4초 걸린다.
const trace = { mode: 'retain-on-failure', snapshots: false } as const;
test.use({ trace });
scaledTest.use({ trace });
// 서랍이 본문을 덮지 않는 창이다.
test.use({ viewport: { width: 1280, height: 720 } });

async function openBook(page: Page, query: string) {
  await page.goto(`/app.html?book=${query}`);
  await expect(page.locator('[data-seg]').first()).toBeAttached();
  await page.evaluate(() => document.fonts.ready);
}

const drawer = (page: Page) => page.getByRole('complementary', { name: '달빛 정류장' });
// 역할로 찾으면 모든 줄의 이름을 계산하느라 한 번에 몇 초가 걸린다.
const row = (page: Page, name: RegExp) => page.locator('aside li button').filter({ hasText: name });
const current = (page: Page) => page.locator('ol [aria-current="true"] span');
const savedByte = (page: Page) =>
  page.evaluate(() => JSON.parse(document.documentElement.dataset.shelf!).positions[1] as number);

test('장이 5,000개여도 읽는 장이 보이게 열리고, Tab 한 번에 목록을 지난다', async ({ page }) => {
  const { toc } = mockBook('many');
  await openBook(page, `many&at=${toc.items[3210].byte}`);
  await page.keyboard.press('Control+t');
  const now = row(page, /^제3211화.*읽는 중$/);
  await expect(now).toBeFocused();
  await expect(now).toBeInViewport({ ratio: 1 });
  await expect(drawer(page)).toContainText('장 5,000개 · 자동으로 찾음');

  await page.keyboard.press('ArrowDown');
  await expect(row(page, /^제3212화/)).toBeFocused();
  await page.keyboard.press('End');
  await expect(row(page, /^제5000화/)).toBeFocused();
  await expect(row(page, /^제5000화/)).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Home');
  await expect(row(page, /^제1화/)).toBeInViewport({ ratio: 1 });

  // 목록을 나가면 목록의 다음 줄이 아니라 본문이다. 다시 들어오면 있던 줄이다.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Shift+Tab');
  await expect(drawer(page).getByRole('tab', { name: '목차' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(row(page, /^제2화/)).toBeFocused();
  await page.keyboard.press('Tab');
  expect(await page.evaluate(() => document.activeElement!.closest('aside'))).toBeNull();

  await row(page, /^제2화/).focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => savedByte(page)).toBe(toc.items[1].byte);
  await expect(current(page)).toHaveText(toc.items[1].title);
});

test('글자가 200%인 채로 목차를 열어도 읽는 장이 보인다', async ({ page }) => {
  for (const [book, chapter] of [
    ['serial', 20],
    ['many', 3210],
  ] as const) {
    await openBook(page, `${book}&at=${mockBook(book).toc.items[chapter].byte}`);
    await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
    await page.keyboard.press('Control+t');
    const now = row(page, new RegExp(`^제${chapter + 1}화.*읽는 중$`));
    await expect(now).toBeFocused();
    await expect(now).toBeInViewport({ ratio: 1 });
  }
});

/**
 * 목차를 `times`번 여닫으며 열린 첫 프레임과 몇 프레임 뒤의 자리를 모은다. `again`이면 글자 크기를 바꿨다
 * 되돌려 화면을 다시 배치한 뒤의 자리도 모은다. 스크린샷 시험이 찍기 전에 하는 일이다.
 * `scrollTop`은 스크롤 자리, `off`는 읽는 장이 목록의 가운데에서 벗어난 px이다.
 */
const openings = (page: Page, options: { times: number; again: boolean }) =>
  page.evaluate(async ({ times, again }) => {
    const frame = () => new Promise((done) => requestAnimationFrame(done));
    const press = () =>
      dispatchEvent(new KeyboardEvent('keydown', { key: 't', code: 'KeyT', ctrlKey: true }));
    const place = () => {
      const list = document.querySelector('aside .content')!;
      const row = list.querySelector('[aria-current]')!.getBoundingClientRect();
      const box = list.getBoundingClientRect();
      const off = row.top + row.height / 2 - box.top - box.height / 2;
      return { scrollTop: list.scrollTop, off: Math.round(Math.abs(off)) };
    };
    const places = [];
    const { style } = document.documentElement;
    const size = style.fontSize;
    for (let i = 0; i < times; i++) {
      press();
      await frame();
      places.push(place());
      for (let j = 0; j < 3; j++) await frame();
      places.push(place());
      if (again) {
        style.fontSize = '150%';
        await frame();
        await frame();
        style.fontSize = size;
        await frame();
        await frame();
        places.push(place());
      }
      press();
      await frame();
    }
    return places;
  }, options);

for (const { book, chapter, size, times, again } of [
  { book: 'serial', chapter: 20, size: '100%', times: 100, again: false },
  { book: 'serial', chapter: 20, size: '100%', times: 20, again: true },
  { book: 'serial', chapter: 20, size: '200%', times: 20, again: true },
  { book: 'many', chapter: 3210, size: '100%', times: 100, again: false },
  { book: 'many', chapter: 3210, size: '200%', times: 20, again: false },
]) {
  test(`목차를 ${times}번 열어도 늘 같은 자리에서 읽는 장이 가운데에 있다: ${book} ${size}${again ? ' 다시 배치' : ''}`, async ({
    page,
  }) => {
    // 장 5,000개를 100번 여닫으면 CI에서 15초, 부하가 있는 Windows PC에서 22~36초 걸린다(#176).
    if (book === 'many' && times === 100) test.setTimeout(60_000);
    await openBook(page, `${book}&at=${mockBook(book).toc.items[chapter].byte}`);
    await page.evaluate((size) => (document.documentElement.style.fontSize = size), size);

    const places = await openings(page, { times, again });

    expect(places).toHaveLength(times * (again ? 3 : 2));
    expect(Math.max(...places.map(({ off }) => off))).toBeLessThanOrEqual(1);
    expect([...new Set(places.map(({ scrollTop }) => scrollTop))]).toHaveLength(1);
  });
}

for (const { book, chapter } of [
  { book: 'serial', chapter: 20 },
  { book: 'many', chapter: 3210 },
]) {
  test(`목차를 연 채 글자와 창의 크기가 바뀌어도 읽는 장이 가운데에 남는다: ${book}`, async ({
    page,
  }) => {
    await openBook(page, `${book}&at=${mockBook(book).toc.items[chapter].byte}`);
    const off = () =>
      page.evaluate(() => {
        const list = document.querySelector('aside .content')!.getBoundingClientRect();
        const row = document.querySelector('aside [aria-current]')!.getBoundingClientRect();
        return Math.round(Math.abs(row.top + row.height / 2 - list.top - list.height / 2));
      });
    const resize = (size: string) =>
      page.evaluate((size) => (document.documentElement.style.fontSize = size), size);

    await page.keyboard.press('Control+t');
    for (const size of ['200%', '150%', '100%']) {
      await resize(size);
      await expect.poll(off, size).toBeLessThanOrEqual(1);
    }
    await page.setViewportSize({ width: 960, height: 600 });
    await expect.poll(off, '창').toBeLessThanOrEqual(1);
  });
}

test('목록을 만진 뒤에는 글자 크기가 바뀌어도 읽는 장으로 되돌리지 않는다', async ({ page }) => {
  const now = row(page, /읽는 중$/);
  const open = async () => {
    await openBook(page, `serial&at=${mockBook('serial').toc.items[20].byte}`);
    await page.keyboard.press('Control+t');
    await expect(now).toBeInViewport({ ratio: 1 });
  };
  const grow = () =>
    page.evaluate(async () => {
      document.documentElement.style.fontSize = '120%';
      for (let i = 0; i < 5; i++) await new Promise((done) => requestAnimationFrame(done));
    });

  await open();
  await page.mouse.move(180, 400);
  await page.mouse.wheel(0, -2000);
  await expect(row(page, /^제1화/)).toBeInViewport({ ratio: 1 });
  await grow();
  await expect(now).not.toBeInViewport();

  await open();
  await page.keyboard.press('Home');
  await expect(row(page, /^제1화/)).toBeInViewport({ ratio: 1 });
  await grow();
  await expect(now).not.toBeInViewport();
});

test('읽는 장의 이름이 목록보다 길면 첫머리부터 보인다', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 600 });
  await openBook(page, 'names');
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  await page.keyboard.press('Control+t');

  const heights = await page.evaluate(() => {
    const list = document.querySelector('aside .content')!.getBoundingClientRect();
    const row = document.querySelector('aside [aria-current]')!.getBoundingClientRect();
    return { list: list.height, row: row.height };
  });
  expect(heights.row).toBeGreaterThan(heights.list);
  const cut = () =>
    page.evaluate(() => {
      const list = document.querySelector('aside .content')!.getBoundingClientRect();
      const row = document.querySelector('aside [aria-current]')!.getBoundingClientRect();
      return Math.round(list.top - row.top);
    });
  await expect.poll(cut).toBeLessThanOrEqual(0);
});

/** 화면이 다시 배치되고 그 뒤의 관찰까지 끝나기를 기다린다. */
const settle = (page: Page) =>
  page.evaluate(async () => {
    for (let i = 0; i < 6; i++) await new Promise((done) => requestAnimationFrame(done));
  });

/** 읽는 장이 목록의 가운데에서 벗어난 px. */
const offCenter = (page: Page) =>
  page.evaluate(() => {
    const list = document.querySelector('aside .content')!.getBoundingClientRect();
    const row = document.querySelector('aside [aria-current]')!.getBoundingClientRect();
    return Math.round(Math.abs(row.top + row.height / 2 - list.top - list.height / 2));
  });

/** 제`chapter`화에서 책을 열고 목차를 연다. */
async function openContents(page: Page, book: 'serial' | 'many', chapter: number, size = '100%') {
  await openBook(page, `${book}&at=${mockBook(book).toc.items[chapter - 1].byte}`);
  await page.evaluate((size) => (document.documentElement.style.fontSize = size), size);
  await page.keyboard.press('Control+t');
  const now = row(page, new RegExp(`^제${chapter}화.*읽는 중$`));
  await expect(now).toBeFocused();
  await expect(now).toBeInViewport({ ratio: 1 });
}

/**
 * 키를 누르지 않고 초점만 한 줄씩 60번 옮기며, 멈춘 뒤 목록 밖에 남은 줄의 이름을 모은다.
 * 화면 읽기 프로그램이 화살표를 가로채면 이렇게 옮긴다.
 */
const hiddenWhileFocusMoves = (page: Page, step: number) =>
  page.evaluate(async (step) => {
    const list = document.querySelector('aside .content')!;
    const rows = [...list.querySelectorAll('button')];
    let at = rows.findIndex((row) => row.getAttribute('aria-current') === 'true');
    const hidden: (string | null)[] = [];
    for (let i = 0; i < 60; i++) {
      at += step;
      rows[at].focus();
      for (let j = 0; j < 3; j++) await new Promise((done) => requestAnimationFrame(done));
      const row = rows[at].getBoundingClientRect();
      const box = list.getBoundingClientRect();
      if (row.top < box.top - 1 || row.bottom > box.bottom + 1) hidden.push(rows[at].textContent);
    }
    return hidden;
  }, step);

for (const { size, step } of [
  { size: '100%', step: 1 },
  { size: '100%', step: -1 },
  { size: '200%', step: 1 },
]) {
  test(`키 없이 초점만 옮겨도 초점이 있는 줄이 보인다: ${size} ${step}`, async ({ page }) => {
    await openContents(page, 'many', 3211, size);

    expect(await hiddenWhileFocusMoves(page, step)).toEqual([]);
  });
}

test('초점을 옮겼으면 스크롤되지 않았어도 읽는 장으로 되돌리지 않는다', async ({ page }) => {
  await openContents(page, 'serial', 21);
  await row(page, /^제16화/).focus();
  await settle(page);
  expect(await offCenter(page)).toBeLessThanOrEqual(1);

  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  await settle(page);

  expect(await offCenter(page)).toBeGreaterThan(50);
});

for (const rows of [30, 190, -190]) {
  test(`초점 없이 스크롤만 옮겨도 읽는 장으로 되돌아가지 않는다: ${rows}줄`, async ({ page }) => {
    await openContents(page, 'many', 3211);
    await settle(page);

    const target = row(page, new RegExp(`^제${3211 + rows}화`));
    await target.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await settle(page);
    await expect(target).toBeInViewport({ ratio: 1 });

    await page.setViewportSize({ width: 960, height: 640 });
    await settle(page);
    await expect(target).toBeInViewport({ ratio: 1 });
  });
}

test.describe('터치 화면', () => {
  test.use({ hasTouch: true });

  test('손가락으로 내린 뒤에는 글자 크기가 바뀌어도 되돌리지 않는다', async ({ page }) => {
    await openContents(page, 'serial', 21);

    const client = await page.context().newCDPSession(page);
    for (let swipe = 0; swipe < 3; swipe++) {
      await client.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: 180, y: 250 }],
      });
      for (let y = 270; y <= 570; y += 20) {
        await client.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ x: 180, y }],
        });
      }
      await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    }
    await expect(row(page, /^제1화/)).toBeInViewport({ ratio: 1 });
    await page.evaluate(() => (document.documentElement.style.fontSize = '120%'));
    await settle(page);

    await expect(row(page, /읽는 중$/)).not.toBeInViewport();
  });
});

test('스크롤 막대를 끈 뒤에는 글자 크기가 바뀌어도 되돌리지 않는다', async ({
  playwright,
  baseURL,
}) => {
  // 시험용 브라우저는 스크롤 막대를 숨긴다. 이 시험만 막대가 보이는 브라우저를 따로 띄운다.
  const browser = await playwright.chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] });
  try {
    const page = await browser.newPage({ baseURL, viewport: { width: 960, height: 720 } });
    // macOS의 막대는 내용 위에 겹쳐 너비가 0이다. 어느 OS에서나 끌 수 있게 너비를 정한다.
    await page.addInitScript(() => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(
        '::-webkit-scrollbar { width: 15px } ::-webkit-scrollbar-thumb { background: gray }',
      );
      document.adoptedStyleSheets = [sheet];
    });
    await openContents(page, 'serial', 21);
    await settle(page);
    const bar = await page.locator('aside .content').evaluate((element) => {
      const { right, top } = element.getBoundingClientRect();
      const { scrollTop, scrollHeight, clientHeight, offsetWidth, clientWidth } =
        element as HTMLElement;
      const middle = (clientHeight * (scrollTop + clientHeight / 2)) / scrollHeight;
      return { width: offsetWidth - clientWidth, right, top, middle };
    });
    expect(bar.width).toBe(15);

    const x = bar.right - bar.width / 2;
    await page.mouse.move(x, bar.top + bar.middle);
    await page.mouse.down();
    await page.mouse.move(x, bar.top, { steps: 5 });
    await expect(row(page, /^제1화/)).toBeInViewport({ ratio: 1 });
    await page.evaluate(() => (document.documentElement.style.fontSize = '120%'));
    await settle(page);

    await expect(row(page, /읽는 중$/)).not.toBeInViewport();
    await page.mouse.up();
  } finally {
    await browser.close();
  }
});

for (const focus of ['목록', '본문']) {
  test(`장을 넘긴 뒤 창이 바뀌면 지금 읽는 장이 가운데에 온다: 초점은 ${focus}`, async ({
    page,
  }) => {
    await openContents(page, 'serial', 21);
    if (focus === '본문') await row(page, /^제21화/).evaluate((element) => element.blur());

    for (let chapter = 22; chapter <= 27; chapter++) {
      await page.keyboard.press('Control+PageDown');
      await expect(current(page)).toHaveText(new RegExp(`^제${chapter}화`));
    }
    await page.setViewportSize({ width: 960, height: 600 });

    await expect.poll(() => offCenter(page)).toBeLessThanOrEqual(1);
    // 열 때의 줄에 초점을 남기면 보이지 않는 곳에 있게 된다.
    if (focus === '목록') await expect(row(page, /^제27화.*읽는 중$/)).toBeFocused();
  });
}

test('목록이 짧아져 스크롤이 끝에서 당겨져도 독자가 옮긴 것으로 보지 않는다', async ({ page }) => {
  await openContents(page, 'serial', 35, '200%');

  for (const { size, height } of [
    { size: '100%', height: 1400 },
    { size: '200%', height: 720 },
    { size: '100%', height: 1000 },
    { size: '150%', height: 480 },
  ]) {
    await page.setViewportSize({ width: 960, height });
    // 자리를 읽으면 프레임을 기다리지 않고 바로 다시 배치한다.
    await page.evaluate((size) => {
      document.documentElement.style.fontSize = size;
      return document.querySelector('aside .content')!.scrollTop;
    }, size);
    await settle(page);
  }

  await expect.poll(() => offCenter(page)).toBeLessThanOrEqual(1);
});

/** 글자와 창의 크기를 바꾸고, 프레임을 기다리지 않고 바로 다시 배치한다. */
async function change(page: Page, size: string, height: number) {
  await page.setViewportSize({ width: 960, height });
  await page.evaluate((size) => {
    document.documentElement.style.fontSize = size;
    return document.querySelector('aside .content')!.scrollTop;
  }, size);
  await settle(page);
}

test('장이 5,000개여도 글자와 창의 크기를 잇달아 바꾼 뒤 읽는 장이 가운데에 남는다', async ({
  page,
}) => {
  await openContents(page, 'many', 3211);

  for (const [size, height] of [
    ['200%', 480],
    ['90%', 1000],
    ['100%', 300],
    ['100%', 720],
  ] as const) {
    await change(page, size, height);
    await expect.poll(() => offCenter(page), `${size} ${height}`).toBeLessThanOrEqual(1);
  }
});

for (const { scale, chapter, window, size } of [
  { scale: 1.25, chapter: 5000, window: [1900, 1100], size: '100%' },
  { scale: 1.25, chapter: 5000, window: [1900, 1400], size: '100%' },
  { scale: 1.25, chapter: 4990, window: [1900, 1400], size: '100%' },
  { scale: 1.5, chapter: 5000, window: [1900, 1100], size: '100%' },
  { scale: 1.5, chapter: 3211, window: [960, 720], size: '200%' },
  { scale: 1.5, chapter: 4900, window: [960, 720], size: '150%' },
]) {
  scaledTest.describe(`화면 배율 ${scale * 100}%`, () => {
    scaledTest.use({ scale });

    scaledTest(
      `목록이 짧아져도 읽는 장이 보인다: 제${chapter}화, ${window.join('×')}, ${size}`,
      async ({ page }) => {
        await openContents(page, 'many', chapter, size);
        await resizeWindow(page, window[0], window[1]);
        await settle(page);

        await page.evaluate(() => (document.documentElement.style.fontSize = '100%'));
        await resizeWindow(page, 960, 720);
        await settle(page);

        await expect(row(page, /읽는 중$/)).toBeInViewport({ ratio: 0.9 });
      },
    );
  });
}

/** `run`을 하는 동안 Chromium이 화면을 다시 배치한 횟수. */
async function layoutsDuring(page: Page, run: () => Promise<void>) {
  const client = await page.context().newCDPSession(page);
  await client.send('Performance.enable');
  const count = async () => {
    const { metrics } = await client.send('Performance.getMetrics');
    return metrics.find(({ name }) => name === 'LayoutCount')!.value;
  };
  // 세는 것이 켜졌는지 먼저 본다. 켜지지 않으면 늘 0이다.
  await page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement('div'));
    void probe.offsetHeight;
    probe.remove();
  });
  const before = await count();
  expect(before).toBeGreaterThan(0);
  await run();
  return (await count()) - before;
}

// 고치기 전에는 지나는 줄마다 다시 배치했다(#175). 느린 코드에서도 시간 제한보다 단언이 먼저 실패하게,
// 초점이 있는 줄부터 목록의 끝이나 처음까지 500줄만 지나게 한다.
for (const { from, chapter, key, to } of [
  { from: '읽는 장', chapter: 4501, key: 'Tab', to: '본문' },
  { from: '읽는 장', chapter: 500, key: 'Shift+Tab', to: '탭' },
  { from: '탭', chapter: 500, key: 'Tab', to: '읽는 장' },
  { from: '본문', chapter: 4501, key: 'Shift+Tab', to: '읽는 장' },
]) {
  test(`긴 목차를 지날 때 줄마다 다시 배치하지 않는다: ${from}에서 ${key}`, async ({ page }) => {
    await openContents(page, 'many', chapter);
    const tab = drawer(page).getByRole('tab', { name: '목차' });
    if (from === '탭') await tab.focus();
    if (from === '본문') {
      // 본문을 누르면 그 뒤의 Tab은 누른 자리에서 시작한다.
      await page.mouse.click(900, 360);
      expect(await page.evaluate(() => document.activeElement!.closest('aside'))).toBeNull();
    }
    await settle(page);

    const layouts = await layoutsDuring(page, async () => {
      await page.keyboard.press(key);
      await settle(page);
    });

    expect(layouts).toBeLessThan(50);
    if (to === '탭') await expect(tab).toBeFocused();
    else if (to === '읽는 장') await expect(row(page, /읽는 중$/)).toBeFocused();
    else expect(await page.evaluate(() => document.activeElement!.closest('aside'))).toBeNull();
  });
}

test('목록을 스크롤한 뒤 Tab으로 나가도 보던 줄이 그 자리에 있다', async ({ page }) => {
  await openContents(page, 'many', 3211);
  const middle = () =>
    page.evaluate(() => {
      const box = document.querySelector('aside .content')!.getBoundingClientRect();
      const seen = document
        .elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)!
        .closest('li')!;
      return { title: seen.textContent, top: seen.getBoundingClientRect().top };
    });
  await page.mouse.move(180, 400);
  // 열 때 그려 둔 줄을 벗어날 만큼 굴린다.
  for (let i = 0; i < 5; i++) {
    await page.mouse.wheel(0, 900);
    await settle(page);
  }
  const before = await middle();
  expect(before.title).not.toContain('읽는 중');

  await page.keyboard.press('Tab');
  await settle(page);

  expect(await page.evaluate(() => document.activeElement!.closest('aside'))).toBeNull();
  const after = await middle();
  expect(after.title).toBe(before.title);
  expect(Math.abs(after.top - before.top)).toBeLessThanOrEqual(1);
});

test('Tab으로 나간 뒤 글자와 창의 크기가 바뀌어도 읽는 장이 가운데에 남는다', async ({ page }) => {
  await openContents(page, 'many', 3211);
  await page.keyboard.press('Tab');
  await settle(page);
  expect(await offCenter(page)).toBeLessThanOrEqual(1);

  for (const [size, height] of [
    ['200%', 480],
    ['100%', 720],
  ] as const) {
    await change(page, size, height);
    await expect.poll(() => offCenter(page), `${size} ${height}`).toBeLessThanOrEqual(1);
  }
});

/**
 * 목록 위에서 휠을 굴리고 곧바로 `key`를 누른다. 스크롤은 키를 처리한 바로 뒤, 다음 프레임 전에 온다.
 *
 * 브라우저는 휠을 다른 스레드에서 스크롤하고 다음 프레임에야 페이지에 알린다. 그 사이에 온 키는 옛 자리를
 * 본다. 실제 휠로는 스크롤과 키 가운데 무엇이 먼저 올지 그때그때 다르다. 그래서 휠 이벤트는 실제로 보내되
 * 그 스크롤만 막아 두었다가 정한 때에 옮긴다.
 *
 * 휠만큼 스크롤했을 때 목록 가운데에 올 줄이 와야 할 자리에서 벗어난 px을 돌려준다.
 */
async function wheelThenKey(page: Page, delta: number, key: string) {
  await page.mouse.move(180, 400);
  const start = await page.evaluateHandle((delta) => {
    const list = document.querySelector('aside .content')!;
    const { top, height } = list.getBoundingClientRect();
    const target = top + height / 2 + delta;
    // 읽는 장에서 가까운 줄이라 모두 실제 높이다. 위의 줄이 그려져도 서로의 거리는 그대로다.
    const seen = [...list.querySelectorAll('li')].find(
      (row) => row.getBoundingClientRect().bottom > target,
    )!;
    const wheeled = new Promise<void>((done) => {
      const hold = (event: Event) => {
        event.preventDefault();
        done();
      };
      list.addEventListener('wheel', hold, { passive: false, once: true });
    });
    const { scrollTop } = list;
    let atKey: number | null = null;
    // 목차가 열린 뒤에 더하므로 앱이 키를 처리한 다음에 불린다.
    const land = ({ key }: KeyboardEvent) => {
      if (key !== 'Tab') return;
      removeEventListener('keydown', land);
      atKey = list.scrollTop;
      list.scrollTop += delta;
    };
    addEventListener('keydown', land);
    return {
      wheeled,
      seen,
      expected: seen.getBoundingClientRect().top - delta,
      scrollTop,
      landed: () => atKey !== null,
    };
  }, delta);

  await page.mouse.wheel(0, delta);
  await start.evaluate(({ wheeled }) => wheeled);
  // 스크롤이 먼저 왔다면 보려는 순서가 아니다.
  expect(
    await start.evaluate(
      ({ scrollTop }) => document.querySelector('aside .content')!.scrollTop - scrollTop,
    ),
  ).toBe(0);
  await page.keyboard.press(key);
  await settle(page);

  expect(await start.evaluate(({ landed }) => landed())).toBe(true);
  return start.evaluate(({ seen, expected }) => seen.getBoundingClientRect().top - expected);
}

// 스크롤이 오기 전에 Tab이 줄을 모두 그리면 위의 줄 높이가 바뀐 만큼 목록이 튀거나, 읽는 장으로 되돌아갔다(#175).
for (const { book, titles } of [
  { book: 'many', titles: '보통 제목' },
  { book: 'many_names', titles: '긴 제목이 섞임' },
]) {
  for (const key of ['Tab', 'Shift+Tab']) {
    for (const delta of [-1200, 1200]) {
      test(`목차를 연 뒤 처음 굴린 휠 바로 뒤에 ${key}을 눌러도 보던 줄이 그 자리에 있다: ${titles}, ${delta}`, async ({
        page,
      }) => {
        await openBook(page, `${book}&at=${mockBook(book).toc.items[4699].byte}`);
        await page.keyboard.press('Control+t');
        await expect(row(page, /^제4700화.*읽는 중$/)).toBeFocused();
        await settle(page);
        expect(await offCenter(page)).toBeLessThanOrEqual(1);

        const off = await wheelThenKey(page, delta, key);

        expect(Math.abs(off)).toBeLessThanOrEqual(1);
        const tab = drawer(page).getByRole('tab', { name: '목차' });
        if (key === 'Shift+Tab') await expect(tab).toBeFocused();
        else expect(await page.evaluate(() => document.activeElement!.closest('aside'))).toBeNull();
      });
    }
  }
}
