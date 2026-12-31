// 화면 읽기 프로그램으로 본문을 읽어 내려가면 쪽과 읽던 자리가 따라오는지 본다(#151).
import type { Page } from '@playwright/test';
import { mockBook } from '../../src/lib/ipc/mock/reader';
import type { Settings } from '../../src/lib/ipc/types/Settings';
import { differentPixels } from './pixels';
import { change, lastSaved, openBook, press, shows, spot, visible } from './reading';
import { resizeWindow, scaledTest } from './scaled';
import { expect, test } from './screens';

/**
 * 읽기 프로그램이 `para`번째 문단을 읽는다. 앱에 오는 것은 Chromium이 하는 스크롤뿐이다. 글이 틀 안에 다
 * 보이지 않으면 글의 가운데가 틀의 가운데에 오게 스크롤한다(NVDA와 내레이터가 같다). 초점과 선택, 키는 오지
 * 않는다.
 */
async function read(page: Page, para: number) {
  await page.evaluate((para) => {
    const box = document.querySelector('.clip:not(.hidden), .scroller')!;
    const range = document.createRange();
    range.selectNodeContents(box.querySelector(`[data-p="${para}"]`)!);
    const text = range.getBoundingClientRect();
    const view = box.getBoundingClientRect();
    if (text.left < view.left || text.right > view.right)
      box.scrollLeft += (text.left + text.right - view.left - view.right) / 2;
    if (text.top < view.top || text.bottom > view.bottom)
      box.scrollTop += (text.top + text.bottom - view.top - view.bottom) / 2;
  }, para);
  // 스크롤 이벤트는 다음에 그릴 때 온다.
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
}

/** 지금 조각의 문단마다 글이 놓인 쪽. 두 쪽에 걸치면 둘 다 적는다. 넘기기 전에 센다. */
const pagesOfText = (page: Page) =>
  page.evaluate(() => {
    const article = document.querySelector<HTMLElement>('.clip:not(.hidden) article')!;
    const start = article.getBoundingClientRect().left;
    const step =
      document.querySelector('.view')!.clientWidth +
      parseFloat(getComputedStyle(article).columnGap);
    return [...article.querySelectorAll('[data-p]')].map((paragraph) => {
      const range = document.createRange();
      range.selectNodeContents(paragraph);
      const { left, right } = range.getBoundingClientRect();
      return [left, right - 1].map((x) => Math.floor((x - start) / step));
    });
  });

/** 지금 편 쪽의 번호. */
const pageNumber = (page: Page) =>
  page.evaluate(() => {
    const article = document.querySelector<HTMLElement>('.clip:not(.hidden) article')!;
    const step =
      document.querySelector('.view')!.clientWidth +
      parseFloat(getComputedStyle(article).columnGap);
    return Math.round(Math.abs(new DOMMatrix(article.style.transform).e) / step);
  });

/** 서재로 나갔다가 다시 연다. */
async function reopen(page: Page) {
  await page.keyboard.press('Control+w');
  await expect(page.getByRole('heading', { name: '서재', exact: true })).toBeVisible();
  await page.evaluate(() =>
    dispatchEvent(new CustomEvent('app-event', { detail: { type: 'open_requested', book: 3 } })),
  );
  await expect(page.locator('[data-seg]').first()).toBeAttached();
}

/** 서재에도 있는 책을 처음부터 연다. */
const open = (page: Page, query: string, settings: Partial<Settings> = {}) =>
  openBook(page, `${query}&library=6&open=3&at=0`, settings);

