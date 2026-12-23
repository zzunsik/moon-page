// 읽기 화면의 도구 막대, 목차 서랍, 진행 정보, 원래 자리로(#32).
import type { Page } from '@playwright/test';
import { mockBook } from '../../src/lib/ipc/mock/reader';
import type { Settings } from '../../src/lib/ipc/types/Settings';
import { expect, test } from './screens';

async function openBook(page: Page, query: string, settings: Partial<Settings> = {}) {
  const saved = encodeURIComponent(JSON.stringify(settings));
  await page.goto(`/app.html?book=${query}&settings=${saved}`);
  await expect(page.locator('[data-seg]').first()).toBeAttached();
  await page.evaluate(() => document.fonts.ready);
}

const bar = (page: Page) => page.getByRole('toolbar', { name: '도구 막대' });
const drawer = (page: Page) => page.getByRole('complementary', { name: '달빛 정류장' });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const row = (page: Page, name: string | RegExp) => drawer(page).getByRole('button', { name });
/** 장이 수천 개일 때 쓴다. 역할로 찾으면 모든 줄의 이름을 계산하느라 한 번에 몇 초가 걸린다. */
const rowOf = (page: Page, name: RegExp) =>
  page.locator('aside li button').filter({ hasText: name });
const current = (page: Page) => page.locator('ol [aria-current="true"] span');
const progress = (page: Page) =>
  page
    .locator('main > p')
    .innerText()
    .then((text) => text.replace(/\s+/g, ' ').trim());
const send = (page: Page, name: string, detail: unknown) =>
  page.evaluate(([name, detail]) => dispatchEvent(new CustomEvent(name as string, { detail })), [
    name,
    detail,
  ] as const);

/** 화면 맨 위 왼쪽부터 이어지는 글. */
const top = (page: Page) =>
  page.evaluate(() => {
    const view = document.querySelector('.view, .scroller')!;
    const column = document.querySelector('.view, .column')!.getBoundingClientRect();
    const box = view.getBoundingClientRect();
    // 위로 반 넘게 가린 줄은 건너뛴다.
    for (let y = box.top + 16; y < box.bottom; y += 4) {
      for (let x = column.left + 2; x < column.right; x += 8) {
        const caret = document.caretPositionFromPoint(x, y);
        const paragraph = caret?.offsetNode.parentElement?.closest('[data-p]');
        if (!paragraph || !(caret!.offsetNode instanceof Text)) continue;
        return caret!.offsetNode.data.slice(caret!.offset, caret!.offset + 10);
      }
    }
    return '';
  });
/** 본문 칸의 자리와 지금 편 쪽. */
const layout = (page: Page) =>
  page.evaluate(() => {
    const { left, top, width, height } = document
      .querySelector('.view, .scroller')!
      .getBoundingClientRect();
    const article = document.querySelector<HTMLElement>('.clip:not(.hidden) article');
    return [left, top, width, height, article?.dataset.seg, article?.style.transform];
  });
const savedByte = (page: Page) =>
  page.evaluate(() => JSON.parse(document.documentElement.dataset.shelf!).positions[1] as number);
const saves = (page: Page) =>
  page.evaluate(
    () =>
      (JSON.parse(document.documentElement.dataset.reads!) as [string][]).filter(
        ([name]) => name === 'save',
      ).length,
  );

