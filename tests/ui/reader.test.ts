import type { Page } from '@playwright/test';
import { mockBook } from '../../src/lib/ipc/mock/reader';
import type { AppEvent } from '../../src/lib/ipc/types/AppEvent';
import type { Settings } from '../../src/lib/ipc/types/Settings';
import type { ViewPos } from '../../src/lib/ipc/types/ViewPos';
import { contrast } from '../../src/lib/theme/contrast';
import { expect, test } from './screens';

type Read =
  ['open', number] | ['close'] | ['close_ready'] | ['choose', number | null] | ['save', ViewPos];

async function openBook(page: Page, query: string, settings: Partial<Settings> = {}) {
  const saved = encodeURIComponent(JSON.stringify(settings));
  await page.goto(`/app.html?book=${query}&settings=${saved}`);
  await expect(page.locator('[data-seg]').first()).toBeAttached();
  await page.evaluate(() => document.fonts.ready);
}

const reads = (page: Page) =>
  page.evaluate(() => JSON.parse(document.documentElement.dataset.reads ?? '[]') as Read[]);
const lastSaved = async (page: Page) =>
  (await reads(page)).filter(([name]) => name === 'save').at(-1);
/** 책마다 저장된 위치와 닫지 않은 세션. */
const shelf = (page: Page) =>
  page.evaluate(
    () =>
      JSON.parse(document.documentElement.dataset.shelf ?? '{}') as {
        positions: Record<number, number>;
        sessions: number[];
      },
  );
/** 마지막으로 저장한 자리의 원본 바이트. */
async function lastSavedByte(page: Page, shape: string) {
  const [, at] = (await lastSaved(page)) as ['save', ViewPos];
  return mockBook(shape).byte(at)!;
}
const send = (page: Page, detail: unknown) =>
  page.evaluate((detail) => dispatchEvent(new CustomEvent('book-event', { detail })), detail);
const sendApp = (page: Page, detail: AppEvent | { type: 'close_requested' }) =>
  page.evaluate((detail) => dispatchEvent(new CustomEvent('app-event', { detail })), detail);

/**
 * 화면에 보이는 글자를 차례대로 이은 것(`text`)과, 위아래나 옆이 잘린 글자(`cut`). `read`는 읽는 줄부터의
 * 글이다. 앱처럼 위가 2px 넘게 잘린 줄은 읽는 줄로 치지 않는다. 얼마나 잘리는지는 글꼴의 글자 상자 높이에
 * 따르고, 그 높이는 OS마다 다르다(#176).
 */
const visible = (page: Page) =>
  page.evaluate(() => {
    const view = document.querySelector('.view, .scroller')!.getBoundingClientRect();
    let text = '';
    let read = '';
    const cut: string[] = [];
    const range = document.createRange();
    for (const paragraph of document.querySelectorAll<HTMLElement>('[data-p]')) {
      if (paragraph.closest('.clip.hidden:not(.leaving)')) continue;
      if (getComputedStyle(paragraph).visibility === 'hidden') continue;
      const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode as Text;
        for (let i = 0; i < node.length; i += 1) {
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          const [rect] = range.getClientRects();
          if (!rect?.width || !node.data[i].trim()) continue;
          const middle = (rect.left + rect.right) / 2;
          if (middle < view.left || middle > view.right) continue;
          if (rect.bottom <= view.top || rect.top >= view.bottom) continue;
          text += node.data[i];
          if (rect.top >= view.top - 2) read += node.data[i];
          const inside =
            rect.top >= view.top - 1 &&
            rect.bottom <= view.bottom + 1 &&
            rect.left >= view.left - 1 &&
            rect.right <= view.right + 1;
          if (!inside) cut.push(node.data[i]);
        }
      }
    }
    return { text, read, cut: cut.join('') };
  });

/** 책에 한 번만 나오는 글과 그 원본 위치. 문장은 되풀이되므로 번호가 든 곳을 쓴다. */
function landmark(segment: number, para: number) {
  const { b, t } = mockBook('short').segments[segment].paragraphs[para];
  const found = /\. \d+번째 밤/.exec(t)!;
  const at = b + new TextEncoder().encode(t.slice(0, found.index)).length;
  return { at, sentence: found[0].replace(/\s/g, '') };
}

const plain = (shape: string) =>
  mockBook(shape)
    .segments.flatMap(({ paragraphs }) => paragraphs.map(({ t }) => t))
    .join('')
    .replace(/\s/g, '');

/** 지금 편 쪽. 조각과 그 안의 위치다. */
const spot = (page: Page) =>
  page
    .locator('.clip:not(.hidden) article')
    .evaluate((article: HTMLElement) => `${article.dataset.seg} ${article.style.transform}`);

const first = async (page: Page, length = 12) => (await visible(page)).text.slice(0, length);
/** 읽는 줄부터 `length`자. 시험이 아무 데나 스크롤해 맨 윗줄이 잘렸을 때만 쓴다. 앱이 줄을 맞춘 뒤에는 쓰지 않는다. */
const firstRead = async (page: Page, length = 12) => (await visible(page)).read.slice(0, length);

for (const shape of ['short', 'long', 'tiny']) {
  for (const size of [19, 32]) {
    test(`페이지 모드에서 처음부터 끝까지 넘기면 글자가 빠지거나 겹치거나 잘리지 않는다: ${shape}, ${size}px`, async ({
      page,
    }) => {
      await openBook(page, shape, { 'typo.size': size });
      const expected = plain(shape);

      let read = '';
      for (let turns = 0; turns < 300 && read.length < expected.length; turns += 1) {
        const { text, cut } = await visible(page);
        expect(cut, `${turns}번 넘긴 쪽에서 잘린 글자`).toBe('');
        expect(text, `${turns}번 넘긴 쪽이 비었다`).not.toBe('');
        read += text;
        const before = await spot(page);
        await page.keyboard.press('PageDown');
        if (read.length < expected.length) {
          await expect.poll(() => spot(page)).not.toBe(before);
        }
      }
      expect(read).toBe(expected);

      // 책 끝에서 더 넘겨도 마지막 쪽에 머문다.
      const last = await visible(page);
      await page.keyboard.press('PageDown');
      expect(await visible(page)).toEqual(last);

      // 처음까지 거꾸로 넘겨도 같다.
      let back = last.text;
      for (let turns = 0; turns < 300 && back.length < expected.length; turns += 1) {
        const before = await spot(page);
        await page.keyboard.press('PageUp');
        await expect.poll(() => spot(page)).not.toBe(before);
        back = (await visible(page)).text + back;
      }
      expect(back).toBe(expected);
    });
  }
}

