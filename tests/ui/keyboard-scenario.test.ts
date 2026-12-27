// 마우스 없이 서재에서 책을 열고, 읽고, 돌아온다(#41, NF-A11Y-04).
import type { Page } from '@playwright/test';
import { mockBook } from '../../src/lib/ipc/mock/reader';
import type { Settings } from '../../src/lib/ipc/types/Settings';
import { expect, test } from './screens';

const { toc } = mockBook('short');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const shelf = (page: Page) =>
  page.evaluate(
    () =>
      JSON.parse(document.documentElement.dataset.shelf!) as {
        positions: Record<number, number>;
        bookmarks: Record<number, number[]>;
      },
  );

/** 초점이 있는 곳의 구역과 이름. 가려져 있거나 초점 표시가 없으면 던진다. */
const focused = (page: Page) =>
  page.evaluate(async () => {
    const element = document.activeElement as HTMLElement;
    if (element === document.body) return { area: 'body', name: '' };
    const name = (element.ariaLabel ?? element.textContent).trim().slice(0, 30);
    const area = element.closest('[role="toolbar"]')
      ? 'bar'
      : element.closest('dialog')
        ? 'dialog'
        : element.closest('aside')
          ? 'panel'
          : element.closest('.view, .scroller')
            ? 'text'
            : 'other';
    // 본문 전체를 감싸는 칸은 가운데 한 점으로 볼 수 없다.
    if (area !== 'text') {
      const label = (element as HTMLInputElement).labels?.[0];
      const covering = () => {
        const { left, right, top, bottom } = element.getBoundingClientRect();
        const over = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
        const own =
          over && (element.contains(over) || over.contains(element) || label?.contains(over));
        return own ? null : `${over?.tagName}.${over?.className}`;
      };
      // 막대와 패널은 길어야 160ms 동안 밀려 나온다. 그 뒤에도 가려져 있으면 잘못이다.
      const until = performance.now() + 500;
      while (covering() && performance.now() < until) await new Promise(requestAnimationFrame);
      if (covering()) throw new Error(`초점이 가려졌다: ${area} ${name}, ${covering()}`);
    }
    return { area, name };
  });

/** Tab으로 한 바퀴 돌며 지난 구역을 차례대로 준다. 제자리로 돌아오지 못하면 실패한다. */
async function around(page: Page): Promise<string[]> {
  await page.evaluate(() => ((document.activeElement as HTMLElement).dataset.start = ''));
  const areas: string[] = [];
  for (let i = 0; i < 80; i += 1) {
    await page.keyboard.press('Tab');
    const { area } = await focused(page);
    if (area !== 'body' && areas.at(-1) !== area) areas.push(area);
    const back = await page.evaluate(
      () => 'start' in (document.activeElement as HTMLElement).dataset,
    );
    if (back) {
      await page.evaluate(() => delete (document.activeElement as HTMLElement).dataset.start);
      return areas;
    }
  }
  throw new Error(`Tab 80번에도 돌아오지 못했다: ${areas.join(' → ')}`);
}

for (const [name, width, height, settings] of [
  ['1단', 1280, 720, {}],
  ['2단', 1600, 900, { 'reader.columns': '2' }],
  ['스크롤', 1280, 720, { 'reader.mode': 'scroll' }],
  ['작은 창', 800, 600, {}],
] as const satisfies [string, number, number, Partial<Settings>][]) {
  test(`키보드만으로 서재에서 책을 읽고 돌아온다: ${name}`, async ({ page }) => {
    const covers = width === 800;
    await page.setViewportSize({ width, height });
    await page.goto(
      `/app.html?library=6&shape=short&settings=${encodeURIComponent(JSON.stringify(settings))}`,
    );

    // 서재: 처음 초점이 이어 읽기다. 한 바퀴 돌 수 있다.
    await expect(button(page, '이어 읽기')).toBeFocused();
    await around(page);
    await expect(button(page, '이어 읽기')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-seg]').first()).toBeAttached();
    const book = await page.evaluate(() => {
      const calls = JSON.parse(document.documentElement.dataset.calls!) as [string, number][];
      return calls.find(([name]) => name === 'reader_open')![1];
    });
    const byte = async () => (await shelf(page)).positions[book];

    // 넘기기
    await page.keyboard.press('Control+Home');
    await expect.poll(byte).toBe(0);
    await page.keyboard.press('Space');
    await expect.poll(byte).toBeGreaterThan(0);

    // 막대와 목차: 막대 → 서랍 → 본문 차례로 돈다.
    await page.keyboard.press('Enter');
    await expect(page.getByRole('toolbar', { name: '도구 막대' })).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(button(page, '서재')).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await expect(page.locator('aside ol :focus')).toHaveCount(1);
    const areas = await around(page);
    if (covers) expect(areas).toEqual(['panel']);
    else expect([...areas, ...areas].join(' ')).toContain('bar panel');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect.poll(byte).toBe(toc.items[1].byte);

    // 설정
    await page.keyboard.press('Control+,');
    await expect(page.getByRole('heading', { name: '보기 설정' })).toBeVisible();
    const inSettings = await around(page);
    if (covers) expect(inSettings).toEqual(['panel']);
    else expect(inSettings).toContain('bar');
    await button(page, '글자 크게').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('html')).toHaveAttribute('data-saved', '{"typo.size":20}');
    await page.keyboard.press('Escape');
    await expect(page.locator('aside')).toHaveCount(0);

    // 검색
    await page.keyboard.press('Control+f');
    await expect(page.getByRole('textbox', { name: '찾을 말' })).toBeFocused();
    await page.keyboard.type('지도');
    await page.keyboard.press('Enter');
    await expect(page.getByText('개를 찾았습니다.')).toBeVisible();
    await page.keyboard.press('F3');
    await expect(page.locator('aside button[aria-current="true"]')).toHaveCount(1);
    await around(page);
    await page.keyboard.press('Escape');
    await expect(page.locator('aside')).toHaveCount(0);

    // 북마크를 넣고 목록에서 되돌아온다.
    await page.keyboard.press('Control+Home');
    await expect.poll(byte).toBe(0);
    await page.keyboard.press('Control+b');
    await expect.poll(async () => (await shelf(page)).bookmarks[book]).toEqual([0]);
    await page.keyboard.press('Control+End');
    await expect.poll(byte).toBeGreaterThan(toc.items[2].byte);
    await page.keyboard.press('Control+Shift+b');
    await expect(page.locator('aside .go')).toBeFocused();
    await around(page);
    await page.keyboard.press('Enter');
    await expect.poll(byte).toBe(0);

    // 단축키 목록: 대화 상자 안에서만 돈다.
    await page.keyboard.press('F1');
    await expect(page.getByRole('dialog', { name: '단축키', exact: true })).toBeVisible();
    expect(await around(page)).toEqual(['dialog']);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: '단축키', exact: true })).toHaveCount(0);

    // 넓은 창에서는 북마크를 골라도 서랍이 남고, 초점도 거기에 있다.
    if (!covers) {
      await page.keyboard.press('Escape');
      await expect(page.locator('aside')).toHaveCount(0);
    }

    // 서재로 돌아와 같은 자리에서 다시 연다.
    await page.keyboard.press('PageDown');
    await expect.poll(byte).toBeGreaterThan(0);
    const left = await byte();
    await page.keyboard.press('Control+w');
    await expect(button(page, '이어 읽기')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-seg]').first()).toBeAttached();
    await page.waitForTimeout(400);
    expect(await byte()).toBe(left);
  });
}