test.describe('도구 막대 부르기', () => {
  for (const [name, call] of [
    ['위쪽 가장자리', (page: Page) => page.mouse.move(480, 7)],
    ['본문 오른쪽 클릭', (page: Page) => page.mouse.click(480, 400, { button: 'right' })],
    ['Enter', (page: Page) => page.keyboard.press('Enter')],
  ] as const) {
    test(`막대가 나와도 본문은 움직이지 않는다: ${name}`, async ({ page }) => {
      await openBook(page, 'short');
      for (let i = 0; i < 2; i += 1) await page.keyboard.press('PageDown');
      await page.mouse.move(480, 300);
      const [before, start] = [await layout(page), await top(page)];
      await expect(bar(page)).toHaveCount(0);

      await call(page);
      await expect(bar(page)).toBeVisible();
      expect(await layout(page)).toEqual(before);
      expect(await saves(page), '쪽을 넘긴 두 번만 저장한다').toBe(2);

      await page.keyboard.press('Escape');
      await expect(bar(page)).toHaveCount(0);
      expect(await layout(page)).toEqual(before);
      expect(await top(page)).toBe(start);
    });
  }

  test('가운데 클릭이나 가장자리 바로 아래로는 나오지 않는다', async ({ page }) => {
    await openBook(page, 'short');
    await page.mouse.click(480, 360);
    await page.mouse.move(480, 9);
    // 나오기 시작했으면 이미 그려질 만큼 기다린다.
    await page.waitForTimeout(300);
    await expect(bar(page)).toHaveCount(0);
  });

  test('글을 고른 채 오른쪽 클릭하면 막대 대신 웹뷰의 메뉴가 뜬다', async ({ page }) => {
    await openBook(page, 'short');
    const prevented = () =>
      page.evaluate(() => {
        const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
        document.querySelector('[data-p="1"]')!.dispatchEvent(event);
        return event.defaultPrevented;
      });
    await page.evaluate(() =>
      getSelection()!.selectAllChildren(document.querySelector('[data-p="1"]')!),
    );
    expect(await prevented()).toBe(false);
    await expect(bar(page)).toHaveCount(0);

    await page.evaluate(() => getSelection()!.removeAllRanges());
    expect(await prevented()).toBe(true);
    await expect(bar(page)).toBeVisible();
  });

  test('한글을 조합하는 중의 Enter와 Esc는 쓰지 않는다', async ({ page }) => {
    await openBook(page, 'short');
    const compose = (key: string) =>
      page.evaluate((key) => {
        const init = { key, isComposing: true, bubbles: true };
        document.body.dispatchEvent(new KeyboardEvent('keydown', init));
      }, key);
    await compose('Enter');
    await page.waitForTimeout(100);
    await expect(bar(page)).toHaveCount(0);
    await page.keyboard.press('Enter');
    await compose('Escape');
    await page.waitForTimeout(300);
    await expect(bar(page)).toBeVisible();
  });
});

test.describe('도구 막대 숨기기', () => {
  /** 사라지는 움직임이 끝날 만큼 실제로 기다린 뒤에 본다. */
  const stays = async (page: Page, why: string) => {
    await page.waitForTimeout(300);
    await expect(bar(page), why).toBeVisible();
  };

  test('포인터가 막대 밖에서 3초 멈추면 숨고, 움직이면 다시 잰다', async ({ page }) => {
    await page.clock.install();
    await openBook(page, 'short');
    await page.mouse.move(480, 4);
    await expect(bar(page)).toBeVisible();
    await page.mouse.move(480, 300);
    await page.clock.runFor(2500);
    await page.mouse.move(480, 320);
    await page.clock.runFor(2500);
    await stays(page, '움직인 뒤 2.5초');
    await page.clock.runFor(1000);
    await expect(bar(page)).toHaveCount(0);
  });

  test('포인터나 키보드 초점이 막대 안에 있으면 숨지 않는다', async ({ page }) => {
    await page.clock.install();
    await openBook(page, 'short');
    await page.mouse.move(480, 4);
    await expect(bar(page)).toBeVisible();
    await page.clock.runFor(60_000);
    await stays(page, '포인터');

    await page.keyboard.press('Enter');
    await expect(button(page, '서재')).toBeFocused();
    await page.mouse.move(480, 400);
    await page.clock.runFor(60_000);
    await stays(page, '초점');

    // 초점이 막대를 나가면 그때부터 잰다.
    await page.keyboard.press('Tab');
    await page.clock.runFor(4000);
    await expect(bar(page)).toHaveCount(0);
  });

  test('패널이 열려 있으면 숨지 않는다', async ({ page }) => {
    await page.clock.install();
    await openBook(page, 'short');
    await page.keyboard.press('Control+t');
    await page.mouse.move(700, 400);
    await page.clock.runFor(60_000);
    await stays(page, '패널');
  });

  for (const [name, key, panel] of [
    ['목차', 'Control+t', '달빛 정류장'],
    ['설정', 'Control+,', '보기 설정'],
  ]) {
    test(`Esc는 ${name}, 막대 순으로 하나씩 닫고, 초점은 본문으로 간다`, async ({ page }) => {
      await openBook(page, 'short');
      await page.keyboard.press('Enter');
      await button(page, name).focus();
      await page.keyboard.press('Enter');
      const side = page.getByRole('complementary', { name: panel });
      await expect(side).toBeVisible();

      await page.keyboard.press('Escape');
      await expect(side).toHaveCount(0);
      await expect(button(page, name)).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(bar(page)).toHaveCount(0);
      await expect(page.locator('main')).toBeFocused();

      // 같은 단축키로 열고 닫는다.
      await page.keyboard.press(key);
      await expect(side).toBeVisible();
      await page.keyboard.press(key);
      await expect(side).toHaveCount(0);
    });
  }

  test('막대에서 Enter는 본문의 키가 아니라 초점이 있는 단추를 누른다', async ({ page }) => {
    await openBook(page, 'short');
    await page.keyboard.press('Enter');
    await expect(button(page, '서재')).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(button(page, '설정')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('complementary', { name: '보기 설정' })).toBeVisible();
  });
});

