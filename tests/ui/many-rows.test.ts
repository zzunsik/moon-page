// 줄이 수천 개인 화면이 느려지지 않는지 본다(#185). 시간은 러너마다 달라, 동작 하나에 든 일을 센다.
import type { Browser, Page } from '@playwright/test';
import { mockBook } from '../../src/lib/ipc/mock/reader';
import { costOf, type Cost } from './cost';
import { expect, test } from './screens';

// 추적이 화면을 떠내면 그리지 않은 줄까지 모두 배치한다(many-chapters.test.ts).
test.use({
  trace: { mode: 'retain-on-failure', snapshots: false },
  viewport: { width: 1280, height: 720 },
});

/**
 * 줄을 옮기거나 스크롤하는 동작의 상한. 지금은 배치 0~4번, 스타일은 많아야 340개다. 줄마다 일을 하면
 * 수백 번, 수천 개가 된다.
 */
const small = { layouts: 20, restyled: 1000 };

/** 든 일이 상한보다 적은지 본다. 어느 동작에서 무엇이 넘었는지 한 번에 보이게 모아서 견준다. */
function expectWithin(name: string, cost: Cost, limit: Partial<Cost>) {
  // 어느 동작이든 스타일은 다시 계산한다. 0이면 재지 못한 것이다.
  expect(cost.restyled, `${name}: 잰 값이 없다`).toBeGreaterThan(0);
  const over = Object.entries(limit).filter(([kind, most]) => cost[kind as keyof Cost] >= most);
  expect(over, `${name}: 상한을 넘었다. 잰 값 ${JSON.stringify(cost)}`).toEqual([]);
}

/** 키를 차례로 누르며 하나하나가 `small`보다 적은 일을 하는지 본다. */
async function pressEach(browser: Browser, page: Page, keys: string[]) {
  for (const key of keys) {
    const cost = await costOf(browser, page, () => page.keyboard.press(key));
    expectWithin(key, cost, small);
  }
}

/**
 * 화면이 준비되기를 기다리는 시간. CPU를 24배 늦추면 검색 결과가 8.5초 뒤에 나와 기본값 5초를 넘는다(#185).
 * 기다리는 동안 시험이 끝나지 않게 시험의 제한도 `slowTest`로 늘린다.
 */
const ready = { timeout: 30_000 };
const slowTest = 60_000;

async function openBook(page: Page, query: string) {
  await page.goto(`/app.html?book=${query}`);
  await expect(page.locator('[data-seg]').first()).toBeAttached();
  await page.evaluate(() => document.fonts.ready);
}

/** 장이 5,000개인 책을 제4501화에서 연다. */
const openMany = (page: Page) => openBook(page, `many&at=${mockBook('many').toc.items[4500].byte}`);
const currentRow = (page: Page) => page.locator('aside button[aria-current="true"]');

// 목차는 줄을 모두 만들고 화면 근처만 그린다. 여는 동작의 지금 값은 배치 2~5번, 객체 5,378개다. 줄을 모두
// 그리면 객체가 20,105개가 된다. 스타일은 견주지 않는다. 목차의 글꼴이 여는 중에 오면 모든 줄을 다시 계산해,
// 같은 코드에서 10,531개가 되기도 하고 30,158개가 되기도 한다.
const wholeList = { layouts: 20 };

test('장이 5,000개인 목차를 열고 화살표, End, Home으로 옮길 때 줄마다 일하지 않는다', async ({
  browser,
  page,
}) => {
  await openMany(page);
  const opened = await costOf(browser, page, () => page.keyboard.press('Control+t'));
  await expect(currentRow(page)).toBeFocused();
  await expect(page.locator('aside li')).toHaveCount(5000);
  expectWithin('열기', opened, { ...wholeList, objects: 10_000 });

  await pressEach(browser, page, ['ArrowDown', 'PageDown', 'End', 'Home', 'Control+PageDown']);
});

test('장이 5,000개인 목차를 Tab으로 나갔다 들어올 때 줄마다 배치하지 않는다', async ({
  browser,
  page,
}) => {
  await openMany(page);
  await page.keyboard.press('Control+t');
  await expect(currentRow(page)).toBeFocused();

  // 줄을 모두 한 번에 그린다(#175). 고치기 전에는 남은 500줄마다 배치했다.
  const out = await costOf(browser, page, () => page.keyboard.press('Tab'));
  expectWithin('Tab', out, wholeList);
  await expect(currentRow(page)).not.toBeFocused();
  const back = await costOf(browser, page, () => page.keyboard.press('Shift+Tab'));
  expectWithin('Shift+Tab', back, small);
  await expect(currentRow(page)).toBeFocused();
});

