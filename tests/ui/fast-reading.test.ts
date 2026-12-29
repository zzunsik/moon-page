// 화면 읽기 프로그램의 ↓와 ↑를 빠르게 눌러 장을 넘을 때 읽는 곳보다 앞의 글이 빠지지 않는지 본다(#214). NVDA는
// 읽는 자리를 글의 맨 앞부터 센 글자 수로 알아서, 키를 처리하는 사이에 앞의 글이 빠지면 그만큼 건너뛴다.
import type { Page } from '@playwright/test';
import { mockBook } from '../../src/lib/ipc/mock/reader';
import { readingLines } from '../../src/lib/reader/reading-lines';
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
const brief = named('brief');

/** 읽기 프로그램에 있는 문단. */
const readable = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.view [data-p]')]
      .filter((each) => getComputedStyle(each).visibility === 'visible')
      .map((each) => `${each.closest<HTMLElement>('[data-seg]')!.dataset.seg}:${each.dataset.p}`),
  );

/**
 * `from`번째 문단부터 `to`번째까지 한 문단에 `ms`씩 읽는다. 이름에 줄 번호까지 있으면 문단이 아니라 줄이다.
 * 앱에 오는 것은 보이지 않는 문단을 가운데로 옮기는 스크롤뿐이다. 읽는 문단보다 앞에 있다가 빠진 문단을 돌려준다.
 */