test('조각을 기다리는 동안 반대로 넘기면 나중에 누른 쪽으로 간다', async ({ page }) => {
  const third = mockBook('tiny').segments[2].start;
  await openBook(page, `tiny&hold&at=${third}`);
  await page.keyboard.press('PageDown');
  await page.keyboard.press('PageUp');
  // 두 키를 모두 누른 뒤에 조각을 준다.
  const arrive = () => page.evaluate(() => dispatchEvent(new Event('segment-go')));
  await expect
    .poll(async () => {
      await arrive();
      return first(page, 3);
    })
    .toBe('제2화');
  // 조각이 더 와도 더 넘어가지 않는다.
  for (let i = 0; i < 5; i += 1) {
    await arrive();
    await page.waitForTimeout(50);
  }
  expect(await first(page, 3)).toBe('제2화');
});

test('나뉜 긴 문단의 뒤쪽은 새 문단처럼 들여쓰지 않는다', async ({ page }) => {
  const continued = mockBook('long').segments.find((segment) => segment.continued)!;
  await openBook(page, `long&at=${continued.start}`);
  const indent = (para: number) =>
    page
      .locator(`[data-seg="${continued.start}"] [data-p="${para}"]`)
      .evaluate((element) => getComputedStyle(element).textIndent);
  expect(await indent(0)).toBe('0px');
  expect(await indent(1)).toBe('19px');
});

test('키 지도의 키로 넘기고, 넘길 때마다 첫 글자의 위치를 저장한다', async ({ page }) => {
  await openBook(page, 'short');
  const starts = [await first(page)];

  for (const key of ['ArrowRight', 'ArrowDown', 'Space', 'PageDown']) {
    await page.keyboard.press(key);
    const start = await first(page);
    expect(starts, key).not.toContain(start);
    starts.push(start);

    const [, at] = (await lastSaved(page)) as ['save', ViewPos];
    const text = mockBook('short').segments.find(({ start }) => start === at.seg)!.paragraphs;
    const rest = text.slice(at.para).map(({ t }) => t);
    const from = [rest[0].slice(at.ch), ...rest.slice(1)].join('').replace(/\s/g, '');
    expect(from.slice(0, 12), key).toBe(start);
  }

  for (const key of ['ArrowLeft', 'ArrowUp', 'Shift+Space', 'PageUp']) {
    starts.pop();
    await page.keyboard.press(key);
    expect(await first(page), key).toBe(starts.at(-1));
  }
});

test('다음 조각이 늦게 와도 넘김을 잃지 않는다', async ({ page }) => {
  await openBook(page, 'tiny&slow=300');
  await expect.poll(() => first(page, 3)).toBe('제1화');
  await page.keyboard.press('PageDown');
  await expect.poll(() => first(page, 3)).toBe('제2화');
});

/** 저장한 자리의 글자가 화면에 보이는지. */
const showsSaved = async (page: Page) => {
  const [, at] = (await lastSaved(page)) as ['save', ViewPos];
  return page.evaluate(({ seg, para, ch }) => {
    const view = document.querySelector('.view, .scroller')!.getBoundingClientRect();
    const paragraph = document.querySelector<HTMLElement>(`[data-seg="${seg}"] [data-p="${para}"]`);
    if (!paragraph || paragraph.closest('.clip.hidden:not(.leaving)')) return false;
    if (getComputedStyle(paragraph).visibility === 'hidden') return false;
    const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
    let rest = ch;
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      if (rest < node.length) {
        const range = document.createRange();
        range.setStart(node, rest);
        range.setEnd(node, rest + 1);
        const { left, right, top, bottom } = range.getBoundingClientRect();
        const middle = (left + right) / 2;
        return middle > view.left && middle < view.right && bottom > view.top && top < view.bottom;
      }
      rest -= node.length;
    }
    return false;
  }, at);
};

