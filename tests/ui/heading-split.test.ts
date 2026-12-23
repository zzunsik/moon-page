// 처음 연 책은 조각 하나에 장이 여럿이라 제목이 쪽 중간에 온다. 그 제목이 두 쪽으로 갈라지지 않는지 본다(#128).
import type { Page } from '@playwright/test';
import type { Settings } from '../../src/lib/ipc/types/Settings';
import { openBook, plain, press, spot, visible } from './reading';
import { expect, test } from './screens';

/** 지금 조각의 제목 수와, 글자가 두 단 이상에 놓인 제목의 수. */
const headings = (page: Page) =>
  page.locator('.clip:not(.hidden) h2').evaluateAll((all) => {
    const range = document.createRange();
    const split = all.filter((heading) => {
      range.selectNodeContents(heading);
      const rects = [...range.getClientRects()].filter(({ width }) => width > 0);
      // 한 단에서는 줄이 아래로만 간다. 위로 올라가면 다음 단이다.
      return rects.some(({ bottom }, i) => i > 0 && bottom <= rects[i - 1].top);
    });
    return { all: all.length, split: split.length };
  });

for (const [shape, count] of [
  ['fresh', 5],
  ['fresh_short', 200],
  ['fresh_many', 474],
] as const) {
  for (const columns of ['1', '2'] as const) {
    test(`처음 연 책의 제목이 갈라지지 않는다: ${shape}, ${columns}단`, async ({ page }) => {
      const seen: Record<string, unknown> = {};
      const expected: Record<string, unknown> = {};
      await openBook(page, `${shape}&indexing`, { 'reader.columns': columns });
      for (const [width, height] of [
        [960, 720],
        [1084, 811],
        [1284, 861],
        [1484, 961],
      ]) {
        await page.setViewportSize({ width, height });
        // 창에 맞춰 다시 배치한 뒤에 센다.
        await expect
          .poll(() => page.locator('.view').evaluate((view) => view.clientHeight))
          .toBe(height - 72 - 76);
        seen[`${width}×${height}`] = await headings(page);
        expected[`${width}×${height}`] = { all: count, split: 0 };
      }
      expect(seen).toEqual(expected);
    });
  }
}

for (const columns of ['1', '2'] as const) {
  test(`한 쪽보다 긴 제목도 글자가 빠지거나 잘리지 않는다: ${columns}단`, async ({ page }) => {
    test.slow();
    await page.setViewportSize({ width: 800, height: 600 });
    await openBook(page, 'fresh_names&indexing', {
      'reader.columns': columns,
      'typo.size': 32,
      'typo.margin': 'wide',
    });
    // 갈라질 수밖에 없는 제목이 있어야 이 시험이 뜻이 있다.
    expect((await headings(page)).split).toBeGreaterThan(0);

    const expected = plain('fresh_names');
    let read = '';
    for (let turns = 0; read.length < expected.length; turns += 1) {
      const { text, cut } = await visible(page);
      expect(cut, `${turns}번 넘긴 쪽에서 잘린 글자`).toBe('');
      expect(text, `${turns}번 넘긴 쪽이 비었다`).not.toBe('');
      read += text;
      if (read.length < expected.length) await press(page, 'PageDown');
    }
    expect(read).toBe(expected);
  });
}

/** 스크롤 모드에서 맨 위의 온전한 줄이 시작하는 자리. */
const firstLine = (page: Page) =>
  page.locator('.scroller').evaluate((scroller) => {
    const { top } = scroller.getBoundingClientRect();
    const range = document.createRange();
    for (const paragraph of scroller.querySelectorAll<HTMLElement>('[data-p]')) {
      if (paragraph.getBoundingClientRect().bottom <= top) continue;
      range.selectNodeContents(paragraph);
      const lines = [...range.getClientRects()].filter(({ width }) => width > 0);
      const line = lines.findIndex((rect) => rect.top >= top - 2);
      if (line >= 0) return { paragraph: paragraph.dataset.b, line };
    }
    return null;
  });

for (const [name, width, settings] of [
  ['1단', 960, { 'reader.columns': '1' }],
  ['2단', 1700, { 'reader.columns': '2' }],
  ['스크롤', 960, { 'reader.mode': 'scroll' }],
] satisfies [string, number, Partial<Settings>][]) {
  test(`제목이 쪽 중간에 오는 책도 닫았다가 열면 보던 쪽이 나온다: ${name}`, async ({ page }) => {
    test.slow();
    await page.setViewportSize({ width, height: 720 });
    await openBook(page, 'fresh&indexing&library=6&open=3&at=0', settings);
    const scrolling = settings['reader.mode'] === 'scroll';
    /** 보던 자리. 스크롤 모드에서는 맨 위의 온전한 줄이다. 그 줄이 다시 맨 위에 온다. */
    const seen = async () =>
      scrolling ? firstLine(page) : { text: (await visible(page)).text, spot: await spot(page) };
    for (let i = 1; i <= 8; i += 1) {
      const before = await seen();
      await page.keyboard.press('PageDown');
      await expect.poll(seen, `${i}번째`).not.toEqual(before);
      await page.waitForTimeout(450);
      const turned = await seen();
      await page.keyboard.press('Control+w');
      await expect(page.getByRole('heading', { name: '서재', exact: true })).toBeVisible();
      await page.evaluate(() =>
        dispatchEvent(
          new CustomEvent('app-event', { detail: { type: 'open_requested', book: 3 } }),
        ),
      );
      await expect(page.locator('[data-seg]').first()).toBeAttached();
      await page.waitForTimeout(450);
      expect(await seen(), `${i}번째에 다시 연 쪽`).toEqual(turned);
    }
  });
}
