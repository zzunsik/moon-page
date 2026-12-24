// 북마크(#39).
import type { Page } from '@playwright/test';
import { mockBook } from '../../src/lib/ipc/mock/reader';
import type { Settings } from '../../src/lib/ipc/types/Settings';
import { resizeWindow, scaledTest } from './scaled';
import { expect, test } from './screens';

// 추적이 동작마다 화면을 떠내면 보이지 않는 장 5,000개까지 모두 배치한다. 0.04초에 여는 목차가 17초 걸린다(#176).
const trace = { mode: 'retain-on-failure', snapshots: false } as const;
test.use({ trace });
scaledTest.use({ trace });
// 서랍이 본문을 덮지 않고 비키는 너비다.
test.use({ viewport: { width: 1280, height: 720 } });

async function openBook(page: Page, query: string, settings: Partial<Settings> = {}) {
  const saved = encodeURIComponent(JSON.stringify(settings));
  await page.goto(`/app.html?book=${query}&settings=${saved}`);
  await expect(page.locator('[data-seg]').first()).toBeAttached();
  await page.evaluate(() => document.fonts.ready);
}

/** 스크롤 모드에서 다음 조각까지 붙은 때. 붙이는 동안 누른 키는 자리를 옮기지 못할 수 있다. */
const attached = (page: Page) => expect(page.locator('.scroller [data-seg]').nth(1)).toBeAttached();

/** 글이 놓이는 곳의 높이. 창 크기를 바꾸면 조금 뒤에 따라 바뀐다. */
const bodyHeight = (page: Page) =>
  page.locator('.scroller, .view').evaluate((body) => body.clientHeight);

const mark = (page: Page) =>
  page.getByRole('toolbar').getByRole('button', { name: '북마크', exact: true });
const drawer = (page: Page) => page.locator('aside');
const rows = (page: Page) => drawer(page).locator('.go');
const removes = (page: Page) => drawer(page).locator('.remove');
const tab = (page: Page, name: string) => drawer(page).getByRole('tab', { name, exact: true });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
type Shelf = { positions: Record<number, number>; bookmarks: Record<number, number[]> };
const shelf = (page: Page) =>
  page.evaluate(() => JSON.parse(document.documentElement.dataset.shelf!) as Shelf);
const saved = async (page: Page, book = 1) => (await shelf(page)).bookmarks[book] ?? [];
const savedByte = async (page: Page) => (await shelf(page)).positions[1];
const send = (page: Page, name: string, detail: unknown) =>
  page.evaluate(([name, detail]) => dispatchEvent(new CustomEvent(name as string, { detail })), [
    name,
    detail,
  ] as const);
const lit = (page: Page, on: boolean) =>
  expect(mark(page)).toHaveAttribute('aria-pressed', String(on));

const { segments, toc, size } = mockBook('short');

for (const mode of ['page', 'scroll'] as const) {
  test(`화면 맨 위의 글자에 넣고, 다시 누르면 지운다: ${mode}`, async ({ page }) => {
    await openBook(page, 'short', { 'reader.mode': mode });
    await page.keyboard.press('Control+b');
    await lit(page, true);
    expect(await saved(page), '책의 첫 글자').toEqual([0]);

    for (let i = 0; i < 2; i += 1) await page.keyboard.press('PageDown');
    await expect.poll(() => savedByte(page)).toBeGreaterThan(0);
    await lit(page, false);
    if (mode === 'scroll') await page.waitForTimeout(300);
    const here = await savedByte(page);
    await mark(page).click();
    await lit(page, true);
    expect(await saved(page)).toEqual([0, here]);

    await mark(page).click();
    await lit(page, false);
    expect(await saved(page)).toEqual([0]);
  });

  test(`글자 크기, 창, 모드를 바꿔도 북마크한 글이 보이면 켜져 있다: ${mode}`, async ({ page }) => {
    await openBook(page, 'short', { 'reader.mode': mode });
    // 포인터가 막대 위에 있는 동안은 막대가 숨지 않는다.
    await page.mouse.move(640, 1);
    await expect(mark(page)).toBeVisible();
    for (let i = 0; i < 3; i += 1) {
      // 다음 조각은 끝에 가까워져야 붙는다. 붙기 전에는 한 화면을 다 내려가지 못한다.
      if (mode === 'scroll' && i === 2) await attached(page);
      await page.keyboard.press('PageDown');
    }
    await page.waitForTimeout(300);
    await page.keyboard.press('Control+b');
    await lit(page, true);
    const [byte] = await saved(page);

    await send(page, 'change-settings', { 'typo.size': 30 });
    const height = await bodyHeight(page);
    await page.setViewportSize({ width: 1300, height: 640 });
    // 다시 배치되기 전에 쪽을 넘기면, 작아진 창에 맞추며 북마크한 글이 넘긴 쪽에 들어온다.
    await expect.poll(() => bodyHeight(page)).toBe(height - 80);
    await lit(page, true);
    await page.keyboard.press('Control+m');
    await expect(page.locator(mode === 'page' ? '.scroller' : '.view')).toBeVisible();
    if (mode === 'page') await attached(page);
    await lit(page, true);
    await page.keyboard.press('PageDown');
    await lit(page, false);
    await page.keyboard.press('PageUp');
    await lit(page, true);
    expect(await saved(page)).toEqual([byte]);
  });
}