for (const mode of ['page', 'scroll'] as const) {
  test(`넘긴 뒤에 창과 글자 크기, 모드를 바꿔도 읽던 글자가 보인다: ${mode}`, async ({ page }) => {
    await openBook(page, 'short', { 'reader.mode': mode });
    /** 몇 쪽 넘기고 그 자리가 저장될 때까지 기다린다. */
    const read = async (turns: number) => {
      const before = (await reads(page)).length;
      for (let i = 0; i < turns; i += 1) await page.keyboard.press('PageDown');
      await expect.poll(async () => (await reads(page)).length).toBeGreaterThan(before);
      if (mode === 'scroll') await page.waitForTimeout(300);
      expect(await showsSaved(page), '넘긴 직후').toBe(true);
    };
    const change = (detail: Partial<Settings>) =>
      page.evaluate(
        (detail) => dispatchEvent(new CustomEvent('change-settings', { detail })),
        detail,
      );

    await read(4);
    await page.setViewportSize({ width: 800, height: 600 });
    await expect.poll(() => showsSaved(page), { message: '작은 창' }).toBe(true);
    await read(3);
    await change({ 'typo.size': 30 });
    await expect.poll(() => showsSaved(page), { message: '큰 글자' }).toBe(true);
    await read(2);
    await change({ 'typo.size': 14 });
    await page.setViewportSize({ width: 1500, height: 900 });
    await expect.poll(() => showsSaved(page), { message: '작은 글자와 큰 창' }).toBe(true);
    await page.keyboard.press('Control+m');
    await expect(page.locator(mode === 'page' ? '.scroller' : '.view')).toBeVisible();
    await expect.poll(() => showsSaved(page), { message: '다른 모드' }).toBe(true);
  });

  test(`글자 크기와 창 크기를 바꿔도 읽던 글자가 보인다: ${mode}`, async ({ page }) => {
    const { at, sentence } = landmark(1, 12);
    await openBook(page, `short&at=${at}`, { 'reader.mode': mode });
    await expect.poll(async () => (await visible(page)).text).toContain(sentence);

    for (const [width, height] of [
      [800, 600],
      [1500, 900],
      [960, 720],
    ]) {
      await page.setViewportSize({ width, height });
      await expect
        .poll(async () => (await visible(page)).text, { message: `${width}×${height}` })
        .toContain(sentence);
    }
    for (const change of [
      { 'typo.size': 30 },
      { 'typo.margin': 'wide', 'typo.paragraph_spacing': 1.5 },
      { 'typo.size': 14, 'typo.line_height': 1.4, 'typo.align': 'justify' },
    ]) {
      await page.evaluate(
        (detail) => dispatchEvent(new CustomEvent('change-settings', { detail })),
        change,
      );
      await expect
        .poll(async () => (await visible(page)).text, { message: JSON.stringify(change) })
        .toContain(sentence);
      if (mode === 'page') expect((await visible(page)).cut).toBe('');
    }
    // 독자가 넘기지 않았으면 저장된 위치도 그대로다.
    expect(await lastSaved(page)).toBeUndefined();
  });
}

test('Ctrl+M으로 모드를 바꿔도 같은 글자가 첫 줄에 있다', async ({ page }) => {
  await openBook(page, 'short');
  for (let i = 0; i < 6; i += 1) await page.keyboard.press('PageDown');
  const start = await first(page);

  await page.keyboard.press('Control+m');
  await expect(page.locator('.scroller')).toBeVisible();
  expect(await first(page)).toBe(start);

  await page.keyboard.press('Control+m');
  await expect(page.locator('.view')).toBeVisible();
  expect(await first(page)).toBe(start);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.dataset.saved))
    .toBe('{"reader.mode":"page"}');
});

test('스크롤로 끝까지 가도 글이 이어지고, 붙이거나 뺄 때 보이는 줄이 움직이지 않는다', async ({
  page,
}) => {
  test.slow();
  await openBook(page, 'full', { 'reader.mode': 'scroll' });
  const { segments } = mockBook('full');

  /** 프레임마다 맨 위 문단의 자리와 스크롤 값을 견줘, 스크롤하지 않은 만큼 움직인 거리를 잰다. */
  const walk = (step: number) =>
    page.evaluate(async (step) => {
      const scroller = document.querySelector('.scroller')!;
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      let jump = 0;
      let most = 0;
      const seen = new Set<string>();
      let still = 0;
      while (still < 30) {
        const top = scroller.getBoundingClientRect().top;
        const mark = [...document.querySelectorAll<HTMLElement>('[data-b]')].find(
          (each) => each.getBoundingClientRect().bottom > top,
        )!;
        const byte = mark.dataset.b!;
        const before = mark.getBoundingClientRect().top;
        const from = scroller.scrollTop;
        scroller.scrollBy({ top: step, behavior: 'instant' });
        const moved = scroller.scrollTop - from;
        await frame();
        await frame();
        const after = document.querySelector(`[data-b="${byte}"]`)!.getBoundingClientRect().top;
        jump = Math.max(jump, Math.abs(before - after - moved));
        const now = [...document.querySelectorAll<HTMLElement>('[data-seg]')];
        most = Math.max(most, now.length);
        for (const each of now) seen.add(each.dataset.seg!);
        still = moved === 0 ? still + 1 : 0;
      }
      return { jump, most, seen: seen.size };
    }, step);

  const down = await walk(1900);
  expect(down.jump, '내려갈 때 줄이 움직인 px').toBeLessThanOrEqual(1);
  expect(down.most).toBeLessThanOrEqual(4);
  expect(down.seen).toBe(segments.length);

  const up = await walk(-1900);
  expect(up.jump, '올라갈 때 줄이 움직인 px').toBeLessThanOrEqual(1);
  expect(up.most).toBeLessThanOrEqual(4);
  expect(await first(page, 3)).toBe('제1화');
});

test('스크롤 모드의 글은 원문과 같은 차례로 한 번씩만 있다', async ({ page }) => {
  await openBook(page, 'tiny', { 'reader.mode': 'scroll' });
  // 짧은 장은 화면 두 개 높이가 찰 때까지 여럿을 붙인다.
  await expect.poll(() => page.locator('[data-seg]').count()).toBeGreaterThan(4);
  const text = (await page.locator('.column').innerText()).replace(/\s/g, '');
  expect(text).toBe(plain('tiny').slice(0, text.length));
});

test('스크롤 모드에서 키로 넘기면 앞 화면의 마지막 줄부터 보이고, 멈춘 뒤에 위치를 저장한다', async ({
  page,
}) => {
  await openBook(page, 'short', { 'reader.mode': 'scroll' });
  const before = await visible(page);

  await page.keyboard.press('PageDown');
  expect(await lastSaved(page), '멈추기 전').toBeUndefined();
  const start = await first(page, 6);
  expect(before.text).toContain(start);
  expect(before.text.indexOf(start)).toBeGreaterThan(before.text.length / 2);
  await expect.poll(() => lastSaved(page)).toBeDefined();
});

