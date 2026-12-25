// 검색(#40)과 2단·시트·넘김 애니메이션(#31)을 함께 쓸 때.
import type { Page } from '@playwright/test';
import { lastSaved, openBook, plain, press, shows, spot, visible } from './reading';
import { expect, test } from './screens';

const field = (page: Page) => page.getByRole('textbox', { name: '찾을 말' });
const rows = (page: Page) => page.locator('aside li button');
const notice = (page: Page) => page.locator('.notice');

/** 찾은 뒤 서랍을 닫는다. 서랍이 열려 있으면 1단이다. */
async function find(page: Page, query: string) {
  await page.keyboard.press('Control+f');
  await field(page).fill(query);
  await page.keyboard.press('Enter');
  await expect(rows(page).first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(field(page)).toHaveCount(0);
}

/** 강조한 글, 글자가 놓인 단의 수, 편 쪽에 다 보이는지. */
const highlighted = (page: Page) =>
  page.evaluate(() => {
    const view = document.querySelector('.view')!.getBoundingClientRect();
    const article = document.querySelector('.clip:not(.hidden) article')!;
    const { columnCount, columnGap } = getComputedStyle(article);
    const step = (view.width + parseFloat(columnGap)) / Number(columnCount);
    return ([...(CSS.highlights.get('found') ?? [])] as Range[]).map((range) => {
      const rects = [...range.getClientRects()].filter(({ width }) => width > 1);
      const columns = rects.map(({ left }) => Math.floor((left - view.left + 5) / step));
      return {
        text: range.toString(),
        columns: new Set(columns).size,
        shown:
          article.contains(range.startContainer) &&
          rects.length > 0 &&
          rects.every(({ left, right }) => left >= view.left - 1 && right <= view.right + 1),
      };
    });
  });
const still = (page: Page) =>
  expect.poll(() => page.evaluate(() => document.getAnimations().length)).toBe(0);
const once = (text: string, columns = 1) => [{ text, columns, shown: true }];
const columnsOf = async (page: Page) => (await visible(page)).columns;

test.use({ viewport: { width: 1700, height: 720 } });

for (const animated of [false, true]) {
  test(`2단에서 결과를 차례로 옮겨 다니면 모두 화면 안에서 강조된다: 애니메이션 ${animated}`, async ({
    page,
  }) => {
    await openBook(page, 'short', { 'reader.turn_animation': animated });
    await find(page, '붉은 실');
    const count = plain('short').split('붉은실').length - 1;
    const spots = new Set<string>();
    for (let i = 1; i <= count; i += 1) {
      await page.keyboard.press('F3');
      await expect(notice(page)).toHaveText(`결과 ${count}개 가운데 ${i}번째`);
      await expect.poll(() => highlighted(page), { message: `${i}번째` }).toEqual(once('붉은 실'));
      expect(await columnsOf(page)).toBe(2);
      spots.add(await spot(page));
    }
    expect(spots.size, '여러 쪽을 지났다').toBeGreaterThan(2);
  });
}

test('두 단에 걸친 말도 양쪽을 모두 강조한다', async ({ page }) => {
  await openBook(page, 'short');
  // 왼쪽 단의 마지막 줄이 문단 가운데서 끝나는 쪽을 찾아, 그 경계를 가로지르는 말을 고른다.
  let query: string | null = null;
  for (let i = 0; i < 6 && !query; i += 1) {
    if (i > 0) await press(page, 'PageDown');
    query = await page.evaluate(() => {
      const view = document.querySelector('.view')!.getBoundingClientRect();
      const middle = (view.left + view.right) / 2;
      const range = document.createRange();
      const sideOf = (node: Text, i: number) => {
        range.setStart(node, i);
        range.setEnd(node, i + 1);
        const { left, right } = range.getBoundingClientRect();
        if (right < view.left || left > view.right) return null;
        return left < middle ? 'left' : 'right';
      };
      for (const { firstChild } of document.querySelectorAll('.clip:not(.hidden) p[data-p]')) {
        const node = firstChild as Text;
        for (let i = 8; i < node.length - 8; i += 1) {
          if (sideOf(node, i - 1) === 'left' && sideOf(node, i) === 'right') {
            return node.data.slice(i - 6, i + 6).trim();
          }
        }
      }
      return null;
    });
  }
  expect(query, '두 단에 걸친 문단이 있다').not.toBeNull();

  const here = await spot(page);
  await find(page, query!);
  await expect.poll(() => spot(page), { message: '서랍을 닫으면 같은 쪽이다' }).toBe(here);
  await page.keyboard.press('F3');
  // 같은 글이 여러 곳에 있을 수 있어 걸친 곳이 나올 때까지 옮긴다.
  await expect
    .poll(async () => {
      const found = await highlighted(page);
      if (found[0]?.columns !== 2) await page.keyboard.press('F3');
      return found;
    })
    .toEqual(once(query!, 2));
  expect((await visible(page)).cut).toBe('');
});

for (const key of ['Control+,', 'Control+t']) {
  test(`고른 결과는 패널로 1단이 되어도 보이고, 닫으면 같은 쪽으로 돌아온다: ${key}`, async ({
    page,
  }) => {
    test.slow();
    await openBook(page, 'short');
    await find(page, '붉은 실');
    let [moved, stayed] = [0, 0];
    for (let i = 0; i < 8; i += 1) {
      const before = await spot(page);
      await page.keyboard.press('F3');
      await expect(notice(page)).toContainText(` ${i + 1}번째`);
      await expect.poll(() => highlighted(page)).toEqual(once('붉은 실'));
      const here = await spot(page);
      if (here === before) stayed += 1;
      else moved += 1;
      const at = await lastSaved(page);
      await page.keyboard.press(key);
      await expect.poll(() => columnsOf(page)).toBe(1);
      await expect
        .poll(() => highlighted(page), { message: `${i + 1}번째, 1단` })
        .toEqual(once('붉은 실'));
      await page.keyboard.press('Escape');
      await expect.poll(() => columnsOf(page)).toBe(2);
      expect(await spot(page)).toBe(here);
      expect(await highlighted(page)).toEqual(once('붉은 실'));
      expect(await lastSaved(page), '넘기지 않았으면 저장한 곳도 그대로다').toEqual(at);
    }
    // 화면을 옮긴 결과와 이미 보이던 결과를 모두 지났다.
    expect(moved).toBeGreaterThan(0);
    expect(stayed).toBeGreaterThan(0);
  });
}

test('패널이 본문을 덮는 창에서 결과를 고르면 서랍이 닫히고 강조가 보인다', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 720 });
  await openBook(page, 'short', { 'reader.columns': '2' });
  await page.keyboard.press('Control+f');
  await expect(page.locator('main')).toHaveAttribute('inert');
  await field(page).fill('붉은 실');
  await page.keyboard.press('Enter');
  await rows(page).last().click();
  await expect(page.locator('.side')).toHaveCount(0);
  await expect(page.locator('main')).toBeFocused();
  await expect.poll(() => columnsOf(page)).toBe(2);
  await expect.poll(() => highlighted(page)).toEqual(once('붉은 실'));
});