const walk = (page: Page, from: number, to: number, ms: number, of = names) =>
  page.evaluate(
    async ([names, from, to, ms]) => {
      const find = (name: string) => {
        const [seg, para, line] = name.split(':');
        const paragraph = document.querySelector<HTMLElement>(
          `[data-seg="${seg}"] [data-p="${para}"]`,
        );
        const lines = paragraph?.querySelectorAll<HTMLElement>('[data-line]');
        const found = lines?.[Number(line ?? NaN)] ?? paragraph;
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

// 한 문단을 읽는 동안 쪽이 몇 번 넘어간다. 문단 안의 줄까지 세지 않으면 그 사이를 느리게 읽은 것으로 본다.
for (const ms of [40, 90, 150]) {
  test(`여러 쪽에 걸친 문단이 있어도 한 줄에 ${ms}ms로 읽는 동안에는 지나온 글이 빠지지 않는다`, async ({
    page,
  }) => {
    const { segments } = mockBook('rows');
    const chapters = segments.map(({ start, paragraphs }) =>
      paragraphs.flatMap(({ t }, para) => readingLines(t).map((_, i) => `${start}:${para}:${i}`)),
    );
    const lines = chapters.flat();
    await openBook(page, 'rows');
    const pages = await page
      .locator('[data-p="2"]')
      .first()
      .evaluate((each) => new Set([...each.getClientRects()].map(({ left }) => left)).size);
    expect(pages).toBeGreaterThan(2);
    // 장을 두 번 넘은 뒤에야 빠질 글이 있다.
    const [from, to] = [chapters[1][0], chapters[3][0]].map((each) => lines.indexOf(each));
    expect(await walk(page, from - 3, to - 1, ms, lines)).toEqual([]);
  });
}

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

/** 읽는 동안 읽는 곳보다 앞에 글이 붙거나 앞의 글이 빠진 횟수. 이때마다 NVDA가 읽는 자리가 어긋날 수 있다. */
const changesAbove = (page: Page, from: number, to: number, ms: number, of = names) =>
  page.evaluate(
    async ([names, from, to, ms]) => {
      const readable = () =>
        [...document.querySelectorAll<HTMLElement>('.view [data-p], .scroller [data-p]')].filter(
          (each) => getComputedStyle(each).visibility === 'visible',
        );
      const nameOf = (each: HTMLElement) =>
        `${each.closest<HTMLElement>('[data-seg]')!.dataset.seg}:${each.dataset.p}`;
      let first = '';
      let changes = 0;
      const start = performance.now();
      const step = from <= to ? 1 : -1;
      for (let i = 0; i <= Math.abs(to - from); i += 1) {
        const wait = start + i * ms - performance.now();
        await new Promise((done) => setTimeout(done, Math.max(0, wait)));
        const all = readable();
        const paragraph = all.find((each) => nameOf(each) === names[from + i * step]);
        if (!paragraph) throw new Error(`읽을 문단이 없다: ${names[from + i * step]}`);
        const now = nameOf(all[0]);
        if (first && now !== first) changes += 1;
        first = now;
        paragraph.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        const clip = paragraph.closest('.clip');
        if (!clip) continue;
        const view = clip.getBoundingClientRect();
        const { left, right } = paragraph.getBoundingClientRect();
        if (left < view.left || right > view.right)
          clip.scrollLeft += (left + right - view.left - view.right) / 2;
      }
      return changes;
    },
    [of, from, to, ms] as const,
  );

test('빠르게 거슬러 읽는 동안에는 앞의 글을 한 번에 모아 붙이고, 멈추면 앞 장의 마지막 10문단만 남는다', async ({
  page,
}) => {
  await openBook(page, `serial&at=${book.segments[30].start}`);
  // 한 번 따라가야 앞 장이 읽힌다.
  await walk(page, nth(30), nth(31, 2), FAST);
  await expect.poll(() => readable(page), { timeout: 15_000 }).toContain(names[nth(30)]);
  // 장을 스물다섯 번 넘는다. 처음 장을 넘을 때는 그 장의 나머지와 모은 글이 따로 붙는다.
  expect(await changesAbove(page, nth(31, 2), nth(6, 2), FAST)).toBeLessThanOrEqual(3);
  await expect.poll(() => readable(page), { timeout: 15_000 }).toEqual(settled(6));
});

/** 스크롤 모드에서 붙어 있는 조각의 수. */
const pieces = (page: Page) => page.locator('.scroller [data-seg]').count();

for (const [name, from, to] of [
  ['읽어 내려가는', nth(5), nth(30)],
  ['거슬러 읽는', nth(35), nth(10)],
] as const)
  test(`스크롤 모드에서 빠르게 ${name} 동안에는 앞의 글을 거의 바꾸지 않고, 멈추면 먼 글을 뺀다`, async ({
    page,
  }) => {
    const { start } = book.segments[Math.floor(from / nth(1))];
    await openBook(page, `serial&at=${start}`, { 'reader.mode': 'scroll' });
    await expect.poll(() => pieces(page)).toBeGreaterThan(2);
    const before = await pieces(page);
    // 장을 스물다섯 번 넘는다.
    expect(await changesAbove(page, from, to, FAST)).toBeLessThanOrEqual(3);
    // 짧은 장이 이어지면 화면 앞뒤를 채울 만큼은 남는다.
    await expect.poll(() => pieces(page), { timeout: 15_000 }).toBeLessThanOrEqual(before + 2);
  });

test('거슬러 읽다가 먼 장으로 한 번 튀었다 돌아와도, 돌아온 자리의 글이 그대로 있다', async ({
  page,
}) => {
  await openBook(page, `serial&at=${book.segments[30].start}`);
  await walk(page, nth(30), nth(31, 2), FAST);
  await walk(page, nth(31, 2), nth(28, 2), FAST);
  const all = await readable(page);
  expect(all).toContain(names[nth(25)]);
  // 키와 버퍼 갱신이 겹치면 NVDA는 옛 글자 수가 가리키는 먼 곳으로 스크롤하고, 다음 키에 돌아온다.
  await walk(page, nth(22), nth(22), 0);
  expect(await readable(page)).toEqual(all);
  await walk(page, nth(28, 1), nth(28, 1), 0);
  expect(await readable(page)).toEqual(all);
  await expect.poll(() => readable(page), { timeout: 15_000 }).toEqual(settled(28));
});

test('짧은 장을 거슬러 넘어도, 앞 장을 미리 받느라 모은 글을 버리지 않는다', async ({ page }) => {
  const { book, nth, names } = brief;
  await openBook(page, `brief&at=${book.segments[10].start}&slow=30`);
  await walk(page, nth(10), nth(11, 1), FAST, names);
  // 장을 열 번 넘는다. 모으는 데 0.3초쯤 걸리고, 그사이 장을 한 번 넘는다.
  expect(await changesAbove(page, nth(11, 1), nth(1), 80, names)).toBeLessThanOrEqual(3);
});

test('조각의 상한까지 찬 긴 장을 거슬러 넘을 때는 메모리가 늘지 않게 앞뒤의 글을 더 두지 않는다', async ({
  page,
}) => {
  const { book, names } = named('full');
  const four = names.indexOf(`${book.segments[4].start}:0`);
  await openBook(page, `full&at=${book.segments[4].start}`);
  await walk(page, four, four + 12, FAST, names);
  await walk(page, four + 12, four - 20, FAST, names);
  // 멈춘 것으로 보고 정리하기 전에, 붙을 글이 다 붙을 때까지 본다.
  const most = await page.evaluate(async () => {
    const most = { pieces: 0, readable: 0 };
    for (const start = performance.now(); performance.now() - start < 1500;) {
      const all = [...document.querySelectorAll<HTMLElement>('.view [data-p]')];
      const readable = all.filter((each) => getComputedStyle(each).visibility === 'visible');
      most.pieces = Math.max(most.pieces, document.querySelectorAll('.view [data-seg]').length);
      most.readable = Math.max(most.readable, readable.length);
      await new Promise((done) => setTimeout(done, 100));
    }
    return most;
  });
  const [current, next] = [3, 4].map((at) => book.segments[at].paragraphs.length);
  // 지금 장과 지나온 장, 앞 장의 마지막 열 문단이다.
  expect(most).toEqual({ pieces: 3, readable: 10 + current + next });
});
