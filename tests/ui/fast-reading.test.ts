// 화면 읽기 프로그램의 ↓와 ↑를 빠르게 눌러 장을 넘을 때 읽는 곳보다 앞의 글이 빠지지 않는지 본다(#214). NVDA는
// 읽는 자리를 글의 맨 앞부터 센 글자 수로 알아서, 키를 처리하는 사이에 앞의 글이 빠지면 그만큼 건너뛴다.
import type { Page } from '@playwright/test';
import { mockBook } from '../../src/lib/ipc/mock/reader';
import { openBook, press, visible } from './reading';
import { expect, test } from './screens';

/** 한 문단에 걸리는 시간(ms). 긴 문단은 NVDA가 두 줄로 읽는다. */
const FAST = 60;
const SLOW = 550;

/** 시험할 책의 문단 이름과 자리. 문단 수에는 제목도 센다. */
function named(shape: string) {
  const book = mockBook(shape);
  const perChapter = book.segments[0].paragraphs.length;
  const names = book.segments.flatMap(({ start, paragraphs }) =>
    paragraphs.map((_, para) => `${start}:${para}`),
  );
  /** `chapter`의 `para`번째 문단이 책에서 몇 번째인지. */
  const nth = (chapter: number, para = 0) => chapter * perChapter + para;
  /** 멈춘 뒤에 읽히는 것. 앞 장은 마지막 열 문단까지, 다음 장은 다 읽힌다. */
  const settled = (chapter: number) =>
    names.slice(Math.max(0, nth(chapter) - Math.min(10, perChapter)), nth(chapter + 2));
  return { book, names, nth, settled };
}
const { book, names, nth, settled } = named('serial');
/** 장이 25문단이라, 지나온 장을 다 남기지 않으면 앞의 15문단이 빠진다. */
const long = named('short');

/** 읽기 프로그램에 있는 문단. */
const readable = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.view [data-p]')]
      .filter((each) => getComputedStyle(each).visibility === 'visible')
      .map((each) => `${each.closest<HTMLElement>('[data-seg]')!.dataset.seg}:${each.dataset.p}`),
  );

/**
 * `from`번째 문단부터 `to`번째까지 한 문단에 `ms`씩 읽는다. 앱에 오는 것은 보이지 않는 문단을 가운데로 옮기는
 * 스크롤뿐이다. 읽는 문단보다 앞에 있다가 빠진 문단을 돌려준다.
 */
const walk = (page: Page, from: number, to: number, ms: number, of = names) =>
  page.evaluate(
    async ([names, from, to, ms]) => {
      const find = (name: string) => {
        const [seg, para] = name.split(':');
        const found = document.querySelector<HTMLElement>(`[data-seg="${seg}"] [data-p="${para}"]`);
        return found && getComputedStyle(found).visibility === 'visible' ? found : null;
      };
      const lost = new Set<string>();
      let before: string[] = [];
      const start = performance.now();
      const step = from <= to ? 1 : -1;
      for (let i = 0; i <= Math.abs(to - from); i += 1) {
        const at = from + i * step;
        // 늦게 깬 만큼 다음에 덜 기다려 빠르기를 지킨다.
        const wait = start + i * ms - performance.now();
        await new Promise((done) => setTimeout(done, Math.max(0, wait)));
        let paragraph = find(names[at]);
        for (let tries = 0; !paragraph && tries < 100; tries += 1) {
          await new Promise((done) => setTimeout(done, 10));
          paragraph = find(names[at]);
        }
        if (!paragraph) throw new Error(`읽을 문단이 없다: ${names[at]}`);
        for (const name of before) if (!find(name)) lost.add(name);
        before = names.slice(0, at).filter(find);
        const clip = paragraph.closest('.clip')!;
        const view = clip.getBoundingClientRect();
        const { left, right } = paragraph.getBoundingClientRect();
        if (left < view.left || right > view.right)
          clip.scrollLeft += (left + right - view.left - view.right) / 2;
      }
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      return [...lost];
    },
    [of, from, to, ms] as const,
  );

test('빠르게 읽어 내려가는 동안에는 지나온 글이 빠지지 않고, 멈추면 앞 장만 남는다', async ({
  page,
}) => {
  await openBook(page, 'serial');
  expect(await walk(page, 0, nth(6, 2), FAST)).toEqual([]);
  // 다음 장은 조금 늦게 오기도 한다. 멈춘 뒤에 빼기 전에 본다.
  await expect.poll(() => readable(page), { timeout: 2_000 }).toEqual(names.slice(0, nth(8)));
  await expect.poll(() => readable(page), { timeout: 15_000 }).toEqual(settled(6));
});

test('장이 10문단보다 길어도 빠르게 읽는 동안에는 지나온 글이 다 남고, 멈추면 앞 장의 마지막 10문단만 남는다', async ({
  page,
}) => {
  await openBook(page, 'short');
  expect(await walk(page, 0, long.nth(2, 2), FAST, long.names)).toEqual([]);
  expect(await readable(page)).toEqual(long.names);
  await expect.poll(() => readable(page), { timeout: 15_000 }).toEqual(long.settled(2));
});