test('쪽 가운데의 북마크도 켜지고, 옆 쪽의 것은 켜지지 않는다', async ({ page }) => {
  await openBook(page, 'short');
  await page.keyboard.press('PageDown');
  await expect.poll(() => savedByte(page)).toBeGreaterThan(0);
  const next = await savedByte(page);
  const inside = segments[0].paragraphs.filter(({ b }) => b < next - 200).at(-1)!;
  await openBook(page, `short&marks=${inside.b},${next}`);
  await page.keyboard.press('Enter');
  await lit(page, true);
  // 처음 쪽의 것을 지우면 다음 쪽의 것은 보이지 않는다.
  await mark(page).click();
  await lit(page, false);
  expect(await saved(page)).toEqual([next]);
  await page.keyboard.press('Escape');
  await page.keyboard.press('PageDown');
  await page.keyboard.press('Enter');
  await lit(page, true);
});

test('같은 쪽에 둘이 있으면 앞의 것부터 하나씩 지운다', async ({ page }) => {
  const [first, second] = [segments[0].paragraphs[1].b, segments[0].paragraphs[3].b];
  await openBook(page, `short&marks=${second},${first}`);
  await page.keyboard.press('Control+b');
  await expect.poll(() => saved(page)).toEqual([second]);
  await lit(page, true);
  await page.keyboard.press('Control+b');
  await expect.poll(() => saved(page)).toEqual([]);
  await lit(page, false);
});

test('마지막 쪽에도 넣고, 저장이 늦어도 누른 만큼 켜고 끈다', async ({ page }) => {
  await openBook(page, 'short&mark_ms=80');
  await page.keyboard.press('Control+End');
  await expect.poll(() => savedByte(page)).toBeGreaterThan(segments[2].start);
  await expect.poll(() => savedByte(page)).toBeLessThan(size);
  const last = await savedByte(page);
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('Control+b');
  await page.waitForTimeout(600);
  await lit(page, true);
  expect(await saved(page)).toEqual([last]);
  await page.keyboard.press('Control+b');
  await page.keyboard.press('Control+b');
  await page.waitForTimeout(400);
  expect(await saved(page)).toEqual([last]);
});

test('저장이 끝나기 전에 쪽을 넘기거나 서재로 나가도 누른 자리에 남는다', async ({ page }) => {
  await openBook(page, 'short&mark_ms=200');
  await page.keyboard.press('Control+b');
  await page.keyboard.press('PageDown');
  await expect.poll(() => saved(page)).toEqual([0]);
  await lit(page, false);
  const here = await savedByte(page);
  await page.keyboard.press('Control+b');
  await page.keyboard.press('Control+w');
  await expect(page.getByText('버전 9.8.7')).toBeVisible();
  await expect.poll(() => saved(page)).toEqual([0, here]);

  await send(page, 'app-event', { type: 'open_requested', book: 1 });
  await expect(page.locator('.view')).toBeVisible();
  await page.keyboard.press('Control+Shift+B');
  await expect(rows(page)).toHaveCount(2);
});

test('창을 닫으면 넣던 북마크까지 저장한 뒤에 답한다', async ({ page }) => {
  await openBook(page, 'short&mark_ms=1000');
  await page.keyboard.press('Control+b');
  await send(page, 'app-event', { type: 'close_requested' });
  const answered = () =>
    page.evaluate(() => document.documentElement.dataset.reads!.includes('close_ready'));
  await expect.poll(answered, { intervals: [50] }).toBe(true);
  expect(await saved(page)).toEqual([0]);
});

test('넣지 못하면 알리고, 다시 시도하면 넣는다', async ({ page }) => {
  await openBook(page, 'short&bookmark_add=io');
  await page.keyboard.press('Control+b');
  await page.getByRole('button', { name: '다시 시도' }).click();
  await expect.poll(() => saved(page)).toEqual([0]);
  await lit(page, true);
});