for (const key of ['F3', 'Shift+F3']) {
  for (const wait of [0, 40, 100]) {
    test(`쪽이 밀리는 중에 결과를 골라도 그 결과에 머문다: ${wait}ms 뒤 ${key}`, async ({
      page,
    }) => {
      await openBook(page, 'short', { 'reader.turn_animation': true });
      await find(page, '붉은 실');
      await press(page, 'PageDown', 2);
      await still(page);
      const moving = await page.evaluate(
        async ({ wait, shiftKey }) => {
          const press = (init: KeyboardEventInit) =>
            document
              .querySelector('main')!
              .dispatchEvent(
                new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true }),
              );
          const sliding = () => document.querySelector('.view')!.getAnimations({ subtree: true });
          press({ key: 'PageDown', code: 'PageDown' });
          while (sliding().length === 0) await new Promise((resolve) => setTimeout(resolve));
          // 시간을 재어 기다리면 부하가 클 때 다 밀린 뒤에 누르게 된다. 그만큼 밀린 데서 세우고 누른다(#176).
          const slides = sliding();
          for (const slide of slides) {
            slide.pause();
            slide.currentTime = wait;
          }
          const moving = sliding().length;
          press({ key: 'F3', code: 'F3', shiftKey });
          for (const slide of slides) if (slide.playState === 'paused') slide.play();
          return moving;
        },
        { wait, shiftKey: key !== 'F3' },
      );
      expect(moving).toBeGreaterThan(0);
      await expect.poll(() => highlighted(page)).toEqual(once('붉은 실'));
      await still(page);
      await page.waitForTimeout(200);
      expect(await highlighted(page)).toEqual(once('붉은 실'));
      expect((await visible(page)).cut).toBe('');
      expect(await shows(page, (await lastSaved(page))!)).toBe(true);
    });
  }
}

test('결과로 옮긴 바로 뒤에 굴린 휠은 그 쪽에서부터 넘긴다', async ({ page }) => {
  await openBook(page, 'short');
  await find(page, '붉은 실');
  await page.keyboard.press('Shift+F3');
  await expect.poll(() => highlighted(page)).toEqual(once('붉은 실'));
  const found = await spot(page);
  await page.mouse.move(800, 400);
  await page.mouse.wheel(0, -100);
  await expect.poll(() => spot(page)).not.toBe(found);
  await page.mouse.wheel(0, 100);
  await expect.poll(() => spot(page)).toBe(found);
  expect(await highlighted(page)).toEqual(once('붉은 실'));
});