test('색인이 끝나기 전에도 진행률은 보이고, 장 이름과 목차는 끝나면 나온다', async ({ page }) => {
  const { segments, size } = mockBook('short');
  const byte = segments[1].paragraphs[4].b;
  const percent = Math.round((byte / size) * 100);
  await openBook(page, `short&indexing&at=${byte}`);
  await expect.poll(() => progress(page)).toBe(`준비 중 · ${percent}%`);

  await page.keyboard.press('Control+t');
  await expect(drawer(page)).toContainText('목차를 만드는 중입니다.');
  await expect(bar(page)).toContainText('달빛 정류장 · 준비 중');
  // 장으로 갈 수 없는 동안에는 그대로 있고 오류를 띄우지 않는다.
  const start = await top(page);
  for (const key of ['Control+PageDown', 'Home']) await page.keyboard.press(key);
  expect(await top(page)).toBe(start);
  await expect(page.locator('dialog')).toHaveCount(0);

  await send(page, 'book-event', { type: 'index_ready', toc_kind: 'chapters' });
  await expect(current(page)).toHaveText('제2화 2번째 정류장');
  await expect(drawer(page)).toContainText('장 3개 · 자동으로 찾음');
  await expect(bar(page)).toContainText('달빛 정류장 · 제2화 2번째 정류장');
  expect(await progress(page)).toBe(`제2화 2번째 정류장 · ${percent}%`);
  expect(await top(page), '보던 글은 그대로다').toBe(start);
});

test('색인을 만들지 못하면 목차는 그렇다고 알리고 진행률만 보인다', async ({ page }) => {
  await openBook(page, 'short&indexing');
  await page.keyboard.press('Control+t');
  await send(page, 'book-event', { type: 'job_failed', code: 'io' });
  await expect(drawer(page)).toContainText('목차를 만들지 못했습니다.');
  await expect.poll(() => progress(page)).toBe('0%');
});

test('쪽을 넘기면 진행률이 저장한 위치를 따라간다', async ({ page }) => {
  await openBook(page, 'short');
  for (let i = 0; i < 6; i += 1) {
    await page.keyboard.press('PageDown');
    await expect.poll(() => saves(page)).toBe(i + 1);
    const percent = Math.round(((await savedByte(page)) / mockBook('short').size) * 100);
    await expect.poll(() => progress(page)).toMatch(new RegExp(` · ${percent}%$`));
  }
});

