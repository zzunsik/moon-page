// 장이나 책의 끝으로 옮긴 뒤의 자리와 진행률(#41). 짧은 장이 이어지면 화면 맨 위는 앞 장이다.
import type { Page } from '@playwright/test';
import { mockBook } from '../../src/lib/ipc/mock/reader';
import type { Settings } from '../../src/lib/ipc/types/Settings';
import { lastSaved, openBook, shows } from './reading';
import { expect, test } from './screens';

const scroll: Partial<Settings> = { 'reader.mode': 'scroll' };
const brief = mockBook('brief');

/** 화면 맨 아래에 끝이 놓인 장의 번호. 없으면 `null`이다. */
const endedAt = (page: Page) =>
  page.evaluate(() => {
    const { bottom } = document.querySelector('.scroller')!.getBoundingClientRect();
    const articles = [...document.querySelectorAll('[data-seg]')];
    const ended = articles.find((article) => {
      const end = article.querySelector('[data-p]:last-child')!.getBoundingClientRect().bottom;
      return Math.abs(end - bottom) < 20;
    });
    return ended ? Number(/제(\d+)화/.exec(ended.textContent)![1]) : null;
  });
/** 화면 맨 위에 처음이 놓인 장의 번호. 없으면 `null`이다. */
const startedAt = (page: Page) =>
  page.evaluate(() => {
    const { top } = document.querySelector('.scroller')!.getBoundingClientRect();
    const articles = [...document.querySelectorAll('[data-seg]')];
    const started = articles.find(
      (article) =>
        Math.abs(article.querySelector('[data-p]')!.getBoundingClientRect().top - top) < 20,
    );
    return started ? Number(/제(\d+)화/.exec(started.textContent)![1]) : null;
  });
const settled = (page: Page) => page.waitForTimeout(400);

/** 여덟째 장의 끝으로 간다. */
async function toEighthEnd(page: Page, query = '') {
  await openBook(page, `brief&at=${brief.toc.items[7].byte}${query}`, scroll);
  await page.keyboard.press('End');
  await expect.poll(() => endedAt(page)).toBe(8);
}

test.describe('스크롤 모드에서 짧은 장의 끝으로 간 뒤', () => {
  test('End를 또 눌러도 그 장의 끝에 머문다', async ({ page }) => {
    await toEighthEnd(page);
    for (let i = 0; i < 3; i += 1) {
      await settled(page);
      await page.keyboard.press('End');
      await settled(page);
      expect(await endedAt(page), `${i + 2}번째 End`).toBe(8);
    }
  });

  for (const [key, chapter] of [
    ['Home', 8],
    ['Control+PageUp', 7],
    ['Control+PageDown', 9],
  ] as const) {
    test(`${key}도 도착한 장부터 센다`, async ({ page }) => {
      await toEighthEnd(page);
      await settled(page);
      await page.keyboard.press(key);
      await expect.poll(() => startedAt(page)).toBe(chapter);
    });
  }

  for (const [how, query, wait] of [
    ['멈춘 뒤에', '', 400],
    ['멈추기 전에', '', 0],
    ['위쪽 글을 기다리는 중에', '&slow=300', 0],
  ] as const) {
    test(`독자가 움직이면 보이는 장부터 센다: ${how} End`, async ({ page }) => {
      await toEighthEnd(page, query);
      if (wait) await settled(page);
      // 위쪽 글이 붙기 전이면 올라갈 곳이 없을 수 있어 움직일 때까지 누른다.
      const top = () => page.locator('.scroller').evaluate(({ scrollTop }) => scrollTop);
      await expect(async () => {
        const before = await top();
        await page.keyboard.press('PageUp');
        expect(await top()).toBeLessThan(before);
      }).toPass();
      if (wait) await settled(page);
      await page.keyboard.press('End');
      await expect.poll(async () => (await endedAt(page)) ?? 99).toBeLessThan(8);
    });
  }

  test('책의 끝에서도 마지막 장부터 센다', async ({ page }) => {
    await openBook(page, 'brief', scroll);
    await page.keyboard.press('Control+End');
    await expect.poll(() => endedAt(page)).toBe(12);
    await settled(page);
    await page.keyboard.press('End');
    await settled(page);
    expect(await endedAt(page)).toBe(12);
    // 책 끝의 몇 장은 짧아서 화면 맨 위까지 올라오지 못한다. 올라올 수 있는 장까지 하나씩 간다.
    for (let i = 0; i < 4; i += 1) await page.keyboard.press('Control+PageUp');
    await expect.poll(() => startedAt(page)).toBe(8);
  });

  test('모드를 바꾸면 보이는 장부터 센다', async ({ page }) => {
    await toEighthEnd(page);
    await settled(page);
    await page.keyboard.press('Control+m');
    const chapter = () =>
      page.locator('.clip:not(.hidden) article').evaluate((article) => article.textContent);
    await expect.poll(chapter).toMatch(/^제[1-7]화/);
    const before = await chapter();
    await page.keyboard.press('End');
    await settled(page);
    expect(await chapter()).toBe(before);
  });
});