// `lastColumns`는 마지막 쪽에서 글이 찬 단의 수다.
for (const { name, width, height, size, columns, lastColumns } of [
  { name: '한 단', width: 960, height: 720, size: 19, columns: '1', lastColumns: 1 },
  { name: '두 단', width: 1500, height: 800, size: 24, columns: '2', lastColumns: 2 },
  {
    name: '두 단, 마지막 쪽은 한 단만 참',
    width: 1300,
    height: 720,
    size: 17,
    columns: '2',
    lastColumns: 1,
  },
] as const) {
  test(`페이지 모드에서 읽는 문단이 있는 쪽이 앞뒤로 따라온다: ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openBook(page, 'short', { 'reader.columns': columns, 'typo.size': size });
    await expect(page.locator('.clip:not(.hidden) article')).toHaveCSS('column-count', columns);
    const places = await pagesOfText(page);
    const last = Math.max(...places.flat());
    expect(last).toBeGreaterThan(0);

    const follow = async (para: number) => {
      const before = await pageNumber(page);
      await read(page, para);
      const now = await pageNumber(page);
      // 이미 보이는 글이면 그대로고, 아니면 글이 시작하는 쪽이다.
      expect(places[para], `${para}번째 문단`).toContain(now);
      if (!places[para].includes(before)) expect(now).toBe(places[para][0]);
      // 쪽이 어긋난 채로 보이지 않는다.
      expect((await visible(page)).cut).toBe('');
      return now;
    };
    for (let para = 0; para < places.length; para += 1) await follow(para);
    expect(await pageNumber(page)).toBe(last);
    expect((await visible(page)).columns).toBe(lastColumns);
    for (let para = places.length - 1; para >= 0; para -= 1) await follow(para);
    expect(await pageNumber(page)).toBe(0);
    // 제목으로 건너뛰듯 멀리 옮긴다.
    await follow(places.length - 1);
    await follow(0);
    // 두 쪽에 걸친 문단으로 멀리서 건너뛰면 글이 시작하는 앞 쪽이 펴진다.
    let jumps = 0;
    for (const [para, [from, to]] of places.entries()) {
      if (from === to) continue;
      for (const far of [0, places.length - 1]) {
        await follow(far);
        if (places[para].includes(await pageNumber(page))) continue;
        expect(await follow(para)).toBe(from);
        jumps += 1;
      }
    }
    if (last > 1) expect(jumps).toBeGreaterThan(0);
  });
}

/**
 * 읽기 프로그램이 첫 쪽에서 `para`번째 문단으로 건너뛰었을 때, 그 문단이 시작하는 곳이 화면에 있는지. 실제로는
 * 글이 아니라 문단의 상자를 가운데에 놓는다. 두 쪽에 걸친 짧은 문단은 둘의 가운데가 다르다.
 */
const jumpShowsStart = (page: Page, para: number) =>
  page.evaluate(async (para) => {
    const clip = document.querySelector('.clip:not(.hidden)')!;
    const view = document.querySelector('.view')!.getBoundingClientRect();
    const paragraph = (para: number) => clip.querySelector(`[data-p="${para}"]`)!;
    for (const each of [0, para]) {
      const box = paragraph(each).getBoundingClientRect();
      if (box.left < view.right && box.right > view.left) continue;
      clip.scrollLeft += (box.left + box.right - view.left - view.right) / 2;
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    }
    const [start] = paragraph(para).getClientRects();
    return start.left >= view.left - 1 && start.left < view.right;
  }, para);

test('두 단의 마지막 쪽에 걸친 문단으로 건너뛰면 글이 시작하는 앞 쪽이 펴진다', async ({
  page,
}) => {
  await openBook(page, 'short', { 'reader.columns': '2' });
  const article = page.locator('.clip:not(.hidden) article');
  const missed: string[] = [];
  let jumps = 0;
  for (const width of [1200, 1300, 1500, 1700]) {
    await page.setViewportSize({ width, height: 720 });
    for (const size of [15, 17, 19, 20, 22, 24, 26, 28]) {
      await change(page, { 'typo.size': size });
      await expect(article).toHaveCSS('font-size', `${size}px`);
      await expect(article).toHaveCSS('column-count', '2');
      const places = await pagesOfText(page);
      const last = Math.max(...places.flat());
      const para = places.findIndex(([from, to]) => from < last && to === last);
      // 첫 쪽에서 이미 보이는 글이면 건너뛰지 않는다.
      if (para < 0 || places[para][0] === 0) continue;
      jumps += 1;
      if (!(await jumpShowsStart(page, para))) missed.push(`너비 ${width}, 글자 ${size}`);
    }
  }
  expect(missed).toEqual([]);
  expect(jumps).toBeGreaterThan(5);
});

/**
 * 시작하는 쪽과 상자의 가운데가 있는 쪽이 다른 문단. 첫 쪽에서 시작하는 것은 건너뛰기 전부터 보이므로 뺀다.
 * 글꼴에 따라 줄이 달라지므로 어느 문단인지는 화면에서 잰다.
 */
const centeredOnLaterPage = (page: Page) =>
  page.evaluate(() => {
    const article = document.querySelector<HTMLElement>('.clip:not(.hidden) article')!;
    const { left } = article.getBoundingClientRect();
    const step =
      document.querySelector('.view')!.clientWidth +
      parseFloat(getComputedStyle(article).columnGap);
    const pageAt = (x: number) => Math.floor((x - left) / step);
    return [...article.querySelectorAll<HTMLElement>('[data-p]')]
      .filter((paragraph) => {
        const box = paragraph.getBoundingClientRect();
        const start = pageAt(paragraph.getClientRects()[0].left + 1);
        return start > 0 && pageAt((box.left + box.right) / 2) > start;
      })
      .map((paragraph) => Number(paragraph.dataset.p));
  });

test('가운데가 뒤 쪽에 있는 문단으로 건너뛰어도 글이 시작하는 쪽이 펴진다', async ({ page }) => {
  const missed: string[] = [];
  let jumps = 0;
  // 좁은 두 단에 큰 글자라 문단 하나가 세 단에 걸친다. 글꼴이 달라도 걸리는 문단이 있게 높이를 바꿔 본다.
  for (const height of [720, 660, 600, 540]) {
    await page.setViewportSize({ width: 801, height });
    await openBook(page, 'short', {
      'reader.columns': '2',
      'typo.size': 32,
      'typo.margin': 'wide',
    });
    const article = page.locator('.clip:not(.hidden) article');
    await expect(article).toHaveCSS('font-size', '32px');
    await expect(article).toHaveCSS('column-count', '2');
    for (const para of await centeredOnLaterPage(page)) {
      jumps += 1;
      if (!(await jumpShowsStart(page, para))) missed.push(`높이 ${height}, ${para}번째 문단`);
    }
  }
  expect(missed).toEqual([]);
  expect(jumps).toBeGreaterThan(0);
});

test('줄마다 나눈 문단의 가운데로 스크롤해도 문단이 시작하는 쪽이 펴진다', async ({ page }) => {
  const missed: string[] = [];
  let jumps = 0;
  for (const height of [720, 660, 600, 540]) {
    await page.setViewportSize({ width: 801, height });
    await openBook(page, 'lines', { 'reader.columns': '2', 'typo.size': 32 });
    const article = page.locator('.clip:not(.hidden) article');
    await expect(article).toHaveCSS('font-size', '32px');
    // 문단과 가운데가 같은 줄이 있으면 그 줄을 읽는 것과 구별되지 않는다.
    const apart = await article.evaluate((article) => {
      const middle = (element: Element) => {
        const { left, right } = element.getBoundingClientRect();
        return (left + right) / 2;
      };
      const lines = [...article.querySelectorAll('[data-line]')].map(middle);
      return [...article.querySelectorAll<HTMLElement>('p:has([data-line])')]
        .filter((paragraph) => lines.every((line) => Math.abs(line - middle(paragraph)) > 2))
        .map(({ dataset }) => Number(dataset.p));
    });
    for (const para of await centeredOnLaterPage(page)) {
      if (!apart.includes(para)) continue;
      jumps += 1;
      if (!(await jumpShowsStart(page, para))) missed.push(`높이 ${height}, ${para}번째 문단`);
    }
  }
  expect(missed).toEqual([]);
  expect(jumps).toBeGreaterThan(0);
});

test('장의 끝에 빈 칸이 읽히거나 골라지지 않는다', async ({ page }) => {
  await openBook(page, 'short');
  await page.keyboard.press('End');
  const client = await page.context().newCDPSession(page);
  const { nodes } = await client.send('Accessibility.getFullAXTree');
  // 글을 읽는 요소에는 글자가 들어 있다.
  const texts = await page.locator('.clip:not(.hidden) [data-p]').count();
  const article = nodes.find(({ role }) => role?.value === 'article')!;
  expect(article.childIds).toHaveLength(texts);
  const empty = nodes.filter(
    ({ ignored, role, childIds }) => !ignored && role?.value === 'generic' && !childIds?.length,
  );
  expect.soft(empty).toEqual([]);

  // 마지막 글자부터 선택을 늘리면 글 바로 밖의 빈 칸에 멈추지 않는다.
  const stopped = await page.evaluate(() => {
    const clip = document.querySelector('.clip:not(.hidden)')!;
    const walker = document.createTreeWalker(clip.querySelector('article')!, NodeFilter.SHOW_TEXT);
    // 긴 문단의 글은 읽는 줄마다 나뉘어 있고, 그 뒤에 빈 노드가 있기도 하다.
    let text!: Text;
    while (walker.nextNode()) {
      if ((walker.currentNode as Text).data.trim()) text = walker.currentNode as Text;
    }
    const selection = getSelection()!;
    selection.setBaseAndExtent(text, text.length - 3, text, text.length - 1);
    return [1, 2, 3].map(() => {
      selection.modify('extend', 'forward', 'line');
      const at = selection.focusNode!;
      return clip.contains(at) && !clip.querySelector('article')!.contains(at);
    });
  });
  expect(stopped).toEqual([false, false, false]);
});

for (const mode of ['page', 'scroll'] as const) {
  for (const animated of [false, true]) {
    if (mode === 'scroll' && animated) continue;
    test(`읽은 데서 닫으면 다시 열 때 그 자리가 나온다: ${mode}, 애니메이션 ${animated}`, async ({
      page,
    }) => {
      await open(page, 'short', { 'reader.mode': mode, 'reader.turn_animation': animated });
      const first = (await visible(page)).text;
      const night = /\d+번째 밤/.exec(await page.locator('[data-p="14"]').first().innerText())!;
      const reading = night[0].replace(' ', '');
      expect(first).not.toContain(reading);
      for (let para = 0; para <= 14; para += 1) await read(page, para);
      expect((await visible(page)).text).toContain(reading);
      await reopen(page);
      await expect.poll(async () => (await visible(page)).text).toContain(reading);
    });
  }
}

test('읽던 쪽에서 키로 넘기고, 넘긴 쪽부터 다시 따라온다', async ({ page }) => {
  await openBook(page, 'short');
  const places = await pagesOfText(page);
  const on = (at: number) => places.findIndex(([from]) => from === at);
  await read(page, on(2));
  expect(await pageNumber(page)).toBe(2);
  await press(page, 'PageDown');
  expect(await pageNumber(page)).toBe(3);
  await press(page, 'PageUp', 2);
  expect(await pageNumber(page)).toBe(1);
  await read(page, on(0));
  expect(await pageNumber(page)).toBe(0);
});

test('다음 조각을 기다리는 동안 앞의 글을 읽으면 거기에 머문다', async ({ page }) => {
  await openBook(page, 'short&hold');
  await page.keyboard.press('Control+PageDown');
  await expect.poll(() => spot(page)).not.toMatch(/^0 /);
  const segment = (await spot(page)).split(' ')[0];
  const last = Math.max(...(await pagesOfText(page)).flat());
  for (let i = 0; i <= last; i += 1) await page.keyboard.press('PageDown');
  await expect.poll(() => pageNumber(page)).toBe(last);
  await read(page, 0);
  // 다음 조각에 이어 앞 조각까지 준다.
  await expect
    .poll(async () => {
      await page.evaluate(() => dispatchEvent(new Event('segment-go')));
      return page.locator('[data-seg]').count();
    })
    .toBe(3);
  expect(await spot(page)).toBe(`${segment} translateX(0px)`);
});

test('읽는 중에 글자 크기를 바꿔도 읽던 글이 화면에 남는다', async ({ page }) => {
  await openBook(page, 'short');
  const places = await pagesOfText(page);
  for (let para = 0; para <= 14; para += 1) await read(page, para);
  // 읽는 즉시, 읽는 문단이 있는 쪽의 첫 문단이 저장된다.
  const now = await pageNumber(page);
  expect(places[14]).toContain(now);
  const saved = await lastSaved(page);
  expect(saved?.para).toBe(places.findIndex(([, to]) => to === now));
  const at = saved!;
  for (const size of [28, 14, 18]) {
    await change(page, { 'typo.size': size });
    await expect.poll(() => shows(page, at)).toBe(true);
    expect((await visible(page)).cut).toBe('');
  }
  // 독자가 움직이지 않았다.
  expect(await lastSaved(page)).toEqual(at);
});

for (const scale of [1.25, 1.5]) {
  scaledTest.describe(`화면 배율 ${scale * 100}%`, () => {
    scaledTest.use({ scale });

    scaledTest('쪽마다 글이 같은 자리에 놓인다', async ({ page }) => {
      await openBook(page, 'short');
      // 쪽의 너비가 물리 픽셀로 나누어떨어지지 않는 창도 본다.
      for (const width of [960, 763, 701]) {
        await resizeWindow(page, width, 720);
        const last = Math.max(...(await pagesOfText(page)).flat());
        await page.keyboard.press('Home');
        for (let at = 0; at <= last; at += 1) {
          await expect.poll(() => pageNumber(page)).toBe(at);
          const [shift, scrolled] = await page.evaluate((at) => {
            const article = document.querySelector<HTMLElement>('.clip:not(.hidden) article')!;
            const view = document.querySelector('.view')!;
            const gap = parseFloat(getComputedStyle(article).columnGap);
            const { left } = article.getBoundingClientRect();
            const start = view.getBoundingClientRect().left;
            return [
              left + at * (view.clientWidth + gap) - start,
              article.parentElement!.scrollLeft * devicePixelRatio,
            ];
          }, at);
          expect(Math.abs(shift), `너비 ${width}, ${at}쪽`).toBeLessThan(0.01);
          expect(scrolled % 1).toBe(0);
          if (at < last) await page.keyboard.press('PageDown');
        }
      }
    });
  });
}

/** 장과 문단의 번호. 둘 다 0부터 센다. */
type At = readonly [chapter: number, para: number];

const book = mockBook('short');
/** 그 장들의 문단을 차례대로 적은 것. */
const paragraphsOf = (chapters: number[], { segments } = book) =>
  chapters.flatMap((chapter) =>
    segments[chapter].paragraphs.map((_, para) => `${chapter}:${para}`),
  );
const lastOf = (chapter: number, { segments } = book) => segments[chapter].paragraphs.length - 1;

/** 앞 장에서 미리 읽히는 문단의 수. 끝에서부터 센다. */
const AHEAD = 10;
/**
 * 읽는 곳을 따라간 뒤 `chapter`를 펴고 있을 때 읽히는 문단. 앞 장은 ↑로 넘어갈 마지막 문단들만 읽힌다. 다 읽히면
 * Ctrl+Home이 앞 장의 처음으로 간다.
 */
const readableIn = (chapter: number, text = book) => [
  ...(chapter > 0 ? paragraphsOf([chapter - 1], text).slice(-AHEAD) : []),
  ...paragraphsOf(
    [chapter, chapter + 1].filter((each) => each < text.segments.length),
    text,
  ),
];

/** 읽기 프로그램이 받는 본문의 문단을 읽는 차례대로 적은 것. Chromium의 접근성 트리에서 읽는다. */
async function readable(page: Page, { segments } = book): Promise<string[]> {
  const client = await page.context().newCDPSession(page);
  const { root } = await client.send('DOM.getDocument', { depth: -1 });
  const { nodes } = await client.send('Accessibility.getFullAXTree');
  await client.detach();
  /** 요소와 글자가 든 문단. `id`는 문단 요소의 번호다. */
  const inside = new Map<number, { id: number; name: string }>();
  const visit = (node: typeof root, segment?: string, paragraph?: { id: number; name: string }) => {
    const attribute = (name: string) => {
      const at = node.attributes?.indexOf(name) ?? -1;
      return at < 0 ? undefined : node.attributes![at + 1];
    };
    segment = attribute('data-seg') ?? segment;
    const para = attribute('data-p');
    if (para !== undefined) {
      const chapter = segments.findIndex(({ start }) => String(start) === segment);
      paragraph = { id: node.backendNodeId, name: `${chapter}:${para}` };
    }
    if (paragraph) inside.set(node.backendNodeId, paragraph);
    for (const child of node.children ?? []) visit(child, segment, paragraph);
  };
  visit(root);

  const byId = new Map(nodes.map((node) => [node.nodeId, node]));
  const read: { id: number; name: string }[] = [];
  const walk = (node: (typeof nodes)[number]) => {
    const paragraph = inside.get(node.backendDOMNodeId ?? -1);
    const text = !node.ignored && node.role?.value === 'StaticText';
    if (text && paragraph && read.at(-1)?.id !== paragraph.id) read.push(paragraph);
    for (const id of node.childIds ?? []) if (byId.has(id)) walk(byId.get(id)!);
  };
  walk(nodes[0]);
  return read.map(({ name }) => name);
}

/**
 * 읽기 프로그램이 그 문단을 읽는다. 읽을 수 있는 문단이어야 한다. `read`와 같지만 문단이 어느 장에 있든,
 * 문단을 품고 스크롤되는 틀을 안쪽부터 모두 스크롤한다. Chromium도 그렇게 한다.
 */
async function readAt(page: Page, [chapter, para]: At, { segments } = book) {
  await expect
    .poll(() => readable(page, { segments } as typeof book), {
      message: '읽기 프로그램에 있는 문단',
      // 앞뒤 장은 화면을 그린 뒤에 준비한다. 바쁜 PC에서는 5초를 넘기도 했다.
      timeout: 15_000,
    })
    .toContain(`${chapter}:${para}`);
  await page.evaluate(
    async ([seg, para]) => {
      const paragraph = document.querySelector(`[data-seg="${seg}"] [data-p="${para}"]`)!;
      for (let box = paragraph.parentElement; box; box = box.parentElement) {
        const { overflowX, overflowY } = getComputedStyle(box);
        const scrolls = [overflowX, overflowY].some((each) => !['visible', 'clip'].includes(each));
        if (!scrolls && box !== document.scrollingElement) continue;
        const view = box.getBoundingClientRect();
        const { left, right, top, bottom } = paragraph.getBoundingClientRect();
        if (left < view.left - 1 || right > view.right + 1)
          box.scrollLeft += (left + right - view.left - view.right) / 2;
        if (top < view.top - 1 || bottom > view.bottom + 1)
          box.scrollTop += (top + bottom - view.top - view.bottom) / 2;
      }
      // 스크롤 이벤트는 다음에 그릴 때 온다.
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    },
    [segments[chapter].start, para],
  );
}

/** 그 문단의 글이 한 글자라도 지금 화면에 있는지. */
const partShown = (page: Page, [chapter, para]: At, { segments } = book) =>
  page.evaluate(
    ([seg, para]) => {
      const shown = document.querySelector('.clip:not(.hidden) article, .scroller')!;
      const segment = document.querySelector(`[data-seg="${seg}"]`);
      if (!segment || (shown !== segment && !shown.contains(segment))) return false;
      const view = document.querySelector('.view, .scroller')!.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(segment.querySelector(`[data-p="${para}"]`)!);
      return [...range.getClientRects()].some(({ left, right, top, bottom }) => {
        const [x, y] = [(left + right) / 2, (top + bottom) / 2];
        return x > view.left && x < view.right && y > view.top && y < view.bottom;
      });
    },
    [segments[chapter].start, para],
  );

/** 그 문단이 시작하는 쪽이 온전히 펴질 때까지 기다린다. */
async function opensAt(page: Page, [chapter, para]: At) {
  const seg = book.segments[chapter].start;
  await expect.poll(() => shows(page, { seg, para, ch: 0 }), `${chapter}:${para}`).toBe(true);
  expect((await spot(page)).split(' ')[0]).toBe(String(seg));
  expect((await visible(page)).cut).toBe('');
}

const progressLine = (page: Page) =>
  page
    .locator('main > p')
    .innerText()
    .then((line) => line.replace(/\s+/g, ' ').trim());

/** 진행 정보와 저장한 자리가 그 장의 지금 쪽인지 본다. */
async function followed(page: Page, chapter: number) {
  await expect.poll(async () => (await lastSaved(page))?.seg).toBe(book.segments[chapter].start);
  const saved = (await lastSaved(page))!;
  expect(await shows(page, saved), '저장한 자리가 편 쪽에 있다').toBe(true);
  // 책의 마지막 글이 보이면 자리와 상관없이 100%다(#221).
  const { start: seg, paragraphs } = book.segments.at(-1)!;
  const para = paragraphs.length - 1;
  const ended = await shows(page, { seg, para, ch: paragraphs[para].t.length - 1 });
  const percent = ended ? 100 : Math.round((book.byte(saved)! / book.size) * 100);
  const title = book.toc.items[chapter].title;
  await expect.poll(() => progressLine(page)).toMatch(new RegExp(`^${title} .* ${percent}%$`));
}

/** 가운데 장의 처음에서 연다. `more`는 덧붙일 주소다. */
const openMiddle = (page: Page, settings: Partial<Settings> = {}, more = '') =>
  openBook(page, `short&at=${book.segments[1].start}${more}`, settings);

/** 가운데 장 안에서 읽는 곳을 따라가고, 앞뒤 장이 모두 준비되기를 기다린다. */
async function followInMiddle(page: Page, para: number) {
  await read(page, para);
  await expect.poll(() => partShown(page, [1, para])).toBe(true);
  await expect(page.locator('[data-seg]')).toHaveCount(3);
}

/** 첫 문단부터 ↓로 끝까지, 다시 ↑로 처음까지 읽는다. 읽은 차례를 돌려준다. */
async function readThrough(page: Page, text: typeof book) {
  const all = paragraphsOf([...text.segments.keys()], text);
  const walk = async (from: string, step: 1 | -1) => {
    const end = step === 1 ? all.at(-1)! : all[0];
    const order: string[] = [];
    // 같은 데를 맴돌아도 끝난다.
    for (let at = from; order.length <= all.length;) {
      order.push(at);
      const place = at.split(':').map(Number) as unknown as At;
      await readAt(page, place, text);
      await expect.poll(() => partShown(page, place, text), `${at}을 읽는 쪽`).toBe(true);
      if (at === end) break;
      // 앞뒤 장은 조금 늦게 오기도 한다.
      let next: string | undefined;
      await expect
        .poll(async () => {
          const list = await readable(page, text);
          return (next = list[list.indexOf(at) + step]);
        }, `${at} 다음에 읽을 문단`)
        .toBeDefined();
      at = next!;
    }
    return order;
  };
  return { all, down: await walk(all[0], 1), up: await walk(all.at(-1)!, -1) };
}

test.describe('장을 넘어 읽기', () => {
  for (const [name, shape, width, height, settings] of [
    ['한 단', 'short', 960, 720, { 'reader.columns': '1' }],
    ['두 단', 'short', 1500, 800, { 'reader.columns': '2', 'typo.size': 24 }],
    ['한 쪽보다 짧은 장', 'tiny', 960, 720, {}],
    ['넘김 애니메이션', 'tiny', 960, 720, { 'reader.turn_animation': true }],
    ['스크롤 모드', 'short', 960, 720, { 'reader.mode': 'scroll' }],
  ] as const) {
    test(`책의 처음부터 끝까지, 다시 처음까지 문단이 빠지거나 두 번 나오지 않는다: ${name}`, async ({
      page,
    }) => {
      test.slow();
      await page.setViewportSize({ width, height });
      await openBook(page, shape, settings);
      const { all, down, up } = await readThrough(page, mockBook(shape));
      expect(down).toEqual(all);
      expect(up).toEqual([...all].reverse());
    });
  }

  for (const para of [0, 14, lastOf(1)]) {
    test(`다음 장의 글을 읽으면 그 쪽이 펴지고 진행 정보와 저장하는 자리도 그 쪽이다: ${para}번째 문단`, async ({
      page,
    }) => {
      await openBook(page, 'short');
      await readAt(page, [1, para]);
      await opensAt(page, [1, para]);
      await followed(page, 1);
    });

    test(`앞 장의 마지막 문단으로 넘어가 계속 읽으면 그 쪽이 펴지고 진행 정보와 저장하는 자리도 그 쪽이다: ${para}번째 문단`, async ({
      page,
    }) => {
      await openMiddle(page);
      await followInMiddle(page, 14);
      await readAt(page, [0, lastOf(0)]);
      await opensAt(page, [0, lastOf(0)]);
      await followed(page, 0);
      // 넘어간 뒤에는 그 장이 다 읽힌다.
      await expect.poll(() => readable(page)).toEqual(readableIn(0));
      await readAt(page, [0, para]);
      await opensAt(page, [0, para]);
      await followed(page, 0);
    });
  }

  test('막 연 책에서는 다음 장만 읽히고, 읽는 곳을 따라간 뒤에는 앞 장의 마지막 10문단도 읽힌다', async ({
    page,
  }) => {
    await openMiddle(page);
    await expect.poll(() => readable(page)).toEqual(paragraphsOf([1, 2]));
    // 앞 장이 준비되고도 남을 만큼 뒤에도 같다.
    await page.waitForTimeout(500);
    expect(await readable(page)).toEqual(paragraphsOf([1, 2]));
    await followInMiddle(page, 14);
    expect(lastOf(0) + 1, '앞 장의 문단 수').toBeGreaterThan(AHEAD);
    await expect.poll(() => readable(page)).toEqual(readableIn(1));
    // 앞 장의 다른 문단은 나중에도 미리 읽히지 않는다.
    await page.waitForTimeout(500);
    expect(await readable(page)).toEqual(readableIn(1));
    // 미리 읽히는 첫 문단으로 바로 가도 그 쪽이 펴진다.
    const first: At = [0, lastOf(0) - AHEAD + 1];
    await readAt(page, first);
    await opensAt(page, first);
    await followed(page, 0);
  });

  test('앞 장이 10문단보다 짧으면 읽는 곳을 따라간 뒤에 앞 장이 다 읽힌다', async ({ page }) => {
    const brief = mockBook('brief');
    expect(lastOf(1, brief) + 1, '앞 장의 문단 수').toBeLessThan(AHEAD);
    await openBook(page, `brief&at=${brief.segments[1].start}`);
    await expect(page.locator('[data-seg]')).toHaveCount(3);
    expect(await readable(page, brief)).toEqual(paragraphsOf([1, 2], brief));
    await readAt(page, [2, 0], brief);
    await expect.poll(() => partShown(page, [2, 0], brief)).toBe(true);
    await expect.poll(() => readable(page, brief)).toEqual(paragraphsOf([1, 2, 3], brief));
  });

  for (const animated of [false, true]) {
    test(`장을 넘어 읽고 닫으면 다시 열 때 읽던 쪽이 나오고 앞 장은 읽히지 않는다: 애니메이션 ${animated}`, async ({
      page,
    }) => {
      await open(page, 'short', { 'reader.turn_animation': animated });
      await readAt(page, [1, 0]);
      await opensAt(page, [1, 0]);
      await readAt(page, [1, 14]);
      await opensAt(page, [1, 14]);
      const { text } = await visible(page);
      await reopen(page);
      await expect.poll(async () => (await visible(page)).text).toBe(text);
      await expect.poll(() => readable(page)).toEqual(paragraphsOf([1, 2]));
      await page.waitForTimeout(500);
      expect(await readable(page)).toEqual(paragraphsOf([1, 2]));
    });
  }

  test('책의 첫 장 앞과 마지막 장 뒤에는 아무것도 읽히지 않는다', async ({ page }) => {
    await openBook(page, 'short');
    await expect.poll(() => readable(page)).toEqual(paragraphsOf([0, 1]));
    await readAt(page, [0, 14]);
    await opensAt(page, [0, 14]);
    await page.waitForTimeout(500);
    expect(await readable(page)).toEqual(paragraphsOf([0, 1]));

    await readAt(page, [1, 0]);
    await readAt(page, [2, lastOf(2)]);
    await opensAt(page, [2, lastOf(2)]);
    await expect.poll(() => readable(page)).toEqual(readableIn(2));
  });

  test('장이 하나뿐인 책과 막 연 마지막 장에서는 그 장만 읽힌다', async ({ page }) => {
    const single = mockBook('lighthouse');
    await openBook(page, 'lighthouse');
    await page.waitForTimeout(500);
    expect(await readable(page, single)).toEqual(paragraphsOf([0], single));
    await openBook(page, 'short&at=999999');
    await expect(page.locator('[data-seg]').nth(1)).toBeAttached();
    await page.waitForTimeout(500);
    expect(await readable(page)).toEqual(paragraphsOf([2]));
  });

  test('장을 넘어 읽은 뒤에는 키가 그 쪽부터 넘긴다', async ({ page }) => {
    await openBook(page, 'short');
    await readAt(page, [1, 0]);
    await opensAt(page, [1, 0]);
    const first = await spot(page);
    await press(page, 'PageDown');
    expect(await pageNumber(page)).toBe(1);
    await press(page, 'PageUp');
    expect(await spot(page)).toBe(first);
    await press(page, 'PageUp');
    // 앞 장의 마지막 쪽이다.
    await followed(page, 0);
    expect(await partShown(page, [0, lastOf(0)])).toBe(true);
    await press(page, 'PageDown');
    expect(await spot(page)).toBe(first);
  });
});

/** 앞뒤 장이나(`around`) 지금 장의 글과 그 바탕을 `color`로 칠한다. 비우면 되돌린다. */
const paint = (page: Page, which: 'around' | 'current', color: string) =>
  page.evaluate(
    ([which, color]) => {
      const current = document.querySelector('.clip:not(.hidden) article');
      for (const article of document.querySelectorAll('[data-seg]')) {
        if ((article === current) !== (which === 'current')) continue;
        for (const each of article.querySelectorAll<HTMLElement>('[data-p], [data-p] *')) {
          each.style.color = color;
          each.style.backgroundColor = color;
        }
      }
    },
    [which, color],
  );

/** 글을 다른 색으로 칠했을 때 화면에서 달라지는 픽셀의 수. */
async function painted(page: Page, which: 'around' | 'current') {
  const shots: string[] = [];
  for (const color of ['rgb(255, 0, 255)', 'rgb(0, 160, 0)']) {
    await paint(page, which, color);
    shots.push((await page.screenshot()).toString('base64'));
  }
  await paint(page, which, '');
  return page.evaluate(differentPixels, shots);
}

/** 앞뒤 장이 준비된 채로 가운데 장의 처음, 가운데, 끝을 편다. */
async function nothingShowsThrough(page: Page, what: string) {
  for (const para of [0, 14, lastOf(1)]) {
    await followInMiddle(page, para);
    expect(await painted(page, 'around'), `${what}, ${para}번째 문단`).toBe(0);
  }
}

test.describe('읽는 곳을 따라간 뒤에도 앞뒤 장은', () => {
  for (const columns of ['1', '2'] as const) {
    test(`어느 너비와 글자 크기에서도 화면에 비치지 않는다: ${columns}단`, async ({ page }) => {
      test.slow();
      await openMiddle(page, { 'reader.columns': columns });
      const article = page.locator('.clip:not(.hidden) article');
      for (const width of [640, 960, 1300, 1700]) {
        await page.setViewportSize({ width, height: 720 });
        for (const size of [14, 19, 32]) {
          await change(page, { 'typo.size': size });
          await expect(article).toHaveCSS('font-size', `${size}px`);
          await nothingShowsThrough(page, `너비 ${width}, 글자 ${size}`);
        }
      }
      expect(await painted(page, 'current'), '지금 장은 보인다').toBeGreaterThan(1000);
    });
  }

  test('키로 장을 넘나들어도 비치지 않는다', async ({ page }) => {
    await openMiddle(page, { 'reader.turn_animation': true });
    await followInMiddle(page, 0);
    for (const key of ['PageUp', 'PageDown', 'PageDown', 'Control+PageDown', 'PageUp']) {
      const before = await spot(page);
      await page.keyboard.press(key);
      await expect.poll(() => spot(page)).not.toBe(before);
      await expect.poll(() => page.evaluate(() => document.getAnimations().length)).toBe(0);
      await expect(page.locator('[data-seg]').nth(1)).toBeAttached();
      expect(await painted(page, 'around'), key).toBe(0);
    }
  });

  test('전체 선택과 복사, 끌어서 고르기에 들어가지 않는다', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openMiddle(page);
    await followInMiddle(page, lastOf(1));
    const plain = (text: string) => text.replace(/\s/g, '');
    /** 고른 글에 든 문단. */
    const chosen = (text: string) =>
      paragraphsOf([0, 1, 2]).filter((name) => {
        const [chapter, para] = name.split(':').map(Number);
        // 장 제목은 진행 정보에도 있다.
        if (para === 0 && chapter === 1) return false;
        return plain(text).includes(plain(book.segments[chapter].paragraphs[para].t));
      });
    const body = paragraphsOf([1]).slice(1);

    await page.keyboard.press('Control+a');
    expect(chosen(await page.evaluate(() => String(getSelection())))).toEqual(body);
    await page.keyboard.press('Control+c');
    await expect
      .poll(async () => chosen(await page.evaluate(() => navigator.clipboard.readText())))
      .toEqual(body);

    // 장의 마지막 글에서 화면 끝까지 끈다.
    await page.evaluate(() => getSelection()!.removeAllRanges());
    const start = await page.evaluate(() => {
      const paragraph = [...document.querySelectorAll('.clip:not(.hidden) [data-p]')].at(-1)!;
      const { left, top } = [...paragraph.getClientRects()].at(-1)!;
      return { x: left + 60, y: top + 15 };
    });
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(950, 710, { steps: 8 });
    const dragged = plain(await page.evaluate(() => String(getSelection())));
    await page.mouse.up();
    expect(dragged).not.toBe('');
    // 지금 장의 글뿐이다. 장의 끝을 지나면 본문 밖의 진행 정보까지는 골라질 수 있다.
    const text = plain(book.segments[1].paragraphs.map(({ t }) => t).join(''));
    const line = plain(await progressLine(page));
    const inChapter =
      text.includes(dragged) ||
      Array.from(dragged, (_, i) => i).some(
        (end) => text.endsWith(dragged.slice(0, end)) && line.startsWith(dragged.slice(end)),
      );
    expect(inChapter, `고른 글: ${dragged}`).toBe(true);
  });

  test('Tab으로 멈추지 않고, 마우스는 보이는 글에만 닿는다', async ({ page }) => {
    await openMiddle(page);
    await followInMiddle(page, 14);
    const before = await spot(page);
    for (let i = 0; i < 12; i += 1) {
      await page.keyboard.press(i < 6 ? 'Tab' : 'Shift+Tab');
      expect(
        await page.evaluate(() => !!document.activeElement?.closest('.view')),
        `${i + 1}번째 Tab`,
      ).toBe(false);
    }
    expect(await spot(page)).toBe(before);

    const middle = String(book.segments[1].start);
    const touched = await page.evaluate(() => {
      const { left, top, width, height } = document.querySelector('.view')!.getBoundingClientRect();
      const found = new Set<string>();
      for (let x = 1; x < width; x += 15) {
        for (let y = 1; y < height; y += 8) {
          const element = document.elementFromPoint(left + x, top + y);
          const segment = element?.closest<HTMLElement>('[data-seg]');
          if (segment) found.add(segment.dataset.seg!);
        }
      }
      return [...found];
    });
    expect(touched).toEqual([middle]);

    // 화면 가운데에 가장 가까운 낱말의 한가운데를 누른다. 정한 좌표는 OS에 따라 낱말 사이의 빈칸이 된다.
    const word = await page.evaluate(() => {
      const view = document.querySelector('.view')!.getBoundingClientRect();
      const [midX, midY] = [(view.left + view.right) / 2, (view.top + view.bottom) / 2];
      const found: { text: string; x: number; y: number }[] = [];
      for (const paragraph of document.querySelectorAll('.clip:not(.hidden) [data-p]')) {
        const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          const node = walker.currentNode as Text;
          for (const { 0: text, index } of node.data.matchAll(/[가-힣]{2,}/g)) {
            const range = document.createRange();
            range.setStart(node, index);
            range.setEnd(node, index + text.length);
            const rects = range.getClientRects();
            const [{ left, right, top, bottom }] = rects;
            // 줄이 바뀌는 낱말과 다른 쪽의 낱말은 뺀다.
            if (rects.length > 1 || left < view.left || right > view.right) continue;
            found.push({ text, x: (left + right) / 2, y: (top + bottom) / 2 });
          }
        }
      }
      const far = ({ x, y }: { x: number; y: number }) => Math.hypot(x - midX, y - midY);
      return found.sort((a, b) => far(a) - far(b))[0];
    });
    await page.mouse.dblclick(word.x, word.y);
    const picked = await page.evaluate(() => {
      const { anchorNode, focusNode } = getSelection()!;
      const segment = (node: Node | null) =>
        node?.parentElement?.closest<HTMLElement>('[data-seg]')?.dataset.seg;
      return [String(getSelection()).trim(), segment(anchorNode), segment(focusNode)];
    });
    expect(picked[0]).toBe(word.text);
    expect(picked.slice(1)).toEqual([middle, middle]);
    expect(await spot(page)).toBe(before);
  });
});

scaledTest('배율 125%에서도 앞뒤 장은 화면에 비치지 않는다', async ({ page }) => {
  await openMiddle(page);
  await nothingShowsThrough(page, '배율 125%');
});

scaledTest('배율 125%에서도 앞뒤 장의 읽는 글이 있는 쪽이 펴진다', async ({ page }) => {
  scaledTest.slow();
  await openMiddle(page);
  await readAt(page, [2, 0]);
  await opensAt(page, [2, 0]);
  await readAt(page, [1, lastOf(1)]);
  await opensAt(page, [1, lastOf(1)]);
});

/** 본문에서 누를 자리. 단마다 하나씩, 가운데에 가장 가까운 줄의 가운데 글자다. 글자의 자리는 OS마다 다르다. */
const pressPoints = (page: Page) =>
  page.evaluate(() => {
    const view = document.querySelector('.view')!.getBoundingClientRect();
    const article = document.querySelector('.clip:not(.hidden) article')!;
    const columns = Number(getComputedStyle(article).columnCount);
    const letters: { x: number; y: number }[] = [];
    const range = document.createRange();
    const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      for (let i = 0; i < node.length; i += 1) {
        if (!node.data[i].trim()) continue;
        range.setStart(node, i);
        range.setEnd(node, i + 1);
        const { left, right, top, bottom } = range.getBoundingClientRect();
        if (left < view.left || right > view.right) continue;
        // 글자의 한가운데는 어느 쪽 틈으로 칠지 갈릴 수 있다.
        letters.push({ x: left + (right - left) / 4, y: (top + bottom) / 2 });
      }
    }
    const width = view.width / columns;
    return Array.from({ length: columns }, (_, column) => {
      const [x, y] = [view.left + width * (column + 0.5), view.top + view.height / 2];
      const far = (letter: { x: number; y: number }) =>
        Math.abs(letter.y - y) * 100 + Math.abs(letter.x - x);
      return letters
        .filter((letter) => Math.abs(letter.x - x) < width / 2)
        .reduce((a, b) => (far(b) < far(a) ? b : a));
    });
  });

/** 본문 밖 여백의 자리. 옆 여백은 `y`와 같은 높이와 그 위아래를 함께 본다. */
const marginPoints = (page: Page, y: number) =>
  page.evaluate((y) => {
    const { left, right, top, bottom, width, height } = document
      .querySelector('.view')!
      .getBoundingClientRect();
    const beside = [
      ['같은 줄', y],
      ['위쪽', top + height * 0.2],
      ['아래쪽', top + height * 0.8],
    ] as const;
    const across = [0.1, 0.5, 0.9].map((at) => [`${at * 100}%`, left + width * at] as const);
    return [
      ...beside.map(([name, y]) => ({ name: `왼쪽 여백, ${name}`, x: left / 2, y })),
      ...beside.map(([name, y]) => ({
        name: `오른쪽 여백, ${name}`,
        x: (right + innerWidth) / 2,
        y,
      })),
      ...across.map(([name, x]) => ({ name: `위 여백, ${name}`, x, y: top / 2 })),
      ...across.map(([name, x]) => ({
        name: `아래 여백, ${name}`,
        x,
        y: (bottom + innerHeight) / 2,
      })),
    ];
  }, y);

/**
 * 고른 글의 양과 처음, 끝. 누른 곳보다 앞으로 골랐으면 앞에 `←`를 붙인다. 진행 정보까지 고르면 사이에 있는 다음
 * 장의 문단이 빈 줄로 들어가기도 해서 빈칸은 하나로 친다.
 */
const selected = (page: Page) =>
  page.evaluate(() => {
    const selection = getSelection()!;
    const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
    const text = String(selection).replace(/\s+/g, ' ').trim();
    if (!anchorNode || !focusNode || !text) return '';
    const range = document.createRange();
    range.setStart(anchorNode, anchorOffset);
    const back = range.comparePoint(focusNode, focusOffset) < 0;
    return `${back ? '←' : ''}${text.length}자: ${text.slice(0, 15)} … ${text.slice(-15)}`;
  });

const unselect = (page: Page) => page.evaluate(() => getSelection()!.removeAllRanges());

/** 여백에 닿는 마우스 동작마다 고른 글. */
async function selectAtMargins(page: Page) {
  const found: Record<string, string> = {};
  for (const [column, from] of (await pressPoints(page)).entries()) {
    const margins = await marginPoints(page, from.y);
    const start = async () => {
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x + 50, from.y, { steps: 3 });
    };
    await start();
    for (const { name, x, y } of margins) {
      await page.mouse.move(x, y, { steps: 3 });
      found[`${column + 1}단에서 끌기, ${name}`] = await selected(page);
    }
    await page.mouse.up();
    await unselect(page);
    for (const { name, x, y } of margins) {
      await start();
      await page.mouse.up();
      await page.keyboard.down('Shift');
      await page.mouse.click(x, y);
      await page.keyboard.up('Shift');
      found[`${column + 1}단에서 Shift+클릭, ${name}`] = await selected(page);
      await unselect(page);
      if (column > 0) continue;
      await page.mouse.dblclick(x, y);
      found[`두 번 누르기, ${name}`] = await selected(page);
      await unselect(page);
    }
  }
  return found;
}

/** 앞뒤 장을 화면에서 완전히 빼거나 되돌린다. CSP가 막아 `addStyleTag`는 쓸 수 없다. */
const showAround = (page: Page, shown: boolean) =>
  page.evaluate((shown) => {
    for (const clip of document.querySelectorAll<HTMLElement>('.clip.hidden')) {
      if (shown) clip.style.removeProperty('display');
      else clip.style.setProperty('display', 'none', 'important');
    }
  }, shown);

test.describe('앞뒤 장이 준비된 장에서 여백에 닿게 고른 글은 앞뒤 장이 없을 때와 같다', () => {
  for (const { columns, width, height, size } of [
    { columns: '1', width: 960, height: 720, size: 19 },
    // 둘째 쪽도 두 단이 다 차는 크기다.
    { columns: '2', width: 1500, height: 800, size: 28 },
  ] as const) {
    for (const following of [false, true]) {
      test(`${columns}단, 읽는 곳을 ${following ? '따라간 뒤' : '따라가기 전'}`, async ({
        page,
      }) => {
        test.slow();
        await page.setViewportSize({ width, height });
        await openMiddle(page, { 'reader.columns': columns, 'typo.size': size });
        await expect(page.locator('.clip:not(.hidden) article')).toHaveCSS('column-count', columns);
        await expect(page.locator('[data-seg]')).toHaveCount(3);
        const places = await pagesOfText(page);
        expect(Math.max(...places.flat()), '둘째 쪽 뒤에도 글이 있다').toBeGreaterThan(1);
        const second = places.findIndex(([from]) => from === 1);
        if (following) {
          await followInMiddle(page, second);
          await followInMiddle(page, 0);
        }
        for (const at of [0, 1]) {
          if (at === 1) await (following ? read(page, second) : press(page, 'PageDown'));
          expect(await pageNumber(page)).toBe(at);
          const before = await spot(page);
          const found = await selectAtMargins(page);
          expect(await spot(page), '고르는 동안 쪽은 그대로다').toBe(before);

          await showAround(page, false);
          await expect(page.locator('.clip:visible')).toHaveCount(1);
          const expected = await selectAtMargins(page);
          await showAround(page, true);
          const dragged = Object.entries(expected).filter(([name]) => name.includes('끌기'));
          for (const [name, text] of dragged) expect(text, name).not.toBe('');
          expect.soft(found, `${at + 1}번째 쪽`).toEqual(expected);
        }
      });
    }
  }
});

test.describe('읽는 곳을 따라가는 것이 다른 일과 겹쳐도', () => {
  const send = (page: Page, name: string, detail?: unknown) =>
    page.evaluate(([name, detail]) => dispatchEvent(new CustomEvent(name as string, { detail })), [
      name,
      detail,
    ] as const);

  test('책의 끝에서 앞의 글을 읽은 뒤 장 색인이 끝나면 읽던 쪽과 저장한 자리가 그대로다', async ({
    page,
  }) => {
    await openBook(page, 'short&unsplit&indexing');
    await page.keyboard.press('Control+End');
    await expect.poll(() => pageNumber(page)).toBeGreaterThan(0);
    const end = await pageNumber(page);
    await read(page, 30);
    expect(await pageNumber(page)).toBeLessThan(end);
    await expect.poll(async () => (await lastSaved(page))?.para).toBeLessThanOrEqual(30);
    const saved = await lastSaved(page);
    const { text } = await visible(page);

    await send(page, 'book-event', { type: 'index_ready', toc_kind: 'chapters' });
    await expect.poll(() => progressLine(page)).toMatch(/번째 정류장/);
    // 끝을 다시 펴는 일은 색인을 받은 뒤에 온다.
    await page.waitForTimeout(500);
    expect((await visible(page)).text).toBe(text);
    expect(await lastSaved(page)).toEqual(saved);
  });

  test('앞 장을 기다리던 넘기기는 다음 장의 글을 읽으면 그만두고, 읽는 자리를 저장한다', async ({
    page,
  }) => {
    await openMiddle(page, {}, '&hold');
    // 다음 장만 준다. 앞 장은 계속 기다린다.
    await expect
      .poll(async () => {
        await send(page, 'segment-go');
        return page.locator('[data-seg]').count();
      })
      .toBe(2);
    await page.keyboard.press('PageUp');
    await readAt(page, [2, 14]);
    await opensAt(page, [2, 14]);
    await followed(page, 2);
    const [at, saved] = [await spot(page), await lastSaved(page)];

    for (let i = 0; i < 3; i += 1) {
      await send(page, 'segment-go');
      await page.waitForTimeout(100);
    }
    expect(await spot(page)).toBe(at);
    expect(await lastSaved(page)).toEqual(saved);
  });

  test('장을 넘는 애니메이션 중에 새 장의 글을 읽어도 편 쪽을 저장하고, 이어서 읽으면 따라온다', async ({
    page,
  }) => {
    await openMiddle(page, { 'reader.turn_animation': true });
    await expect(page.locator('[data-seg]')).toHaveCount(3);
    await page.keyboard.press('End');
    await expect.poll(() => partShown(page, [1, lastOf(1)])).toBe(true);
    // 두 장이 함께 보이는 데서 멈춘다.
    await page.evaluate(async () => {
      const init = { key: 'PageDown', bubbles: true, cancelable: true };
      document.querySelector('main')!.dispatchEvent(new KeyboardEvent('keydown', init));
      while (document.getAnimations().length < 2) await new Promise((done) => setTimeout(done));
      for (const animation of document.getAnimations()) {
        animation.pause();
        animation.currentTime = Number(animation.effect!.getTiming().duration) / 4;
      }
    });
    await readAt(page, [2, 14]);
    // 움직이는 중에 잰 자리라 한 쪽 어긋날 수 있다. 움직임은 멈추고, 저장한 자리는 편 쪽이어야 한다.
    await expect.poll(() => page.evaluate(() => document.getAnimations().length)).toBe(0);
    expect(await pageNumber(page)).toBeGreaterThan(0);
    await followed(page, 2);
    expect((await visible(page)).cut).toBe('');
    for (const para of [lastOf(2), 14]) {
      await readAt(page, [2, para]);
      await opensAt(page, [2, para]);
      await followed(page, 2);
    }
  });
});

/**
 * 본문의 문단마다, 접근성 트리에서 그 문단을 담은 노드를 안쪽부터 적은 것. 노드의 번호도 적어, 같은 모양으로 새로
 * 만든 것도 다른 것으로 본다.
 */
async function holders(page: Page): Promise<Record<string, string[]>> {
  const client = await page.context().newCDPSession(page);
  const { root } = await client.send('DOM.getDocument', { depth: -1 });
  const { nodes } = await client.send('Accessibility.getFullAXTree');
  await client.detach();
  const names = new Map<number, string>();
  const visit = (node: typeof root, segment = '') => {
    const attribute = (name: string) => {
      const at = node.attributes?.indexOf(name) ?? -1;
      return at < 0 ? undefined : node.attributes![at + 1];
    };
    segment = attribute('data-seg') ?? segment;
    const para = attribute('data-p');
    if (para !== undefined) {
      const chapter = book.segments.findIndex(({ start }) => String(start) === segment);
      names.set(node.backendNodeId, `${chapter}:${para}`);
    }
    for (const child of node.children ?? []) visit(child, segment);
  };
  visit(root);
  const byId = new Map(nodes.map((node) => [node.nodeId, node]));
  const found: Record<string, string[]> = {};
  for (const node of nodes) {
    const name = names.get(node.backendDOMNodeId ?? -1);
    if (!name || node.ignored) continue;
    const chain: string[] = [];
    for (let at: typeof node | undefined = node; at; at = byId.get(at.parentId ?? '')) {
      if (!at.ignored) chain.push(`${at.role?.value} ${at.nodeId}`);
    }
    found[name] = chain;
  }
  return found;
}

for (const { name, to } of [
  { name: '앞 장으로 돌아가도', to: [0, lastOf(0)] },
  { name: '다음 장으로 넘어가도', to: [2, 0] },
] as const) {
  test(`${name} 접근성 트리에서 문단을 담은 노드는 그대로다`, async ({ page }) => {
    // 담은 노드가 바뀌거나 새로 끼면 읽기 프로그램은 글이 새로 붙은 것으로 알고 문단을 건너뛴다.
    await openMiddle(page);
    await followInMiddle(page, 14);
    await expect.poll(() => readable(page)).toEqual(readableIn(1));
    const before = await holders(page);
    await readAt(page, to);
    await opensAt(page, to);
    await expect.poll(() => readable(page)).toEqual(readableIn(to[0]));
    const after = await holders(page);

    const both = Object.keys(before).filter((paragraph) => paragraph in after);
    expect(both).toContain(to.join(':'));
    expect(both).toContain(`1:${lastOf(1)}`);
    const only = (all: Record<string, string[]>) =>
      Object.fromEntries(both.map((paragraph) => [paragraph, all[paragraph]]));
    expect(only(after)).toEqual(only(before));
  });
}

for (const { name, more, held } of [
  { name: '끝난 직후에 또 넘길 때', more: '', held: false },
  { name: '넘기기 하나가 조각을 기다리며 여러 번 밀 때', more: '&hold', held: true },
] as const) {
  test(`움직임이 끝났다는 알림이 늦어도 밀려나는 장은 다 나갈 때까지 보이고 그 뒤에는 읽히지 않는다: ${name}`, async ({
    page,
  }) => {
    const brief = mockBook('brief');
    // 바쁜 PC에서처럼 알림을 60ms 늦춘다. 알림을 받는 세 가지 방법에 모두 건다.
    await page.addInitScript(() => {
      const LATE = 60;
      const late = (run: () => void) =>
        setTimeout(() => {
          const moving = document.getAnimations().some(({ playState }) => playState === 'running');
          const { dataset } = document.documentElement;
          if (moving) dataset.overlaps = String(Number(dataset.overlaps ?? 0) + 1);
          run();
        }, LATE);
      const { prototype } = Animation;
      const onfinish = Object.getOwnPropertyDescriptor(prototype, 'onfinish')!;
      Object.defineProperty(prototype, 'onfinish', {
        ...onfinish,
        set(this: Animation, listener: Animation['onfinish']) {
          onfinish.set!.call(
            this,
            listener && ((event: AnimationPlaybackEvent) => late(() => listener.call(this, event))),
          );
        },
      });
      const finished = Object.getOwnPropertyDescriptor(prototype, 'finished')!;
      Object.defineProperty(prototype, 'finished', {
        ...finished,
        get(this: Animation) {
          return (finished.get!.call(this) as Promise<Animation>).then(
            (animation) => new Promise((done) => late(() => done(animation))),
          );
        },
      });
      const add = prototype.addEventListener;
      prototype.addEventListener = function (
        this: Animation,
        type: string,
        listener: EventListenerOrEventListenerObject,
        options?: boolean | AddEventListenerOptions,
      ) {
        const heard = (event: Event) =>
          late(() =>
            typeof listener === 'function'
              ? listener.call(this, event)
              : listener.handleEvent(event),
          );
        add.call(this, type, type === 'finish' ? heard : listener, options);
      };
    });
    await openBook(page, `brief${more}`, { 'reader.turn_animation': true });
    if (!held) await expect(page.locator('[data-seg]')).toHaveCount(2);

    const turns = 6;
    const { hidden, slides } = await page.evaluate(
      async ({ turns, held }) => {
        const view = document.querySelector('.view')!;
        const frame = () => new Promise((done) => requestAnimationFrame(done));
        const press = () =>
          document
            .querySelector('main')!
            .dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true }));
        const hidden: string[] = [];
        /** 지금 움직이는 장. 움직이는데 화면에 있는 글이 숨어 있으면 적는다. */
        const look = () => {
          const { left, right } = view.getBoundingClientRect();
          const moving = view
            .getAnimations({ subtree: true })
            .filter(({ playState }) => playState === 'running')
            .map(({ effect }) => (effect as KeyframeEffect).target as HTMLElement);
          for (const article of moving) {
            for (const paragraph of article.querySelectorAll<HTMLElement>('[data-p]')) {
              const rect = paragraph.getBoundingClientRect();
              if (rect.right <= left || rect.left >= right) continue;
              if (getComputedStyle(paragraph).visibility === 'visible') continue;
              hidden.push(`${article.dataset.seg}:${paragraph.dataset.p}`);
            }
          }
          return moving.length;
        };
        if (held) for (let i = 0; i < turns; i += 1) press();
        let slides = 0;
        const end = performance.now() + 10_000;
        while (slides < turns && performance.now() < end) {
          if (held) dispatchEvent(new Event('segment-go'));
          else press();
          // 조각은 청한 뒤에야 받을 수 있다. 움직이지 않으면 다시 준다.
          const wait = performance.now() + (held ? 100 : 1000);
          while (look() < 2 && performance.now() < wait) await frame();
          if (look() < 2) continue;
          slides += 1;
          while (look() > 0) await frame();
        }
        return { hidden, slides };
      },
      { turns, held },
    );
    expect(slides, '두 장이 함께 움직인 횟수').toBe(turns);
    const overlaps = await page.evaluate(() => Number(document.documentElement.dataset.overlaps));
    expect(overlaps, '다음 움직임 도중에 온 앞의 알림').toBeGreaterThan(0);
    expect(hidden, '움직이는 도중에 숨은 글').toEqual([]);

    expect((await spot(page)).split(' ')[0]).toBe(String(brief.segments[turns].start));
    // 앞 장은 다시 읽히지 않고, 다음 장은 읽힌다.
    await expect
      .poll(async () => {
        await page.evaluate(() => dispatchEvent(new Event('segment-go')));
        return readable(page, brief);
      })
      .toEqual(paragraphsOf([turns, turns + 1], brief));
  });
}