test('다음 조각이 붙는 순간에 키로 넘겨도 제자리로 되돌아가지 않는다', async ({ page }) => {
  await openBook(page, 'tiny&hold', { 'reader.mode': 'scroll' });
  const segments = page.locator('[data-seg]');
  // 넘길 만큼만 붙이고, 그다음 조각은 기다리게 둔다.
  for (let count = 2; count <= 6; count += 1) {
    await page.waitForTimeout(50);
    await page.evaluate(() => dispatchEvent(new Event('segment-go')));
    await expect(segments).toHaveCount(count);
  }
  await page.waitForTimeout(50);

  // 누른 키의 스크롤 이벤트가 오기 전에 조각이 온다. 한 작업에서 이어서 보내면 늘 그렇다.
  const turned = await page.evaluate(() => {
    const key = { key: 'PageDown', bubbles: true, cancelable: true };
    document.querySelector('main')!.dispatchEvent(new KeyboardEvent('keydown', key));
    dispatchEvent(new Event('segment-go'));
    return document.querySelector('.scroller')!.scrollTop;
  });
  expect(turned).toBeGreaterThan(0);
  await expect(segments).toHaveCount(7);
  await page.waitForTimeout(300);
  expect(await page.locator('.scroller').evaluate(({ scrollTop }) => scrollTop)).toBe(turned);
  expect((await lastSaved(page))?.[0], '넘긴 자리를 저장한다').toBe('save');
});

test('스크롤이 멈추기 전에 모드를 바꾸거나 나가도 보던 곳이 남는다', async ({ page }) => {
  await openBook(page, 'short', { 'reader.mode': 'scroll' });
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('PageDown');
  // 화면을 넘긴 바로 뒤, 멈춘 것으로 보기 전이다.
  const start = await page.evaluate(() => {
    const press = (init: KeyboardEventInit) =>
      document.body.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...init }));
    press({ key: 'PageDown' });
    document.querySelector('.scroller')!.dispatchEvent(new Event('scroll'));
    press({ key: 'm', code: 'KeyM', ctrlKey: true });
    return document.documentElement.dataset.reads;
  });
  const saved = await lastSaved(page);
  expect(saved, start).toBeDefined();
  const [, at] = saved as ['save', ViewPos];
  expect(at.para).toBeGreaterThan(0);
  await expect(page.locator('.view')).toBeVisible();
  const { t } = mockBook('short').segments.find(({ start }) => start === at.seg)!.paragraphs[
    at.para
  ];
  expect((await visible(page)).text).toContain(t.slice(at.ch).replace(/\s/g, '').slice(0, 8));
});