test('목록에서 고르면 그 자리로 가고, 원래 자리로 돌아온다', async ({ page }) => {
  const [near, far] = [segments[0].paragraphs[2].b, segments[2].paragraphs[4].b];
  await openBook(page, `short&marks=${near},${far}`);
  await page.keyboard.press('Control+Shift+b');
  await expect(tab(page, '북마크 2')).toHaveAttribute('aria-selected', 'true');
  await expect(rows(page).nth(1)).toContainText('제3화 3번째 정류장');
  const snippet = segments[2].paragraphs[4].t.slice(0, 20);
  await expect(rows(page).nth(1)).toContainText(snippet);

  // 이미 보이는 곳이면 쌓지 않는다.
  await rows(page).nth(0).click();
  await expect.poll(() => savedByte(page)).toBe(near);
  await expect(button(page, '원래 자리로')).toHaveCount(0);

  await rows(page).nth(1).click();
  await expect.poll(() => savedByte(page)).toBe(far);
  await lit(page, true);
  await expect(drawer(page), '옆에 붙은 서랍은 열어 둔다').toBeVisible();
  await button(page, '원래 자리로').click();
  await expect.poll(() => savedByte(page)).toBe(near);
  await expect(button(page, '원래 자리로')).toHaveCount(0);
});

test('작은 창에서 고르면 서랍과 막대가 닫히고 바로 읽는다', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 600 });
  await openBook(page, `short&marks=${segments[1].start}`);
  await page.keyboard.press('Control+Shift+b');
  await expect(rows(page).first()).toBeFocused();
  // 본문이 가려진 동안에는 넣거나 지우지 않는다.
  await page.keyboard.press('Control+b');
  await page.keyboard.press('Enter');
  await expect(drawer(page)).toHaveCount(0);
  await expect(page.getByRole('toolbar')).toHaveCount(0);
  await expect(page.locator('main')).toBeFocused();
  await expect.poll(() => savedByte(page)).toBe(segments[1].start);
  expect(await saved(page)).toEqual([segments[1].start]);
});

test('작은 창보다 넓어도 서랍이 본문을 덮는 창에서는 고르면 닫힌다', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 700 });
  await openBook(page, `short&marks=${segments[1].start}`);
  await page.keyboard.press('Control+Shift+b');
  await expect(rows(page).first()).toBeFocused();
  // 본문이 가려진 동안에는 넣거나 지우지 않는다.
  await page.keyboard.press('Control+b');
  await page.keyboard.press('Enter');
  await expect(drawer(page)).toHaveCount(0);
  await expect(page.getByRole('toolbar')).toHaveCount(0);
  await expect(page.locator('main')).toBeFocused();
  await expect.poll(() => savedByte(page)).toBe(segments[1].start);
  expect(await saved(page)).toEqual([segments[1].start]);
});