for (const mode of ['page', 'scroll'] as const) {
  test(`목차로 두 번 옮긴 뒤 원래 자리로 차례로 돌아온다. 그사이 다시 배치해도 같다: ${mode}`, async ({
    page,
  }) => {
    await openBook(page, 'short', { 'reader.mode': mode });
    for (let i = 0; i < 2; i += 1) await page.keyboard.press('PageDown');
    if (mode === 'scroll') await expect.poll(() => saves(page)).toBeGreaterThan(0);
    const starts = [await savedByte(page)];
    const texts = [await top(page)];
    await page.keyboard.press('Control+t');
    await expect(button(page, '원래 자리로')).toHaveCount(0);

    await row(page, /^제3화/).click();
    await expect.poll(() => top(page)).toContain('제3화');
    await expect(current(page)).toHaveText('제3화 3번째 정류장');
    // 넘긴 것은 쌓지 않고, 떠날 때의 자리로 돌아온다.
    await page.locator('main').focus();
    await page.keyboard.press('PageDown');
    if (mode === 'scroll') await page.waitForTimeout(300);
    starts.push(await savedByte(page));
    await row(page, /^제2화/).click();
    await expect.poll(() => top(page)).toContain('제2화');

    await page.setViewportSize({ width: 1200, height: 640 });
    await send(page, 'change-settings', { 'typo.size': 26 });
    await button(page, '원래 자리로').click();
    await expect.poll(() => savedByte(page)).toBe(starts[1]);
    await page.keyboard.press('Alt+ArrowLeft');
    await expect.poll(() => savedByte(page)).toBe(starts[0]);
    await expect(button(page, '원래 자리로')).toHaveCount(0);
    await expect.poll(() => page.locator('main').innerText()).toContain(texts[0].trim());

    // 원래 크기로 되돌리면 처음 본 화면이다.
    await page.keyboard.press('Control+t');
    await page.setViewportSize({ width: 960, height: 720 });
    await send(page, 'change-settings', { 'typo.size': 19 });
    await expect.poll(() => top(page)).toBe(texts[0]);
    // 더 돌아갈 곳이 없으면 그대로다.
    await page.keyboard.press('Alt+ArrowLeft');
    expect(await savedByte(page)).toBe(starts[0]);
  });

  test(`장과 책의 처음과 끝, 앞뒤 장으로 가고 돌아갈 곳은 쌓지 않는다: ${mode}`, async ({
    page,
  }) => {
    const { toc, segments, size } = mockBook('short');
    await openBook(page, `short&at=${segments[1].paragraphs[5].b}`, { 'reader.mode': mode });
    const shown = () => page.locator(mode === 'page' ? '.view' : '.scroller');
    /** 마지막 글자가 화면 안에 있는지. */
    const showsEnd = (chapter: number) => {
      const { start, paragraphs } = segments[chapter];
      const last = shown().locator(`[data-seg="${start}"] [data-p="${paragraphs.length - 1}"]`);
      return last.evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        const rect = [...range.getClientRects()].at(-1)!;
        const box = element.closest('.view, .scroller')!.getBoundingClientRect();
        return rect.bottom <= box.bottom + 1 && rect.top >= box.top && rect.right <= box.right + 1;
      });
    };
    const startsAt = async (chapter: number) => {
      await expect.poll(() => savedByte(page)).toBe(toc.items[chapter].byte);
      await expect.poll(() => top(page)).toContain(`제${chapter + 1}화`);
    };

    await page.keyboard.press('Home');
    await startsAt(1);
    await page.keyboard.press('Control+PageDown');
    await startsAt(2);
    await page.keyboard.press('Control+PageDown');
    await startsAt(2);
    await page.keyboard.press('Control+PageUp');
    await startsAt(1);
    await page.keyboard.press('End');
    await expect.poll(() => showsEnd(1)).toBe(true);
    // 끝으로 가도 읽는 자리는 화면의 첫 글자다. 아직 이 장이고 마지막 글자보다 앞이다.
    await expect.poll(() => progress(page)).toMatch(/^제2화/);
    expect(await savedByte(page)).toBeLessThan(toc.items[2].byte - 100);
    await page.keyboard.press('Control+End');
    await expect.poll(() => showsEnd(2)).toBe(true);
    expect(await savedByte(page)).toBeLessThan(size);
    await page.keyboard.press('Control+Home');
    await startsAt(0);

    await page.keyboard.press('Enter');
    await expect(button(page, '원래 자리로')).toHaveCount(0);
  });
}

test('다음 장을 빠르게 이어 눌러도 누른 만큼 간다', async ({ page }) => {
  await openBook(page, 'many');
  await page.evaluate(() => {
    for (let i = 0; i < 5; i += 1) {
      const init = { key: 'PageDown', ctrlKey: true, bubbles: true };
      document.body.dispatchEvent(new KeyboardEvent('keydown', init));
    }
  });
  await expect.poll(() => top(page)).toContain('제6화');
});