// 넓은 화면은 한 번에 많이 보여, 빠르게 읽어도 다음 쪽까지 몇 초씩 걸린다.
for (const [width, height] of [
  [1920, 1080],
  [2560, 1440],
]) {
  for (const ms of [60, 90, 120, 150, 200]) {
    test(`넓은 화면에서 한 줄에 ${ms}ms로 읽어도 지나온 글이 빠지지 않는다: ${width}×${height}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await openBook(page, 'short');
      // 첫 장은 앞에 뺄 것이 없다. 장을 넘은 뒤에 끝까지 읽는다.
      expect(await walk(page, long.nth(0, 12), long.nth(2, 24), ms, long.names)).toEqual([]);
    });
  }
}

test('빠르게 오래 읽으면 지나온 글을 상한까지만 남기고, 넘으면 한 번에 뺀다', async ({ page }) => {
  // 조각 하나가 43,000자에 가깝다. 다 읽으면 오래 걸려, 60문단씩 건너뛰고 시계를 그만큼만 돌린다.
  const { names, nth } = named('full');
  await openBook(page, 'full');
  await page.evaluate(() => {
    const clock = { now: performance.now() };
    Object.assign(window, { clock });
    performance.now = () => clock.now;
  });
  const kept: number[] = [];
  let read = 0;
  for (let chapter = 0; chapter < 5; chapter += 1) {
    for (let para = 0; para < 540; para += 60) {
      const at = nth(chapter, para);
      await page.evaluate(
        (ms) => {
          (window as unknown as { clock: { now: number } }).clock.now += ms;
        },
        (at - read) * FAST,
      );
      await walk(page, at, at, 0, names);
      read = at;
    }
    // 지금 조각과 앞뒤 조각까지 센다.
    await expect(
      page.locator(`[data-seg="${names[nth(chapter + 1)].split(':')[0]}"]`),
    ).toBeAttached();
    kept.push(await page.locator('[data-seg]').count());
  }
  expect(kept).toEqual([2, 3, 4, 5, 3]);
});

test('천천히 읽으면 장을 넘을 때마다 바로 앞 장만 남는다', async ({ page }) => {
  await openBook(page, 'serial');
  await walk(page, nth(0, 2), nth(3, 1), SLOW);
  await expect.poll(() => readable(page), { timeout: 1_000 }).toEqual(settled(3));
});

test('빠르게 읽다가 천천히 읽으면 지나온 글이 빠진다', async ({ page }) => {
  await openBook(page, 'serial');
  await walk(page, 0, nth(4, 1), FAST);
  expect((await readable(page))[0]).toBe(names[0]);
  await walk(page, nth(4, 1), nth(6, 1), SLOW);
  await expect.poll(() => readable(page), { timeout: 1_000 }).toEqual(settled(6));
});

test('빠르게 지나온 장으로 거슬러 읽어도 그 쪽이 펴지고, 글이 빠지거나 겹치지 않는다', async ({
  page,
}) => {
  await openBook(page, 'serial');
  await walk(page, 0, nth(5, 2), FAST);
  await walk(page, nth(5, 2), nth(1, 3), FAST);
  const text = book.segments[1].paragraphs[3].t.replace(/\s/g, '');
  expect((await visible(page)).text).toContain(text);
  const read = await readable(page);
  const at = names.indexOf(read[0]);
  expect(read).toEqual(names.slice(at, at + read.length));
  await expect.poll(() => readable(page), { timeout: 15_000 }).toEqual(settled(1));
});

test('빠르게 읽은 뒤 키로 넘기면 그 쪽부터 넘어가고 앞 장만 남는다', async ({ page }) => {
  await openBook(page, 'serial');
  await walk(page, 0, nth(4, 1), FAST);
  const { text } = await visible(page);
  await press(page, 'PageDown');
  await press(page, 'PageUp');
  expect((await visible(page)).text).toBe(text);
  await press(page, 'PageDown');
  expect(await page.locator('[data-seg]').count()).toBeLessThanOrEqual(3);
});

test('빠르게 읽은 뒤 바로 닫고 다시 열면 읽던 쪽이 나온다', async ({ page }) => {
  await openBook(page, 'serial&library=6&open=3&at=0');
  await walk(page, 0, nth(4, 1), FAST);
  const { text } = await visible(page);
  await page.keyboard.press('Control+w');
  await expect(page.getByRole('heading', { name: '서재', exact: true })).toBeVisible();
  await page.evaluate(() =>
    dispatchEvent(new CustomEvent('app-event', { detail: { type: 'open_requested', book: 3 } })),
  );
  await expect(page.locator('[data-seg]').first()).toBeAttached();
  await expect.poll(async () => (await visible(page)).text).toBe(text);
});