test('쉬지 않고 스크롤하는 동안에도 1초에 한 번 위치를 저장한다', async ({ page }) => {
  await openBook(page, 'full', { 'reader.mode': 'scroll' });
  const saved = await page.evaluate(async () => {
    const scroller = document.querySelector('.scroller')!;
    const from = performance.now();
    while (performance.now() - from < 2600) {
      scroller.scrollBy({ top: 3, behavior: 'instant' });
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    return JSON.parse(document.documentElement.dataset.reads!) as [string][];
  });
  // 멈춘 뒤의 것은 들지 않는다. 부하로 프레임이 늦으면 멈춘 것으로 보고 더 저장할 수 있다.
  const { length } = saved.filter(([name]) => name === 'save');
  expect(length).toBeGreaterThanOrEqual(2);
  expect(length).toBeLessThanOrEqual(5);
});

for (const [name, change, changed] of [
  [
    '알림 띠가 떠도',
    (page) => sendApp(page, { type: 'update_available', version: '9.9.0' }),
    (scroller) => scroller.clientHeight,
  ],
  [
    '창 크기를 바꿔도',
    (page) => page.setViewportSize({ width: 700, height: 600 }),
    (scroller) => scroller.firstElementChild!.clientWidth,
  ],
  [
    '글자 크기를 바꿔도',
    (page) =>
      page.evaluate(() => {
        const detail = { 'typo.size': 24 };
        dispatchEvent(new CustomEvent('change-settings', { detail }));
      }),
    (scroller) => parseFloat(getComputedStyle(scroller).fontSize),
  ],
] as [string, (page: Page) => Promise<void>, (scroller: Element) => number][]) {
  test(`스크롤하는 중에 ${name} 보던 줄이 맨 위에 남는다`, async ({ page }) => {
    await page.clock.install();
    await openBook(page, 'short', { 'reader.mode': 'scroll' });
    // 시계를 세워 멈춘 것으로 보기 전에 머문다.
    await page.clock.pauseAt(Date.now() + 60_000);
    const scroller = page.locator('.scroller');
    await scroller.evaluate(async (element) => {
      const scrolled = new Promise((resolve) => element.addEventListener('scroll', resolve));
      element.scrollTop = 900;
      await scrolled;
    });
    const start = await firstRead(page);
    const before = await scroller.evaluate(changed);
    expect(await lastSaved(page), '아직 알리지 않았다').toBeUndefined();

    await change(page);
    await expect.poll(() => scroller.evaluate(changed)).not.toBe(before);

    // 줄이 다르게 나뉘면 그 글자가 줄 가운데에 올 수 있다.
    expect((await visible(page)).text.slice(0, 80)).toContain(start.slice(0, 6));
  });
}

test('스크롤하는 중에 글꼴이 늦게 와도 보던 줄이 맨 위에 남는다', async ({ page }) => {
  await page.clock.install();
  await openBook(page, 'short', { 'reader.mode': 'scroll' });
  await page.clock.pauseAt(Date.now() + 60_000);
  await page.locator('.scroller').evaluate(async (element) => {
    const scrolled = new Promise((resolve) => element.addEventListener('scroll', resolve));
    element.scrollTop = 900;
    await scrolled;
  });
  const start = await firstRead(page);
  await page.evaluate(() => document.fonts.dispatchEvent(new Event('loadingdone')));
  // 여기서도 잘린 줄을 건너뛰면 앞 줄이 삐져나오게 놓여도 모른다.
  expect(await first(page)).toBe(start);
});

test('창을 닫으면 스크롤하던 곳을 저장한 뒤에 닫아도 된다고 답한다', async ({ page }) => {
  await openBook(page, 'short&save_ms=200', { 'reader.mode': 'scroll' });
  await page.evaluate(async () => {
    const scroller = document.querySelector('.scroller')!;
    const scrolled = new Promise((resolve) => scroller.addEventListener('scroll', resolve));
    scroller.scrollTop = 900;
    await scrolled;
    dispatchEvent(new CustomEvent('app-event', { detail: { type: 'close_requested' } }));
  });
  await expect
    .poll(async () => (await reads(page)).map(([name]) => name))
    .toEqual(['open', 'save', 'close_ready']);
  expect((await shelf(page)).positions[1]).toBeGreaterThan(0);
  expect(await showsSaved(page)).toBe(true);
});

test('넘긴 위치를 보내는 중에 창을 닫으면 마지막 것까지 기다린다', async ({ page }) => {
  await openBook(page, 'short&save_ms=200');
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('PageDown');
  await sendApp(page, { type: 'close_requested' });
  await expect
    .poll(async () => (await reads(page)).map(([name]) => name))
    .toEqual(['open', 'save', 'save', 'close_ready']);
  expect(await showsSaved(page)).toBe(true);
});

test('서재로 나가자마자 창을 닫아도 앞의 책이 닫힌 뒤에 답한다', async ({ page }) => {
  await openBook(page, 'short&save_ms=200');
  await page.keyboard.press('PageDown');
  await page.keyboard.press('Control+w');
  await sendApp(page, { type: 'close_requested' });
  await expect
    .poll(async () => (await reads(page)).map(([name]) => name))
    .toEqual(['open', 'save', 'close', 'close_ready']);
});

test('서재에서 창을 닫으면 바로 답한다', async ({ page }) => {
  await page.goto('/app.html');
  await expect(page.getByText('버전 9.8.7')).toBeVisible();
  await sendApp(page, { type: 'close_requested' });
  await expect.poll(() => reads(page)).toEqual([['close_ready']]);
});

test('스크롤하자마자 다른 파일을 열어도 앞의 책에 보던 곳이 남는다', async ({ page }) => {
  await openBook(page, 'short', { 'reader.mode': 'scroll' });
  await page.evaluate(() => {
    const scroller = document.querySelector('.scroller')!;
    scroller.scrollTop = 900;
    scroller.dispatchEvent(new Event('scroll'));
    dispatchEvent(new CustomEvent('app-event', { detail: { type: 'open_requested', book: 2 } }));
  });
  await expect
    .poll(async () => (await reads(page)).map(([name]) => name))
    .toEqual(['open', 'save', 'close', 'open']);
  const { positions } = await shelf(page);
  expect(positions[1]).toBe(await lastSavedByte(page, 'short'));
  expect(positions[1]).toBeGreaterThan(0);
  expect(positions[2]).toBe(0);
});

test('빠르게 넘기고 바로 나가도 마지막 위치를 저장한 뒤 닫는다', async ({ page }) => {
  await openBook(page, 'short&save_ms=200');
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('PageDown');
  const start = await first(page);
  await page.keyboard.press('Control+w');

  await expect
    .poll(async () => (await reads(page)).map(([name]) => name))
    .toEqual(['open', 'save', 'save', 'close']);
  const { segment, para, ch } = mockBook('short').place(await lastSavedByte(page, 'short'));
  const rest = segment.paragraphs.slice(para).map(({ t }) => t);
  const text = [rest[0].slice(ch), ...rest.slice(1)].join('').replace(/\s/g, '');
  expect(text.slice(0, 12)).toBe(start);
});

test('서재로 나가면 마지막 위치를 저장한 뒤 닫는다', async ({ page }) => {
  await openBook(page, 'short');
  await page.keyboard.press('PageDown');
  await page.keyboard.press('Control+w');

  await expect(page.getByText('버전 9.8.7')).toBeVisible();
  await expect
    .poll(async () => (await reads(page)).map(([name]) => name))
    .toEqual(['open', 'save', 'close']);
});

test('파일이 바뀌면 다시 열고, 닫은 뒤에 연다', async ({ page }) => {
  await openBook(page, 'short');
  await page.keyboard.press('PageDown');
  const start = await first(page);
  await send(page, { type: 'file_changed' });
  await expect(page.getByText('읽는 동안 파일이 바뀌었습니다.')).toBeVisible();

  // 대화 상자가 떠 있는 동안에는 뒤의 책을 넘기지 않는다.
  await page.keyboard.press('PageDown');
  await page.keyboard.press('Control+m');
  expect(await first(page)).toBe(start);
  await expect(page.locator('.view')).toBeVisible();

  await page.getByRole('button', { name: '다시 열기' }).click();
  await expect
    .poll(async () => (await reads(page)).map(([name]) => name))
    .toEqual(['open', 'save', 'close', 'open']);
  await expect.poll(() => first(page)).toBe(start);
});

test('읽는 중에 파일이 바뀌면 한 번만 알린다', async ({ page }) => {
  await openBook(page, 'tiny&reader_segment=file_changed');
  // 미리 받다가 알게 된다.
  await expect(page.getByText('읽는 동안 파일이 바뀌었습니다.')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('어느 책인지 확인하지 못하면 위치가 저장되지 않는다고 한 번 알린다', async ({ page }) => {
  await openBook(page, 'short');
  await send(page, { type: 'position_not_saved' });
  await send(page, { type: 'job_failed', code: 'internal' });

  const band = page.locator('.band');
  await expect(band).toHaveCount(1);
  await expect(band).toContainText(
    '파일을 확인하지 못해 지금 읽는 곳은 저장되지 않습니다. "다시 열기"를 누르세요.',
  );
  await band.getByRole('button', { name: '다시 열기' }).click();
  await expect
    .poll(async () => (await reads(page)).map(([name]) => name))
    .toEqual(['open', 'close', 'open']);
  await expect(band).toHaveCount(0);

  // 책을 닫으면 그 책의 알림도 치운다.
  await expect(page.locator('[data-seg]').first()).toBeAttached();
  await send(page, { type: 'position_not_saved' });
  await expect(band).toHaveCount(1);
  await page.keyboard.press('Control+w');
  await expect(page.getByText('버전 9.8.7')).toBeVisible();
  await expect(band).toHaveCount(0);
});

for (const mode of ['page', 'scroll'] as const) {
  test(`확인하지 못한 책을 다시 열면 보던 자리에서 열리고, 확인된 뒤에 저장한다: ${mode}`, async ({
    page,
  }) => {
    await openBook(page, 'short&unconfirmed', { 'reader.mode': mode });
    for (let i = 0; i < 5; i += 1) await page.keyboard.press('PageDown');
    let start = await first(page);
    const height = () => page.locator('.view, .scroller').evaluate((box) => box.clientHeight);
    const before = await height();
    await send(page, { type: 'position_not_saved' });
    await expect.poll(height).toBeLessThan(before);
    // 띠가 떠 화면이 줄면 스크롤 모드에서는 반쯤 걸친 줄이 맞춰진다.
    if (mode === 'scroll') start = await first(page);
    // 다시 여는 데 한 번 실패해도 자리를 잃지 않는다.
    await page.evaluate(() =>
      dispatchEvent(new CustomEvent('fail-open', { detail: 'file_locked' })),
    );
    await page.getByRole('button', { name: '다시 열기' }).click();
    await page.getByRole('button', { name: '다시 시도' }).click();
    await expect.poll(async () => (await reads(page)).at(-1)).toEqual(['open', 1]);

    await expect.poll(() => first(page)).toBe(start);
    const byte = await lastSavedByte(page, 'short');
    expect(byte).toBeGreaterThan(0);
    expect((await shelf(page)).positions[1], '확인하기 전').toBe(0);
    await send(page, { type: 'identity', kind: 'same', book: 1, saved_byte: null });
    expect((await shelf(page)).positions[1], '확인한 뒤').toBe(byte);
  });
}

test('고른 책을 확인하지 못한 채 다시 열면 처음 누른 책이 아니라 고른 책을 연다', async ({
  page,
}) => {
  await page.goto('/app.html?book=short&choose&unconfirmed');
  await page.getByRole('radio', { name: /개정판/ }).check();
  await page.getByRole('button', { name: '이어 읽기' }).click();
  await expect(page.locator('[data-seg]').first()).toBeAttached();
  await send(page, { type: 'position_not_saved' });
  await page.getByRole('button', { name: '다시 열기' }).click();
  await expect
    .poll(async () => (await reads(page)).filter(([name]) => name !== 'save'))
    .toEqual([['open', 1], ['choose', 8], ['close'], ['open', 8]]);
});

test('확인하지 못한 책의 내용이 바뀌었으면 저장된 곳에서 다시 연다', async ({ page }) => {
  const { at } = landmark(1, 12);
  await openBook(page, `short&unconfirmed&at=${at}`);
  const start = await first(page);
  for (let i = 0; i < 5; i += 1) await page.keyboard.press('PageDown');
  await send(page, { type: 'position_not_saved' });
  await page.evaluate(() => dispatchEvent(new Event('replace-file')));
  await page.getByRole('button', { name: '다시 열기' }).click();
  await expect.poll(async () => (await reads(page)).at(-1)).toEqual(['open', 1]);
  await expect.poll(() => first(page)).toBe(start);
});

test('확인하지 못한 책을 서재에서 다시 열면 저장된 곳에서 열린다', async ({ page }) => {
  await openBook(page, 'short&unconfirmed');
  const start = await first(page);
  for (let i = 0; i < 5; i += 1) await page.keyboard.press('PageDown');
  await page.keyboard.press('Control+w');
  await expect.poll(async () => (await reads(page)).at(-1)).toEqual(['close']);
  await sendApp(page, { type: 'open_requested', book: 1 });
  await expect.poll(() => first(page)).toBe(start);
});

test('위치와 상관없는 뒤 작업의 실패는 그 오류로 알린다', async ({ page }) => {
  await openBook(page, 'short');
  await send(page, { type: 'job_failed', code: 'io' });
  await expect(page.locator('.band')).toContainText('파일을 읽지 못했습니다.');
});

test('새 판이면 알리고, 처음으로 갈 수 있다', async ({ page }) => {
  const { b } = mockBook('short').segments[1].paragraphs[5];
  const event = { type: 'identity', kind: 'new_edition', book: 1, saved_byte: null };
  await openBook(page, `short&at=${b}&book_event=${JSON.stringify(event)}`);

  await expect(page.getByText('내용이 바뀐 새 판일 수 있습니다.')).toBeVisible();
  await page.getByRole('button', { name: '처음부터' }).click();
  await expect.poll(() => first(page, 3)).toBe('제1화');
  await expect(page.getByText('내용이 바뀐 새 판일 수 있습니다.')).toBeHidden();
  expect(await lastSaved(page)).toEqual(['save', { seg: 0, para: 0, ch: 0 }]);
});

test('합친 책의 읽던 곳이 다를 때만 갈 수 있게 한다', async ({ page }) => {
  await openBook(page, 'short');
  const merged = (saved_byte: number) =>
    send(page, { type: 'identity', kind: 'merged', book: 1, saved_byte });
  const { segments } = mockBook('short');

  await merged(segments[0].paragraphs[1].b);
  const { at, sentence } = landmark(2, 9);
  await merged(at);

  await expect(page.getByRole('button', { name: '읽던 곳으로' })).toHaveCount(1);
  await page.getByRole('button', { name: '읽던 곳으로' }).click();
  await expect.poll(async () => (await visible(page)).text).toContain(sentence);
  await expect(page.getByRole('button', { name: '읽던 곳으로' })).toHaveCount(0);
});

test('작품에서 한 권이 빠지면 닫을 때까지 알린다', async ({ page }) => {
  await page.clock.install();
  await openBook(page, 'short');
  await send(page, {
    type: 'left_work',
    work: 1,
    work_title: '정류장 연작',
    title: '달빛 정류장(사본)',
    book: 1,
    kept_in: 2,
    kept_in_title: '밤의 이야기',
  });
  const toast = page.getByText('작품 "정류장 연작"에서 "달빛 정류장(사본)" 한 권이 빠졌고');
  await expect(toast).toBeVisible();
  await page.clock.runFor(60_000);
  await expect(toast).toBeVisible();
  await page.getByRole('button', { name: '닫기' }).click();
  await expect(toast).toBeHidden();
});

test('후보에서 고른 책을 열고, 그만두면 서재로 돌아간다', async ({ page }) => {
  await page.goto('/app.html?book=short&choose');
  await expect(page.getByRole('radio')).toHaveCount(3);
  await expect(
    page.getByRole('radio', { name: /42% · .*2024.* · 달빛 정류장\.txt/ }),
  ).toBeChecked();
  await page.getByText('새 책으로 넣기').click();
  await page.getByRole('button', { name: '이어 읽기' }).click();
  await expect.poll(() => first(page, 3)).toBe('제1화');
  expect(await reads(page)).toEqual([
    ['open', 1],
    ['choose', null],
  ]);

  await page.goto('/app.html?book=short&choose');
  await expect(page.getByRole('radio')).toHaveCount(3);
  await page.keyboard.press('Escape');
  await expect(page.getByText('버전 9.8.7')).toBeVisible();
  await expect.poll(() => reads(page)).toEqual([['open', 1], ['close']]);
});

for (const [name, pick, book, start] of [
  ['고른 책을 읽던 곳에서', '달빛 정류장(개정판)', 8, 0],
  ['고른 책을 읽던 곳에서', '달빛 정류장', 7, 420],
  ['새 책을 처음부터', '새 책으로 넣기', 1, 0],
] as const) {
  test(`후보를 고르면 ${name} 이어 읽고 그 책에 위치를 저장한다: ${pick}`, async ({ page }) => {
    await page.goto('/app.html?book=tiny&choose');
    await page.getByText(pick, { exact: true }).click();
    await page.getByRole('button', { name: '이어 읽기' }).click();
    const { segments, place } = mockBook('tiny');
    const at = segments.indexOf(place(start).segment);
    await expect.poll(() => first(page, 3)).toBe(`제${at + 1}화`);

    // 장마다 조각 하나라 넘길 때마다 새 조각을 받는다.
    for (let turned = 1; turned <= 3; turned += 1) {
      await page.keyboard.press('PageDown');
      await expect.poll(() => first(page, 3)).toBe(`제${at + turned + 1}화`);
    }
    await page.keyboard.press('Control+w');
    await expect.poll(async () => (await reads(page)).at(-1)).toEqual(['close']);
    const { positions, sessions } = await shelf(page);
    expect(positions).toEqual({
      7: 420,
      ...(book !== 1 && { [book]: 0 }),
      [book]: segments[at + 3].start,
    });
    expect(sessions, '닫지 않은 세션').toEqual([]);

    // 다시 열면 묻지 않고 마지막에 읽던 곳이 나온다. 열라고 한 책이든 고른 책이든 같다.
    for (const again of [1, book]) {
      await sendApp(page, { type: 'open_requested', book: again });
      await expect(page.locator('.view'), `책 ${again}을 묻지 않고 연다`).toBeVisible();
      await expect.poll(() => first(page, 3), { message: `책 ${again}` }).toBe(`제${at + 4}화`);
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await page.keyboard.press('Control+w');
      await expect.poll(async () => (await shelf(page)).sessions).toEqual([]);
    }
  });
}

test('고른 책을 여는 동안 나가면 그 세션도 닫는다', async ({ page }) => {
  await page.goto('/app.html?book=short&choose&choose_ms=500');
  await page.getByRole('button', { name: '이어 읽기' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.keyboard.press('Control+w');
  await expect(page.getByText('버전 9.8.7')).toBeVisible();

  await expect
    .poll(async () => (await reads(page)).map(([name]) => name))
    .toEqual(['open', 'choose', 'close']);
  expect((await shelf(page)).sessions, '닫지 않은 세션').toEqual([]);
});

test('고르는 동안 파일이 사라지면 알리고, 고르던 대화 상자에서 다시 고른다', async ({ page }) => {
  await page.goto('/app.html?book=short&choose&reader_choose=file_not_found');
  await page.getByText('달빛 정류장(개정판)').click();
  await page.getByRole('button', { name: '이어 읽기' }).click();

  const error = page.getByRole('dialog', { name: '파일을 찾을 수 없습니다.' });
  await expect(error.getByRole('button', { name: '파일 다시 찾기' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(error).toHaveCount(0);

  await expect(page.getByRole('radio', { name: '달빛 정류장(개정판)' })).toBeChecked();
  await page.getByRole('button', { name: '이어 읽기' }).click();
  await expect.poll(() => first(page, 3)).toBe('제1화');
  expect(await reads(page)).toEqual([
    ['open', 1],
    ['choose', 8],
  ]);
});

test('고르는 동안 파일이 잠겨 있으면 다시 시도할 수 있고, 바뀌었으면 처음부터 다시 연다', async ({
  page,
}) => {
  await page.goto('/app.html?book=short&choose&reader_choose=file_locked');
  await page.getByRole('button', { name: '이어 읽기' }).click();
  await page.getByRole('button', { name: '다시 시도' }).click();
  await expect(page.locator('[data-seg]').first()).toBeAttached();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await reads(page)).toEqual([
    ['open', 1],
    ['choose', 7],
  ]);

  await page.goto('/app.html?book=short&choose&reader_choose=file_changed');
  await page.getByRole('button', { name: '이어 읽기' }).click();
  await page.getByRole('button', { name: '다시 열기' }).click();
  await expect(page.getByRole('radio')).toHaveCount(3);
  await expect.poll(() => reads(page)).toEqual([['open', 1], ['close'], ['open', 1]]);
});

test('잘못 고른 책이면 보던 쪽을 그대로 두고, 고른 책의 위치도 그대로다', async ({ page }) => {
  const { at, sentence } = landmark(2, 9);
  await page.goto('/app.html?book=short&choose&unconfirmed');
  await page.getByRole('button', { name: '이어 읽기' }).click();
  await expect(page.locator('[data-seg]').first()).toBeAttached();
  await page.keyboard.press('PageDown');
  await expect.poll(() => lastSaved(page)).toBeDefined();
  const start = await first(page);

  await send(page, { type: 'identity', kind: 'merged', book: 9, saved_byte: at });
  await expect(page.getByText('이미 서재에 있던 책입니다.')).toBeVisible();
  expect(await first(page)).toBe(start);
  expect((await shelf(page)).positions).toMatchObject({ 7: 420, 9: at });

  await page.getByRole('button', { name: '읽던 곳으로' }).click();
  await expect.poll(async () => (await visible(page)).text).toContain(sentence);
  await page.keyboard.press('PageUp');
  await page.keyboard.press('Control+w');
  await expect.poll(async () => (await reads(page)).at(-1)).toEqual(['close']);
  const { positions } = await shelf(page);
  expect(positions[7], '고른 책').toBe(420);
  expect(positions[9], '진짜 책').toBe(await lastSavedByte(page, 'short'));
  expect(positions[9]).toBeLessThan(at);
});

test('후보가 스무 권이고 제목이 길어도 최소 창에서 고를 수 있다', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 600 });
  await page.goto('/app.html?book=short&choose=many');
  await expect(page.getByRole('radio')).toHaveCount(21);
  // 초점이 스크롤 칸에 있으면 화살표가 고르지 않고 스크롤한다.
  await expect(page.getByRole('radio').first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('radio').nth(1)).toBeChecked();
  await page.keyboard.press('ArrowUp');
  for (const name of ['취소', '이어 읽기']) {
    await expect(page.getByRole('button', { name })).toBeInViewport({ ratio: 1 });
  }
  const { across, hidden } = await page.locator('.rows').evaluate((rows) => ({
    across: rows.scrollWidth - rows.clientWidth,
    hidden: [...rows.querySelectorAll('b, small')].filter(
      (each) => each.scrollWidth > each.clientWidth && getComputedStyle(each).display === 'block',
    ).length,
  }));
  expect(across, '가로로 넘친 px').toBe(0);
  expect(hidden, '글이 넘친 제목').toBe(0);

  // Tab으로 한 바퀴 돌아도 뒤의 화면으로 나가지 않는다.
  await page.getByRole('radio').first().focus();
  for (let i = 0; i < 4; i += 1) {
    await page.keyboard.press('Tab');
    const outside = await page.evaluate(
      () => document.activeElement !== document.body && !document.activeElement!.closest('dialog'),
    );
    expect(outside, `Tab ${i + 1}번`).toBe(false);
  }

  await page.getByRole('radio').first().focus();
  for (let i = 0; i < 19; i += 1) await page.keyboard.press('ArrowDown');
  const last = page.getByRole('radio', { name: /^20moonlight/ });
  await expect(last).toBeChecked();
  await expect(last).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-seg]').first()).toBeAttached();
  expect((await reads(page)).at(-1)).toEqual(['choose', 120]);
});

test('글자를 200%로 키운 최소 창에서도 후보 대화 상자의 단추가 보인다', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 600 });
  await page.goto('/app.html?book=short&choose');
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  for (const name of ['취소', '이어 읽기']) {
    await expect(page.getByRole('button', { name })).toBeInViewport({ ratio: 1 });
  }
  // 가려진 줄은 키보드로 고르면 보인다.
  await page.getByRole('radio').first().focus();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByText('처음부터 읽습니다.')).toBeInViewport({ ratio: 1 });
});