test('단축키로 탭을 오가고, 같은 단축키로 닫는다', async ({ page }) => {
  await openBook(page, 'short');
  await page.keyboard.press('Control+Shift+b');
  await expect(drawer(page)).toContainText('북마크가 없습니다.');
  await page.keyboard.press('Control+t');
  await expect(tab(page, '목차')).toHaveAttribute('aria-selected', 'true');
  await expect(drawer(page)).toContainText('장 3개');
  await tab(page, '목차').focus();
  await page.keyboard.press('ArrowRight');
  await expect(tab(page, '검색')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(tab(page, '북마크 0')).toBeFocused();
  await expect(tab(page, '북마크 0')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Control+Shift+b');
  await expect(drawer(page)).toHaveCount(0);
});

test('목록은 키보드로 옮기고 지운다. 지우면 다음 줄에 초점이 간다', async ({ page }) => {
  const bytes = [1, 3, 5].map((para) => segments[1].paragraphs[para].b);
  await openBook(page, `short&marks=${bytes.join()}`);
  await page.keyboard.press('Control+Shift+b');
  await expect(rows(page).first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(rows(page).nth(1)).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(removes(page).nth(1)).toBeFocused();
  await expect(removes(page).nth(1)).toHaveAccessibleName(/^북마크 지우기: ./);

  await page.keyboard.press('Enter');
  await expect(rows(page)).toHaveCount(2);
  expect(await saved(page)).toEqual([bytes[0], bytes[2]]);
  await expect(removes(page).nth(1)).toBeFocused();
  await page.waitForTimeout(600);
  await page.keyboard.press('Space');
  await expect(removes(page).first()).toBeFocused();
  await page.waitForTimeout(600);
  await page.keyboard.press('Space');
  await expect(tab(page, '북마크 0')).toBeFocused();
  expect(await saved(page)).toEqual([]);
});

test.describe('한 번 누르면 하나만 지운다', () => {
  test.use({ hasTouch: true });
  const bytes = [1, 3, 5, 7, 9].map((para) => segments[1].paragraphs[para].b);

  // 가끔 실패하는 까닭을 아직 모른다. 누른 것이 어떻게 왔는지 실패 기록에 남긴다(#121).
  test.afterEach(async ({ page }, testInfo) => {
    if (testInfo.status === testInfo.expectedStatus) return;
    const events = await page.evaluate(() => document.documentElement.dataset.pointer);
    await testInfo.attach('포인터 이벤트', { body: events ?? '없음', contentType: 'text/plain' });
  });

  /** 북마크 다섯을 두고 연 뒤 시계를 멈춘다. 맥이 바빠도 누른 간격이 달라지지 않는다. */
  async function openList(page: Page, query = '') {
    await page.clock.install();
    await openBook(page, `short&marks=${bytes.join()}${query}`);
    await page.keyboard.press('Control+Shift+b');
    await expect(rows(page)).toHaveCount(5);
    await removes(page).first().focus();
    await page.evaluate(() => {
      const { dataset } = document.documentElement;
      dataset.clicks = '0';
      const count = () => (dataset.clicks = String(Number(dataset.clicks) + 1));
      addEventListener('click', count, true);
      dataset.pointer = '';
      for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'click']) {
        const record = (event: Event) =>
          (dataset.pointer += `${type} detail=${(event as UIEvent).detail}\n`);
        addEventListener(type, record, true);
      }
    });
    // 서랍이 다 들어온 뒤의 자리를 잰다. 들어오는 움직임은 멈춘 시계를 따르지 않는다.
    await page.evaluate(() => Promise.all(document.getAnimations().map((each) => each.finished)));
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
    const box = (await removes(page).first().boundingBox())!;
    return [box.x + box.width / 2, box.y + box.height / 2] as const;
  }

  /** 두 번 누르기로 보지 않을 만큼 쉰다. 웹뷰가 탭을 세는 시간은 멈춘 시계를 따르지 않는다. */
  async function rest(page: Page) {
    await page.waitForTimeout(550);
    await page.clock.runFor(550);
  }

  const clicks = (page: Page) =>
    page.evaluate(() => Number(document.documentElement.dataset.clicks));

  const ways: Record<string, (page: Page, x: number, y: number) => Promise<void>> = {
    마우스: (page, x, y) => page.mouse.click(x, y),
    터치: async (page, x, y) => {
      // 탭의 click은 tap이 끝난 뒤에 오기도 한다. 그 전에 시계를 돌리면 누른 때가 달라진다.
      const before = await clicks(page);
      await page.touchscreen.tap(x, y);
      await expect.poll(() => clicks(page), { intervals: [10] }).toBe(before + 1);
    },
    Enter: (page) => page.keyboard.press('Enter'),
    Space: (page) => page.keyboard.press('Space'),
  };

  for (const [name, press] of Object.entries(ways)) {
    test(`이어서 눌러도 하나고, 쉬었다 누르면 다음 것을 지운다: ${name}`, async ({ page }) => {
      const at = await openList(page);
      await press(page, ...at);
      for (const pause of [80, 150, 250, 250]) {
        await page.clock.runFor(pause);
        await press(page, ...at);
      }
      await expect(rows(page)).toHaveCount(4);
      expect(await saved(page)).toEqual(bytes.slice(1));
      for (const left of [3, 2]) {
        await rest(page);
        await press(page, ...at);
        await expect(rows(page)).toHaveCount(left);
      }
      expect(await saved(page)).toEqual(bytes.slice(3));
    });

    test(`저장이 늦어 줄이 막 올라왔을 때 누른 것은 듣지 않는다: ${name}`, async ({ page }) => {
      const at = await openList(page, '&mark_ms=1000');
      await press(page, ...at);
      await page.clock.runFor(900);
      await press(page, ...at);
      await page.clock.runFor(150);
      await expect(rows(page)).toHaveCount(4);
      await page.clock.runFor(400);
      await press(page, ...at);
      await page.clock.runFor(3000);
      expect(await saved(page)).toEqual(bytes.slice(1));
      await rest(page);
      await press(page, ...at);
      await page.clock.runFor(1100);
      expect(await saved(page)).toEqual(bytes.slice(2));
    });
  }

  for (const key of ['Enter', 'Space']) {
    test(`누르고 있어도 하나만 지운다: ${key}`, async ({ page }) => {
      await openList(page, '&mark_ms=300');
      for (let i = 0; i < 40; i += 1) {
        await page.keyboard.down(key);
        await page.clock.runFor(i === 0 ? 500 : 33);
      }
      await page.keyboard.up(key);
      await page.clock.runFor(1000);
      expect(await saved(page)).toEqual(bytes.slice(1));
      await page.keyboard.press(key);
      await page.clock.runFor(1000);
      expect(await saved(page)).toEqual(bytes.slice(2));
    });
  }

  test('줄이 바뀌기 전부터 누르고 있던 Space는 다음 줄을 지우지 않는다', async ({ page }) => {
    await openList(page, '&mark_ms=300');
    await page.keyboard.press('Space');
    await page.clock.runFor(200);
    for (let i = 0; i < 40; i += 1) {
      await page.keyboard.down('Space');
      await page.clock.runFor(33);
    }
    await page.keyboard.up('Space');
    await page.clock.runFor(1000);
    expect(await saved(page)).toEqual(bytes.slice(1));
  });

  for (const [name, down, up] of [
    ['마우스', (page: Page) => page.mouse.down(), (page: Page) => page.mouse.up()],
    [
      'Space',
      (page: Page) => page.keyboard.down('Space'),
      (page: Page) => page.keyboard.up('Space'),
    ],
  ] as const) {
    test(`줄이 바뀐 지 얼마 안 돼 누르기 시작했으면 늦게 떼어도 듣지 않는다: ${name}`, async ({
      page,
    }) => {
      const at = await openList(page);
      await page.mouse.move(...at);
      const press = async (held: number) => {
        await down(page);
        await page.clock.runFor(held);
        await up(page);
      };
      await press(0);
      await expect(rows(page)).toHaveCount(4);
      await page.clock.runFor(300);
      await press(400);
      // 지웠다면 목록이 바뀔 때까지 기다린다.
      await page.clock.runFor(100);
      expect(await saved(page)).toEqual(bytes.slice(1));

      await rest(page);
      await press(400);
      await expect(rows(page)).toHaveCount(3);
      expect(await saved(page)).toEqual(bytes.slice(2));
    });
  }

  test('두 번 누르는 시간을 길게 정한 PC에서도 두 번 누르기는 하나만 지운다', async ({ page }) => {
    const [x, y] = await openList(page);
    await page.mouse.click(x, y);
    await page.clock.runFor(800);
    await page.mouse.down({ clickCount: 2 });
    await page.mouse.up({ clickCount: 2 });
    await expect(rows(page)).toHaveCount(4);
    expect(await saved(page)).toEqual(bytes.slice(1));
  });

  test('아래까지 스크롤한 목록에서 위의 줄이 내려와도 하나만 지운다', async ({ page }) => {
    await page.setViewportSize({ width: 960, height: 300 });
    await openList(page);
    await page.keyboard.press('End');
    const box = (await removes(page).last().boundingBox())!;
    const at = [box.x + box.width / 2, box.y + box.height / 2] as const;
    await page.mouse.click(...at);
    await page.clock.runFor(150);
    await page.mouse.click(...at);
    await expect(rows(page)).toHaveCount(4);
    expect(await saved(page)).toEqual(bytes.slice(0, 4));
  });

  test('막대의 단추에서 Enter를 누르고 있으면 한 번만 바뀐다', async ({ page }) => {
    await openBook(page, 'short');
    await page.keyboard.press('Enter');
    await mark(page).focus();
    for (let i = 0; i < 20; i += 1) await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
    await lit(page, true);
    expect(await saved(page)).toEqual([0]);
    await page.keyboard.press('Enter');
    await lit(page, false);
    expect(await saved(page)).toEqual([]);
  });
});

for (const mode of ['page', 'scroll'] as const) {
  test.describe(`저장을 기다리는 동안 쪽을 넘김: ${mode}`, () => {
    const [first, second] = [segments[0].paragraphs[1].b, segments[0].paragraphs[3].b];
    for (const [name, marks, presses, left] of [
      ['넣고 지움', [], 2, []],
      ['넣고 지우고 넣음', [], 3, [0]],
      ['보이던 둘을 지움', [first, second], 2, []],
      ['보이던 둘을 지우고 넣음', [first, second], 3, [0]],
      ['맨 위의 것을 지우고 넣음', [0], 2, [0]],
    ] as const) {
      test(`누른 쪽에서 누른 만큼 바뀐다: ${name}`, async ({ page }) => {
        await openBook(page, `short&mark_ms=100${marks.length ? `&marks=${marks.join()}` : ''}`, {
          'reader.mode': mode,
        });
        await page.keyboard.press('Enter');
        await lit(page, marks.length > 0);
        await page.keyboard.press('Escape');
        for (let i = 0; i < presses; i += 1) await page.keyboard.press('Control+b');
        await page.keyboard.press('PageDown');
        // 북마크를 다 보낸 뒤에 답한다.
        await send(page, 'app-event', { type: 'close_requested' });
        await expect
          .poll(() => page.evaluate(() => document.documentElement.dataset.reads))
          .toContain('close_ready');
        expect(await saved(page)).toEqual(left);
      });
    }
  });
}

test('목록을 받지 못했어도 하나를 넣으면 저장된 것까지 책에 나오는 차례로 보인다', async ({
  page,
}) => {
  const bytes = [2, 4].map((para) => segments[1].paragraphs[para].b);
  await openBook(page, `short&bookmark_list=io&marks=${bytes.join()}`);
  await page.getByRole('dialog').getByRole('button', { name: '닫기' }).click();
  await page.keyboard.press('Control+b');
  await lit(page, true);
  await page.keyboard.press('Control+Shift+b');
  await expect(tab(page, '북마크 3')).toBeVisible();
  await expect(rows(page).nth(0)).toContainText('제1화 1번째 정류장');
  await expect(rows(page).nth(2)).toContainText(segments[1].paragraphs[4].t.slice(0, 20));
});

test('앞자리에 나중에 넣은 북마크는 목록에서 앞에 온다', async ({ page }) => {
  await openBook(page, 'short');
  await page.keyboard.press('Control+End');
  await expect.poll(() => savedByte(page)).toBeGreaterThan(segments[2].start);
  await page.keyboard.press('Control+b');
  await lit(page, true);
  await page.keyboard.press('Control+Home');
  await expect.poll(() => savedByte(page)).toBe(0);
  await lit(page, false);
  await page.keyboard.press('Control+b');
  await lit(page, true);
  await page.keyboard.press('Control+Shift+b');
  await expect(rows(page).locator('small')).toHaveText([/^제1화/, /^제3화/]);
});

test('북마크가 1,000개여도 바로 열리고 읽는 자리의 것이 보인다', async ({ page }) => {
  const { segments, toc } = mockBook('many');
  const bytes = segments.slice(0, 1000).map(({ start }) => start);
  await openBook(page, `many&marks=${bytes.join()}&at=${toc.items[700].byte}`);
  await page.keyboard.press('Control+Shift+b');
  await expect(tab(page, '북마크 1,000')).toBeVisible();
  await expect(rows(page).nth(700)).toBeFocused();
  await expect(rows(page).nth(700)).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('End');
  await expect(rows(page).nth(999)).toBeFocused();
  await expect(rows(page).nth(999)).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Enter');
  await expect.poll(() => savedByte(page)).toBe(bytes[999]);
  await lit(page, true);
});

test('색인 전에는 장 이름 자리에 준비 중이 보인다', async ({ page }) => {
  await openBook(page, `short&indexing&marks=${segments[1].paragraphs[2].b}`);
  await page.keyboard.press('Control+Shift+b');
  await expect(rows(page).first()).toContainText('준비 중');
  await rows(page).first().click();
  await expect.poll(() => savedByte(page)).toBe(segments[1].paragraphs[2].b);
  await send(page, 'book-event', { type: 'index_ready', toc_kind: 'chapters' });
  await expect(rows(page).first()).toContainText('제2화 2번째 정류장');
});

test('확인이 끝나지 않은 책에 넣은 것은 합친 책으로 따라가고, 같은 바이트는 하나다', async ({
  page,
}) => {
  await openBook(page, 'short&unconfirmed&marks=0');
  await page.keyboard.press('PageDown');
  await page.keyboard.press('Control+b');
  await lit(page, true);
  const mine = await saved(page);
  expect(mine).toHaveLength(2);
  await page.keyboard.press('Control+Shift+b');

  await send(page, 'book-event', {
    type: 'identity',
    kind: 'merged',
    book: 9,
    saved_byte: await savedByte(page),
  });
  await expect(rows(page)).toHaveCount(2);
  expect(await saved(page, 9)).toEqual(mine);
  await page.locator('main').focus();
  await page.keyboard.press('Control+b');
  await expect.poll(() => saved(page, 9), '합친 뒤에는 그 책의 것을 지운다').toEqual([0]);
});

test('잘못 고른 책에 넣은 것은 그 책에 남는다', async ({ page }) => {
  await page.goto('/app.html?book=short&choose&unconfirmed');
  await button(page, '이어 읽기').click();
  await expect(page.locator('[data-seg]').first()).toBeAttached();
  await page.keyboard.press('Control+b');
  await lit(page, true);
  const [byte] = await saved(page, 7);
  await send(page, 'book-event', { type: 'identity', kind: 'merged', book: 9, saved_byte: byte });
  await lit(page, false);
  expect([await saved(page, 7), await saved(page, 9)]).toEqual([[byte], []]);
});

for (const [name, event, action, target] of [
  ['새 판의 처음부터', { kind: 'new_edition', book: 1, saved_byte: null }, '처음부터', 0],
  [
    '합친 책의 읽던 곳으로',
    { kind: 'merged', book: 1, saved_byte: segments[2].paragraphs[3].b },
    '읽던 곳으로',
    segments[2].paragraphs[3].b,
  ],
] as const) {
  test(`토스트로 옮겨도 원래 자리로 돌아올 수 있다: ${name}`, async ({ page }) => {
    const start = segments[1].paragraphs[5].b;
    await openBook(page, `short&at=${start}`);
    await send(page, 'book-event', { type: 'identity', ...event });
    await button(page, action).click();
    await expect.poll(() => savedByte(page)).toBe(target);
    await page.keyboard.press('Alt+ArrowLeft');
    await expect.poll(() => savedByte(page)).toBe(start);
  });
}

test.describe('멀리 옮기기', () => {
  test('저장이 늦어도 마지막으로 본 쪽으로 돌아온다', async ({ page }) => {
    await openBook(page, 'short&save_ms=250');
    await page.keyboard.press('Control+t');
    await page.locator('main').focus();
    for (let i = 0; i < 2; i += 1) await page.keyboard.press('PageDown');
    const seen = await page.locator('.clip:not(.hidden) article').getAttribute('style');
    await drawer(page)
      .getByRole('button', { name: /^제3화/ })
      .click();
    await expect.poll(() => savedByte(page)).toBe(toc.items[2].byte);
    await button(page, '원래 자리로').click();
    await expect.poll(() => savedByte(page)).toBeLessThan(segments[0].end);
    await expect(page.locator('.clip:not(.hidden) article')).toHaveAttribute('style', seen!);
  });

  test('이미 보이는 장을 고르면 돌아갈 곳을 쌓지 않는다', async ({ page }) => {
    await openBook(page, 'short');
    await page.keyboard.press('Control+t');
    await drawer(page)
      .getByRole('button', { name: /^제1화/ })
      .click();
    await expect.poll(() => savedByte(page)).toBe(0);
    await page.waitForTimeout(200);
    await expect(button(page, '원래 자리로')).toHaveCount(0);
  });
});

test.describe('마우스로 쓴 뒤의 초점', () => {
  test('막대의 단추를 마우스로 눌러 남은 초점은 막대를 붙잡지 않는다', async ({ page }) => {
    await page.clock.install();
    await openBook(page, 'short');
    await page.mouse.move(480, 4);
    await mark(page).click();
    await expect(mark(page)).toBeFocused();
    await page.mouse.move(480, 400);
    await page.clock.runFor(3500);
    await expect(page.getByRole('toolbar')).toHaveCount(0);
  });

  test('서랍을 닫거나 장을 고르면 본문에 초점이 가고 키로 넘어간다', async ({ page }) => {
    await openBook(page, 'short');
    await page.mouse.move(480, 4);
    await button(page, '목차').click();
    await drawer(page).getByRole('button', { name: '닫기' }).click();
    await expect(drawer(page)).toHaveCount(0);
    await expect(page.locator('main')).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => savedByte(page)).toBeGreaterThan(0);

    await button(page, '목차').click();
    await drawer(page)
      .getByRole('button', { name: /^제2화/ })
      .click();
    await expect.poll(() => savedByte(page)).toBe(toc.items[1].byte);
    await expect(page.locator('main')).toBeFocused();
    await page.keyboard.press('Space');
    await expect.poll(() => savedByte(page)).toBeGreaterThan(toc.items[1].byte);
  });

  test('키보드로 닫거나 고르면 연 단추와 목록에 초점이 있다', async ({ page }) => {
    await openBook(page, 'short');
    await page.keyboard.press('Enter');
    await button(page, '목차').focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect.poll(() => savedByte(page)).toBe(toc.items[1].byte);
    await expect(drawer(page).getByRole('button', { name: /^제2화/ })).toBeFocused();
    await drawer(page).getByRole('button', { name: '닫기' }).focus();
    await page.keyboard.press('Enter');
    await expect(button(page, '목차')).toBeFocused();
  });
});