test('장이 5,000개여도 읽는 장이 보이게 열리고, Tab 한 번에 목록을 지난다', async ({ page }) => {
  const { toc } = mockBook('many');
  await openBook(page, `many&at=${toc.items[3210].byte}`);
  await page.keyboard.press('Control+t');
  const now = rowOf(page, /^제3211화.*읽는 중$/);
  await expect(now).toBeFocused();
  await expect(now).toBeInViewport({ ratio: 1 });
  await expect(drawer(page)).toContainText('장 5,000개 · 자동으로 찾음');

  await page.keyboard.press('ArrowDown');
  await expect(rowOf(page, /^제3212화/)).toBeFocused();
  await page.keyboard.press('End');
  await expect(rowOf(page, /^제5000화/)).toBeFocused();
  await expect(rowOf(page, /^제5000화/)).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Home');
  await expect(rowOf(page, /^제1화/)).toBeInViewport({ ratio: 1 });

  // 목록을 나가면 목록의 다음 줄이 아니라 본문이다. 다시 들어오면 있던 줄이다.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Shift+Tab');
  await expect(drawer(page).getByRole('tab', { name: '목차' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(rowOf(page, /^제2화/)).toBeFocused();
  await page.keyboard.press('Tab');
  expect(await page.evaluate(() => document.activeElement!.closest('aside'))).toBeNull();

  await rowOf(page, /^제2화/).focus();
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
    const now = rowOf(page, new RegExp(`^제${chapter + 1}화.*읽는 중$`));
    await expect(now).toBeFocused();
    await expect(now).toBeInViewport({ ratio: 1 });
  }
});

test('장을 찾지 못한 책은 글자 수로 나눈 부분을 보인다', async ({ page }) => {
  await openBook(page, 'parts');
  await expect.poll(() => progress(page)).toBe('1부분 · 0%');
  await page.keyboard.press('Control+t');
  await expect(drawer(page)).toContainText('부분 3개 · 글자 수로 나눔');
  await row(page, '2부분').click();
  await expect.poll(() => progress(page)).toMatch(/^2부분 · \d+%$/);
});

test('넓은 창에서는 본문이 비키고, 작은 창에서는 서랍이 본문을 덮는다', async ({ page }) => {
  await openBook(page, 'short');
  const columns = async () => {
    const view = (await page.locator('.view').boundingBox())!;
    const side = (await page.locator('aside').boundingBox())!;
    return { view, side };
  };
  await page.keyboard.press('Control+t');
  let { view, side } = await columns();
  expect(view.x).toBeGreaterThanOrEqual(side.x + side.width);
  await page.keyboard.press('Control+,');
  ({ view, side } = await columns());
  expect(view.x + view.width).toBeLessThanOrEqual(side.x);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');

  await page.setViewportSize({ width: 800, height: 600 });
  await expect.poll(async () => (await layout(page)).slice(2, 4)).toEqual([704, 452]);
  const before = await layout(page);
  await page.keyboard.press('Control+t');
  const covering = page.getByRole('dialog', { name: '달빛 정류장' });
  await expect(covering).toBeVisible();
  expect(await layout(page)).toEqual(before);
  // 덮인 막대와 본문으로는 초점이 가지 않는다.
  for (let i = 0; i < 5; i += 1) {
    await page.keyboard.press('Tab');
    const place = await page.evaluate(
      () => document.activeElement!.closest('main, [role="toolbar"]')?.tagName,
    );
    expect(place, `Tab ${i + 1}번`).toBeUndefined();
  }
  // 고르면 서랍과 막대가 닫히고 바로 읽는다.
  await covering.getByRole('button', { name: /^제2화/ }).click();
  await expect(covering).toHaveCount(0);
  await expect(bar(page)).toHaveCount(0);
  await expect.poll(() => top(page)).toContain('제2화');
  await page.keyboard.press('Alt+ArrowLeft');
  await expect.poll(() => savedByte(page)).toBe(0);
});

for (const scale of [100, 200]) {
  test(`아주 긴 장 이름이 넘치지 않고 진행률이 보인다: 최소 창, 글자 ${scale}%`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 800, height: 600 });
    const { toc } = mockBook('names');
    await openBook(page, `names&at=${toc.items[1].byte}`);
    await page.evaluate((scale) => (document.documentElement.style.fontSize = `${scale}%`), scale);
    await page.keyboard.press('Enter');

    const percent = page.locator('main > p span').last();
    await expect(percent).toHaveText(/^\d+%$/);
    await expect(percent).toBeInViewport({ ratio: 1 });
    for (const name of ['서재', '목차', '설정']) {
      await expect(button(page, name)).toBeInViewport({ ratio: 1 });
    }
    const [line, text] = await Promise.all([
      page.locator('main > p').boundingBox(),
      page.locator('.view').boundingBox(),
    ]);
    expect(line!.y, '진행 정보가 본문을 가리지 않는다').toBeGreaterThanOrEqual(
      text!.y + text!.height,
    );
    expect((await bar(page).boundingBox())!.width).toBe(800);
    const title = page.locator('.title span').first();
    expect(await title.evaluate((each) => each.scrollWidth - each.clientWidth)).toBe(0);

    await button(page, '목차').click();
    const over = await page.locator('aside .content').evaluate((content) => ({
      across: content.scrollWidth - content.clientWidth,
      cut: [...content.querySelectorAll('button span')].filter(
        (each) => each.scrollWidth > each.clientWidth,
      ).length,
    }));
    expect(over).toEqual({ across: 0, cut: 0 });
  });
}