test('열지 못하면 서재에서 알린다', async ({ page }) => {
  await page.goto('/app.html?book=short&reader_open=file_locked');
  await expect(page.getByText('다른 프로그램이 파일을 쓰고 있습니다.')).toBeVisible();
  await expect(page.getByText('버전 9.8.7')).toBeVisible();
});

test('다음 조각을 읽지 못하면 넘길 때 알리고, 다시 시도하면 넘어간다', async ({ page }) => {
  await openBook(page, 'tiny&reader_segment=file_locked');
  // 미리 받다가 실패한 것은 알리지 않는다.
  await page.waitForTimeout(300);
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.keyboard.press('PageDown');
  await expect(page.getByText('다른 프로그램이 파일을 쓰고 있습니다.')).toBeVisible();
  await page.evaluate(() => dispatchEvent(new Event('recover')));
  await page.getByRole('button', { name: '다시 시도' }).click();
  await expect.poll(() => first(page, 3)).toBe('제2화');
});

test('사용자 색에서도 흐린 글자가 읽힌다', async ({ page }) => {
  await openBook(page, 'short', {
    'theme.name': 'custom',
    'theme.follow_os': false,
    'theme.custom': { background: '#777777', text: '#000000' },
  });
  // 검정도 4.69:1이라 정해진 테마의 흐린 글자색은 4.5:1을 넘지 못한다.
  const color = await page
    .locator('h2 .number')
    .first()
    .evaluate((element) => getComputedStyle(element).color);
  const hex = color.match(/\d+/g)!.map((each) => Number(each).toString(16).padStart(2, '0'));
  expect(contrast(`#${hex.join('')}`, '#777777')).toBeGreaterThanOrEqual(4.5);
});