test.describe('북마크 목록을 연 채 크기가 바뀜', () => {
  const { segments } = mockBook('many');
  const bytes = segments.slice(0, 1000).map(({ start }) => start);
  const held = (page: Page) => drawer(page).locator('.go[tabindex="0"]');

  /** 북마크 1,000개 가운데 701번째를 읽는 자리로 두고 연다. */
  async function openMany(page: Page) {
    await openBook(page, `many&marks=${bytes.join()}&at=${bytes[700]}`);
    await page.keyboard.press('Control+Shift+b');
    await expect(rows(page).nth(700)).toBeFocused();
    // 서랍이 들어오는 동안 누르면 Playwright가 단추를 보이려고 목록을 스크롤한다.
    await page.evaluate(() => Promise.all(document.getAnimations().map((each) => each.finished)));
  }

  async function change(page: Page, size: string, height: number) {
    await page.setViewportSize({ width: 960, height });
    await page.evaluate(async (size) => {
      document.documentElement.style.fontSize = size;
      for (let i = 0; i < 6; i++) await new Promise((done) => requestAnimationFrame(done));
    }, size);
  }

  /** 읽는 자리의 북마크가 목록의 가운데에서 벗어난 px. */
  const off = (page: Page) =>
    held(page).evaluate((element) => {
      const row = element.getBoundingClientRect();
      const box = element.closest('.content')!.getBoundingClientRect();
      return Math.round(Math.abs(row.top + row.height / 2 - box.top - box.height / 2));
    });

  const sizes = [
    ['200%', 600],
    ['90%', 1000],
    ['100%', 720],
  ] as const;

  test('읽는 자리의 북마크가 가운데에 남고 서랍이 창 안에 있다', async ({ page }) => {
    await openMany(page);
    for (const [size, height] of sizes) {
      await change(page, size, height);
      await expect.poll(() => off(page), `${size} ${height}`).toBeLessThanOrEqual(1);
      await expect(rows(page).nth(700)).toBeFocused();
      const bottom = await drawer(page).evaluate((e) => e.getBoundingClientRect().bottom);
      expect(Math.round(bottom)).toBe(height);
    }
  });

  test('목차 탭과 오간 뒤에도 읽는 자리의 것이 가운데에 남는다', async ({ page }) => {
    await openMany(page);
    await page.keyboard.press('Control+t');
    await expect(drawer(page).locator('[aria-current="true"]')).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Control+Shift+b');
    await expect(rows(page).nth(700)).toBeInViewport({ ratio: 1 });
    for (const [size, height] of sizes) {
      await change(page, size, height);
      await expect.poll(() => off(page), `${size} ${height}`).toBeLessThanOrEqual(1);
    }
  });

  test('목록을 내리거나 다른 줄로 옮긴 뒤에는 되돌리지 않는다', async ({ page }) => {
    await openMany(page);
    await page.mouse.move(180, 400);
    await page.mouse.wheel(0, -100_000);
    await expect(rows(page).first()).toBeInViewport({ ratio: 1 });
    await change(page, '120%', 720);
    await expect(rows(page).first()).toBeInViewport({ ratio: 1 });

    await openMany(page);
    await page.keyboard.press('Home');
    await expect(rows(page).first()).toBeFocused();
    await change(page, '120%', 720);
    await expect(rows(page).first()).toBeInViewport({ ratio: 1 });
  });

  test('연 채로 하나를 지우면 보던 자리에 남고, 크기가 바뀌어도 되돌리지 않는다', async ({
    page,
  }) => {
    await openMany(page);
    const top = () =>
      drawer(page)
        .locator('.content')
        .evaluate((e) => Math.round(e.scrollTop));
    const before = await top();

    await removes(page).nth(702).click();
    await expect(rows(page)).toHaveCount(999);
    expect(await top()).toBe(before);

    await drawer(page)
      .locator('.content')
      .evaluate((e) => (e.scrollTop = 0));
    await change(page, '120%', 720);
    await expect(rows(page).first()).toBeInViewport({ ratio: 1 });
  });

  for (const scale of [1.25, 1.5]) {
    scaledTest.describe(`화면 배율 ${scale * 100}%`, () => {
      scaledTest.use({ scale });

      scaledTest('목록이 짧아져도 마지막 북마크가 보인다', async ({ page }) => {
        await openBook(page, `many&marks=${bytes.join()}&at=${bytes[999]}`);
        await page.keyboard.press('Control+Shift+b');
        await expect(rows(page).nth(999)).toBeFocused();

        for (const [size, width, height] of [
          ['200%', 960, 720],
          ['100%', 1900, 1400],
          ['100%', 960, 713],
        ] as const) {
          await page.evaluate((size) => (document.documentElement.style.fontSize = size), size);
          await resizeWindow(page, width, height);
          await expect(rows(page).nth(999), `${size} ${height}`).toBeInViewport({ ratio: 0.9 });
        }
      });
    });
  }
});