/** 진행률이 바뀐 차례. 부르기 전의 값부터 적는다. */
async function watchPercent(page: Page) {
  await page.evaluate(() => {
    const read = () => /(\d+)%/.exec(document.querySelector('main > p')!.textContent)![1];
    const seen = [read()];
    document.documentElement.dataset.percents = JSON.stringify(seen);
    new MutationObserver(() => {
      if (!document.querySelector('main > p') || read() === seen.at(-1)) return;
      seen.push(read());
      document.documentElement.dataset.percents = JSON.stringify(seen);
    }).observe(document.querySelector('main')!, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  });
  return async () =>
    (JSON.parse((await page.locator('html').getAttribute('data-percents'))!) as string[]).map(
      Number,
    );
}

const views = [
  ['1단', 1280, {}],
  ['2단', 1600, { 'reader.columns': '2' }],
  ['스크롤', 1280, scroll],
] as const satisfies [string, number, Partial<Settings>][];

for (const [name, width, settings] of views) {
  for (const [key, shape, chapter] of [
    ['End', 'short', 1],
    ['Control+End', 'short', 2],
    ['Control+End', 'brief', 11],
  ] as const) {
    test(`끝으로 옮길 때 진행률은 한 번만 바뀐다: ${name}, ${shape}, ${key}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 720 });
      const { toc, segments, size } = mockBook(shape);
      const at = shape === 'short' ? toc.items[1].byte : 0;
      await openBook(page, `${shape}&at=${at}&slow=100&save_ms=50`, settings);
      await settled(page);
      const percents = await watchPercent(page);
      await page.keyboard.press(key);
      const { start: seg, paragraphs } = segments[chapter];
      const last = paragraphs.length - 1;
      const end = { seg, para: last, ch: paragraphs[last].t.length - 1 };
      await expect.poll(() => shows(page, end)).toBe(true);
      // 위쪽 글이 다 붙은 뒤에 맨 위의 글자를 알린다. 그것을 저장한 뒤로도 더 바뀌지 않는지 본다.
      const reported = async () => {
        const place = await lastSaved(page);
        return place !== undefined && (place.seg !== seg || place.para !== last);
      };
      await expect.poll(reported, { timeout: 10_000 }).toBe(true);
      await page.waitForTimeout(600);
      const seen = await percents();
      expect(seen, `바뀐 차례 ${seen.join(' → ')}`).toHaveLength(2);
      const byte = await page.evaluate(
        () => JSON.parse(document.documentElement.dataset.shelf!).positions[1] as number,
      );
      // 책의 마지막 글이 보이면 자리와 상관없이 100%다(#221).
      const expected = key === 'Control+End' ? 100 : Math.round((byte / size) * 100);
      expect(seen[1]).toBe(expected);
    });
  }
}

/** `brief`의 끝으로 가서 다 자리 잡을 때까지 기다린다. */
async function toBookEnd(page: Page, settings: Partial<Settings>) {
  const { start: seg, paragraphs } = mockBook('brief').segments.at(-1)!;
  const para = paragraphs.length - 1;
  const shown = () => shows(page, { seg, para, ch: paragraphs[para].t.length - 1 });
  await openBook(page, 'brief&slow=100&save_ms=50', settings);
  await settled(page);
  await page.keyboard.press('Control+End');
  await expect.poll(shown).toBe(true);
  await settled(page);
  await expect(page.locator('main > p')).toContainText('100%');
  return shown;
}

for (const [name, width, settings] of views) {
  test(`책의 끝이 보이는 화면 안에서 목차로 건너뛰면 100%에서 바뀌지 않는다: ${name}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 720 });
    const shown = await toBookEnd(page, settings);
    const percents = await watchPercent(page);
    await page.keyboard.press('Control+t');
    await page.locator('aside ol').getByRole('button', { name: '제12화 12번째 정류장' }).click();
    if (await page.locator('aside').count()) await page.keyboard.press('Escape');
    await expect(page.locator('aside')).toHaveCount(0);
    await settled(page);
    // 늦게 바뀌는 것까지 본다.
    await page.waitForTimeout(600);
    expect(await shown()).toBe(true);
    expect(await percents()).toEqual([100]);
  });
}

test('스크롤 모드에서 책의 끝에서 앞으로 넘기면 진행률은 한 번만 바뀐다', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const shown = await toBookEnd(page, scroll);
  const percents = await watchPercent(page);
  await page.keyboard.press('PageUp');
  await expect.poll(shown).toBe(false);
  await settled(page);
  await page.waitForTimeout(600);
  const seen = await percents();
  expect(seen, `바뀐 차례 ${seen.join(' → ')}`).toHaveLength(2);
  expect(seen[1]).toBeLessThan(100);
});
