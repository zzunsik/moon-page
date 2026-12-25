// 화면 읽기 프로그램으로 본문을 읽어 내려가면 쪽과 읽던 자리가 따라오는지 본다(#151).
import type { Page } from '@playwright/test';
import type { Settings } from '../../src/lib/ipc/types/Settings';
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
    const text = [...clip.querySelectorAll('[data-p]')].at(-1)!.lastChild as Text;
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
  await openBook(page, 'short&slow=600');
  await page.keyboard.press('Control+PageDown');
  await expect.poll(() => spot(page)).not.toMatch(/^0 /);
  const segment = (await spot(page)).split(' ')[0];
  const last = Math.max(...(await pagesOfText(page)).flat());
  for (let i = 0; i <= last; i += 1) await page.keyboard.press('PageDown');
  await read(page, 0);
  await page.waitForTimeout(1500);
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
