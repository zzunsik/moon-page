// 장이 수천 개인 책의 목차(#32).
import type { Page } from '@playwright/test';
import { mockBook } from '../../src/lib/ipc/mock/reader';
import { expect, test } from './screens';

// 추적이 동작마다 화면을 떠내면 보이지 않아 그리지 않은 줄까지 모두 배치한다. 앱은 60ms에 여는 목차가 4초 걸린다.
test.use({ trace: { mode: 'retain-on-failure', snapshots: false } });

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