const leftWork = {
  type: 'left_work',
  work: 1,
  work_title: '정류장에서 막차를 기다리는 사람들의 긴 이야기 모음',
  title: '달빛 정류장(두 번째로 옮겨 적은 사본)',
  book: 1,
  kept_in: 2,
  kept_in_title: '밤의 이야기',
};
for (const [name, event, scale, margin] of [
  ['한 줄', { type: 'identity', kind: 'new_edition', book: 1, saved_byte: null }, 100, 'normal'],
  [
    '한 줄, 좁은 여백',
    { type: 'identity', kind: 'new_edition', book: 1, saved_byte: null },
    100,
    'narrow',
  ],
  ['긴 글, 글자 200%', leftWork, 200, 'normal'],
] as const) {
  test(`토스트가 본문의 줄을 가리지 않는다: ${name}`, async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 600 });
    await openBook(page, `short&at=${mockBook('short').segments[1].paragraphs[3].b}`, {
      'typo.margin': margin,
    });
    await page.evaluate((scale) => (document.documentElement.style.fontSize = `${scale}%`), scale);
    const before = await layout(page);
    const start = await top(page);
    await send(page, 'book-event', event);

    const toast = page.locator('main [role="status"] > div');
    await expect(toast).toBeVisible();
    const gap = async () => {
      const [text, box] = await Promise.all([
        page.locator('.view').boundingBox(),
        toast.boundingBox(),
      ]);
      return box!.y - (text!.y + text!.height);
    };
    await expect.poll(gap).toBeGreaterThanOrEqual(0);
    expect(await top(page), '보던 글은 그대로다').toBe(start);
    // 여백에 들어가는 토스트는 쪽을 다시 나누지 않는다.
    if (scale === 100) expect(await layout(page)).toEqual(before);

    await toast.getByRole('button', { name: '닫기' }).click();
    await expect.poll(() => layout(page)).toEqual(before);
  });
}

test.describe('첫 실행 안내', () => {
  const guide = (page: Page) => page.getByRole('dialog', { name: /오른쪽 클릭도 됩니다/ });

  test('처음 책을 열 때만 나오고, 다시 켜면 나오지 않는다', async ({ page }) => {
    await openBook(page, 'short&guide');
    await expect(guide(page)).toBeVisible();
    await expect(button(page, '알겠습니다')).toBeFocused();
    // 안내가 떠 있어도 바로 읽을 수 있다.
    const start = await top(page);
    await page.keyboard.press('PageDown');
    await expect.poll(() => top(page)).not.toBe(start);
    await expect.poll(() => saves(page)).toBe(1);

    await page.keyboard.press('Enter');
    await expect(guide(page)).toHaveCount(0);
    await expect(page.locator('main')).toBeFocused();
    await expect(bar(page)).toHaveCount(0);

    await openBook(page, 'short&guide');
    await expect(page.locator('main > p')).toBeVisible();
    await page.waitForTimeout(300);
    await expect(guide(page)).toHaveCount(0);
  });

  test('막대를 부르거나 Esc를 눌러도 닫힌다', async ({ page }) => {
    await openBook(page, 'short&guide');
    await expect(guide(page)).toBeVisible();
    await page.mouse.move(480, 4);
    await expect(bar(page)).toBeVisible();
    await expect(guide(page)).toHaveCount(0);

    await page.evaluate(() => sessionStorage.clear());
    await openBook(page, 'short&guide');
    await expect(guide(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(guide(page)).toHaveCount(0);
  });
});

test('움직임을 줄이면 막대와 서랍이 바로 나온다', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openBook(page, 'short');
  const running = () =>
    page.evaluate(async () => {
      const init = { key: 't', code: 'KeyT', ctrlKey: true, bubbles: true };
      document.body.dispatchEvent(new KeyboardEvent('keydown', init));
      await new Promise((resolve) => requestAnimationFrame(resolve));
      return document
        .getAnimations()
        .filter(({ effect }) => Number(effect!.getComputedTiming().duration) > 0).length;
    });
  expect(await running()).toBe(0);
  await expect(drawer(page)).toBeVisible();

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await openBook(page, 'short');
  expect(await running(), '줄이지 않으면 움직인다').toBeGreaterThan(0);
});