test('검색 결과가 10,000개여도 화면 근처의 줄만 만들고, 옮길 때 줄마다 일하지 않는다', async ({
  browser,
  page,
}) => {
  test.setTimeout(slowTest);
  await openBook(page, 'full');
  await page.keyboard.press('Control+f');
  await page.getByRole('textbox', { name: '찾을 말' }).fill('이');
  const rows = page.locator('aside li');
  const found = await costOf(browser, page, async () => {
    await page.keyboard.press('Enter');
    await expect(page.getByText(/개를 찾았습니다\.$/)).toBeVisible(ready);
  });
  await expect(rows.first()).toHaveAttribute('aria-setsize', '10000');
  expectWithin('찾기', found, small);

  // F3은 다음 결과로 간다. Control+t와 Control+f는 목차에 다녀온다.
  for (const keys of [
    ['ArrowDown', 'End'],
    ['ArrowUp', 'Home'],
    ['Tab', 'Shift+Tab'],
    ['F3', 'Control+t', 'Control+f'],
  ]) {
    await pressEach(browser, page, keys);
    expect(await rows.count(), `${keys.join(', ')} 뒤에 만든 줄`).toBeLessThan(100);
  }
});

test('책이 1,000권인 서재를 열고 스크롤하고 Tab으로 옮길 때 책마다 일하지 않는다', async ({
  browser,
  page,
}) => {
  test.setTimeout(slowTest);
  const cells = page.locator('main li');
  // 여는 동작의 지금 값은 배치 8~9번, 스타일 455개다.
  const opened = await costOf(browser, page, async () => {
    await page.goto('/app.html?library=1000&varied&settings={"library.sort":"added"}');
    await expect(page.getByText('1,000권')).toBeVisible(ready);
    await page.evaluate(() => document.fonts.ready);
  });
  expectWithin('열기', opened, { layouts: 40, restyled: 2000 });
  await expect(cells.first()).toHaveAttribute('aria-setsize', '1000');

  for (const [name, y] of [
    ['한 화면 아래로', 720],
    ['끝으로', 1_000_000],
    ['처음으로', 0],
  ] as const) {
    const moved = await costOf(browser, page, () => page.evaluate((y) => scrollTo(0, y), y));
    expectWithin(name, moved, small);
    expect(await cells.count(), `${name} 간 뒤에 만든 칸`).toBeLessThan(100);
  }
  await pressEach(browser, page, [...Array<string>(12).fill('Tab'), 'Shift+Tab']);
  expect(await cells.count(), 'Tab으로 옮긴 뒤에 만든 칸').toBeLessThan(100);
});

test('묶음 50개로 나눈 1,000권의 서재를 열고 옮겨 다닐 때 책마다 일하지 않는다', async ({
  browser,
  page,
}) => {
  test.setTimeout(slowTest);
  const cells = page.locator('main li');
  const opened = await costOf(browser, page, async () => {
    await page.goto('/app.html?library=1000&varied&group_count=50');
    await expect(page.getByText('1,000권')).toBeVisible(ready);
    await page.evaluate(() => document.fonts.ready);
  });
  // 묶음 한 칸에 작은 표지가 네 장이라 책만 있을 때보다 요소가 많다. 책마다 일하면 수만 개가 된다.
  expectWithin('열기', opened, { layouts: 40, restyled: 5000 });
  // 묶음 50개와, 열 권에 한 권씩 밖에 둔 100권.
  await expect(cells.first()).toHaveAttribute('aria-setsize', '150');

  await page.locator('[data-entry="group-1"] .open').focus();
  await pressEach(browser, page, ['ArrowRight', 'ArrowDown', 'End', 'ArrowUp', 'Home']);
  await expect(page.locator('li :focus')).toHaveCount(1);
  const entered = await costOf(browser, page, () => page.keyboard.press('Enter'));
  expectWithin('들어가기', entered, { layouts: 40, restyled: 2000 });
  const left = await costOf(browser, page, () => page.keyboard.press('Backspace'));
  expectWithin('나오기', left, { layouts: 40, restyled: 5000 });
});

test('폴더 1,000개로 나눈 1,000권의 서재를 열고 들어갈 때 폴더마다 일하지 않는다', async ({
  browser,
  page,
}) => {
  test.setTimeout(slowTest);
  const cells = page.locator('main li');
  const opened = await costOf(browser, page, async () => {
    await page.goto('/app.html?library=1000&varied&folder_count=1000');
    await expect(page.getByText('폴더 · 1000권').first()).toBeVisible(ready);
    await page.evaluate(() => document.fonts.ready);
  });
  expectWithin('열기', opened, { layouts: 40, restyled: 5000 });
  await page.locator('[data-entry="group-1"] .open').focus();
  const entered = await costOf(browser, page, () => page.keyboard.press('Enter'));
  expectWithin('들어가기', entered, { layouts: 40, restyled: 5000 });
  await expect(cells.first()).toHaveAttribute('aria-setsize', '1000');
  await pressEach(browser, page, ['ArrowRight', 'ArrowDown', 'End', 'ArrowUp', 'Home']);
  expect(await cells.count(), '만든 칸').toBeLessThan(100);
  const left = await costOf(browser, page, () => page.keyboard.press('Backspace'));
  expectWithin('나오기', left, { layouts: 40, restyled: 5000 });
});
