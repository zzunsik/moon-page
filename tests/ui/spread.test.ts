import type { Page } from '@playwright/test';
import type { Columns } from '../../src/lib/ipc/types/Columns';
import type { Settings } from '../../src/lib/ipc/types/Settings';
import { change, lastSaved, openBook, plain, press, shows, spot, visible } from './reading';
import { resizeWindow, scaledTest } from './scaled';
import { expect, test } from './screens';

const columns = async (page: Page) => (await visible(page)).columns;
const sheet = (page: Page) => page.getByRole('heading', { name: '보기 설정' });

for (const [setting, width, expected] of [
  ['auto', 1599, 1],
  ['auto', 1600, 2],
  ['1', 1920, 1],
  ['2', 960, 2],
  ['2', 800, 2],
] as const) {
  test(`단 설정 ${setting}, 창 너비 ${width}px이면 ${expected}단이다`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openBook(page, 'short&at=2000', { 'reader.columns': setting });
    expect(await visible(page)).toMatchObject({ columns: expected, cut: '' });
  });
}

test('자동은 글자를 키워 한 단이 35자보다 짧아지면 1단으로 보인다', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await openBook(page, 'short&at=2000');
  // 20px이면 한 단이 (1600 − 96 − 100) ÷ 2 = 702px로 35.1자, 21px이면 33.3자다.
  for (const [size, expected] of [
    [20, 2],
    [21, 1],
    [19, 2],
  ]) {
    await change(page, { 'typo.size': size });
    await expect.poll(() => columns(page), { message: `${size}px` }).toBe(expected);
  }
  // 고정이면 짧아도 따른다.
  await change(page, { 'typo.size': 32, 'reader.columns': '2' });
  await expect.poll(() => columns(page)).toBe(2);
});

/** 처음부터 끝까지 넘기며 읽고, 끝에서 처음까지 되돌아오며 읽는다. */
async function readThrough(page: Page, shape: string) {
  const expected = plain(shape);
  let read = '';
  const seen = new Set<number>();
  for (let turns = 0; read.length < expected.length; turns += 1) {
    const { text, cut, columns } = await visible(page);
    expect(cut, `${turns}번 넘긴 쪽에서 잘린 글자`).toBe('');
    expect(text, `${turns}번 넘긴 쪽이 비었다`).not.toBe('');
    seen.add(columns);
    read += text;
    if (read.length < expected.length) await press(page, 'PageDown');
  }
  expect(read).toBe(expected);

  const last = await visible(page);
  await page.keyboard.press('PageDown');
  expect(await visible(page), '책 끝에서는 머문다').toEqual(last);

  let back = last.text;
  while (back.length < expected.length) {
    await press(page, 'PageUp');
    back = (await visible(page)).text + back;
  }
  expect(back).toBe(expected);
  return [...seen].sort();
}

for (const shape of ['short', 'long', 'tiny']) {
  for (const settings of [
    {},
    { 'typo.size': 14, 'typo.margin': 'narrow', 'typo.line_height': 1.4 },
    { 'typo.size': 32, 'typo.margin': 'wide', 'typo.paragraph_spacing': 1.5 },
  ] satisfies Partial<Settings>[]) {
    test(`2단으로 끝까지 갔다가 되돌아와도 글자가 빠지거나 겹치거나 잘리지 않는다: ${shape}, ${JSON.stringify(settings)}`, async ({
      page,
    }) => {
      test.slow();
      await page.setViewportSize({ width: 1600, height: 700 });
      await openBook(page, shape, { 'reader.columns': '2', ...settings });
      const seen = await readThrough(page, shape);
      // tiny는 조각이 짧아 한 단만 차기도 한다.
      if (shape !== 'tiny') expect(seen, '두 단이 찬 쪽도 지났다').toContain(2);
    });
  }
}

for (const scale of [1.25, 1.5]) {
  scaledTest.describe(`화면 배율 ${scale * 100}%`, () => {
    scaledTest.use({ scale });

    for (const [setting, windowWidth] of [
      ['auto', 1613],
      ['1', 701],
    ] as const) {
      scaledTest(
        `너비가 소수 px인 창에서도 글자가 빠지거나 잘리지 않는다: ${setting}, ${windowWidth}px`,
        async ({ page }) => {
          scaledTest.slow();
          await page.goto('/app.html');
          await resizeWindow(page, windowWidth, 700);
          await openBook(page, 'short', { 'reader.columns': setting });
          const width = await page
            .locator('main')
            .evaluate((main) => main.getBoundingClientRect().width);
          expect(width % 1, `창의 너비 ${width}px`).not.toBe(0);
          expect((await visible(page)).columns).toBe(setting === 'auto' ? 2 : 1);
          await readThrough(page, 'short');
        },
      );
    }
  });
}

test('마지막 쪽이 한 단만 찬 조각에서도 이어진다', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 700 });
  await openBook(page, 'short', { 'reader.columns': '2' });
  // 조각마다 단의 수가 홀수인 것과 짝수인 것이 있게 글자 크기를 고른다.
  const seen = new Set<string>();
  for (const size of [19, 22, 25]) {
    await change(page, { 'typo.size': size });
    await page.keyboard.press('Control+Home');
    await expect.poll(async () => (await visible(page)).text.slice(0, 3)).toBe('제1화');
    seen.add(String(await readThrough(page, 'short')));
  }
  expect([...seen]).toContain('1,2');
});

test('단, 창 크기, 시트, 서랍, 글자 크기, 모드를 섞어 바꿔도 읽던 글자가 남는다', async ({
  page,
}) => {
  test.slow();
  await page.setViewportSize({ width: 1700, height: 700 });
  await openBook(page, 'short');
  const size = (width: number, height: number) => () => page.setViewportSize({ width, height });
  const key = (name: string) => () => page.keyboard.press(name);
  const set = (settings: Partial<Settings>) => () => change(page, settings);
  const steps: [string, () => Promise<unknown>][] = [
    ['1단', set({ 'reader.columns': '1' })],
    ['2단', set({ 'reader.columns': '2' })],
    ['설정 시트', key('Control+,')],
    ['시트를 연 채 자동', set({ 'reader.columns': 'auto' })],
    ['시트를 연 채 큰 글자', set({ 'typo.size': 26 })],
    ['시트를 닫음', key('Escape')],
    ['작은 창', size(800, 600)],
    ['목차 서랍', key('Control+t')],
    ['서랍을 연 채 넓은 창', size(2100, 900)],
    ['서랍을 닫음', key('Escape')],
    ['작은 글자', set({ 'typo.size': 15 })],
    ['스크롤', key('Control+m')],
    ['스크롤에서 2단', set({ 'reader.columns': '2' })],
    ['페이지', key('Control+m')],
    ['1600px', size(1600, 760)],
    ['1599px', size(1599, 760)],
    ['처음 글자 크기', set({ 'typo.size': 19 })],
  ];
  for (const [key, turns] of [
    ['PageDown', 4],
    ['PageUp', 2],
    ['PageDown', 3],
  ] as const) {
    // 막대가 열려 있어도 쪽은 넘어간다.
    await press(page, key, turns);
    await expect.poll(() => lastSaved(page)).toBeDefined();
    const at = (await lastSaved(page))!;
    expect(await shows(page, at), '넘긴 직후').toBe(true);
    for (const [name, act] of steps) {
      await act();
      await expect.poll(() => shows(page, at), { message: name }).toBe(true);
      expect(await lastSaved(page), `${name}: 넘기지 않았으면 저장한 곳도 그대로다`).toEqual(at);
    }
  }
});

test('단을 바꿨다가 되돌리면 같은 쪽이 다시 나온다', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 700 });
  await openBook(page, 'short');
  await press(page, 'PageDown', 3);
  const before = await visible(page);
  await change(page, { 'reader.columns': '1' });
  await expect.poll(() => columns(page)).toBe(1);
  // 2단의 첫 글자를 읽던 자리로 삼으므로 1단에서도 그 문장이 보인다.
  expect((await visible(page)).text).toContain(before.text.slice(0, 20));
  await change(page, { 'reader.columns': 'auto' });
  await expect.poll(() => visible(page)).toEqual(before);
});

for (const setting of ['auto', '2'] satisfies Columns[]) {
  for (const [name, key] of [
    ['설정 시트', 'Control+,'],
    ['목차 서랍', 'Control+t'],
  ]) {
    test(`패널이 열려 있으면 아주 넓은 창에서도 1단이고, 닫으면 돌아온다: ${name}, ${setting}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 2400, height: 800 });
      await openBook(page, 'short', { 'reader.columns': setting });
      await press(page, 'PageDown', 2);
      const before = await visible(page);
      expect(before.columns).toBe(2);
      await page.keyboard.press(key);
      await expect.poll(() => columns(page)).toBe(1);
      await expect(page.locator('main')).not.toHaveAttribute('inert');
      await page.keyboard.press('Escape');
      await expect.poll(() => visible(page)).toEqual(before);
    });
  }
}

test('시트에서 단을 고르면 저장하고, 시트를 닫으면 그 단으로 보인다', async ({ page }) => {
  await page.setViewportSize({ width: 1300, height: 900 });
  await openBook(page, 'short&at=2000');
  await page.keyboard.press('Control+,');
  const choice = (name: string) =>
    page.getByRole('radiogroup', { name: '단', exact: true }).getByRole('radio', { name });
  await expect(choice('자동')).toBeChecked();
  await choice('2단').check();
  await expect
    .poll(() => page.locator('html').getAttribute('data-saved'))
    .toBe('{"reader.columns":"2"}');
  expect(await columns(page)).toBe(1);
  await page.keyboard.press('Escape');
  await expect.poll(() => columns(page)).toBe(2);
});

test.describe('패널이 본문을 덮는 창', () => {
  // 19px에서 35자는 665px다. 좌우 여백 96px와 패널 너비를 더한 창보다 좁으면 덮는다.
  for (const [name, key, edge] of [
    ['설정 시트', 'Control+,', 1141],
    ['목차 서랍', 'Control+t', 1121],
  ] as const) {
    test(`비킨 본문이 35자보다 좁아질 때만 덮는다: ${name}`, async ({ page }) => {
      await page.setViewportSize({ width: edge, height: 720 });
      await openBook(page, 'short');
      await page.keyboard.press(key);
      const main = page.locator('main');
      const dialog = page.getByRole('dialog');
      await expect(page.locator('.side')).toBeVisible();
      await expect(dialog).toHaveCount(0);
      expect((await main.boundingBox())!.width).toBeLessThan(edge);
      expect((await page.locator('.view').boundingBox())!.width).toBeGreaterThanOrEqual(35 * 19);

      await page.setViewportSize({ width: edge - 1, height: 720 });
      await expect(dialog).toBeVisible();
      await expect(main).toHaveAttribute('inert');
      expect((await main.boundingBox())!.width).toBe(edge - 1);
    });
  }

  test('덮은 동안에는 알림 띠도 함께 못 쓰고, 닫으면 다시 쓴다', async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: 720 });
    await openBook(page, 'short&unconfirmed');
    await page.evaluate(() =>
      dispatchEvent(new CustomEvent('book-event', { detail: { type: 'identity_failed' } })),
    );
    const bands = page.locator('.bands > div');
    await page.keyboard.press('Control+,');
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(bands).toHaveAttribute('inert');
    await page.keyboard.press('Escape');
    await expect(bands).not.toHaveAttribute('inert');
  });

  test('시트에서 글자를 키우는 동안에는 덮는 방식이 바뀌지 않는다', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openBook(page, 'short&at=2000');
    await page.keyboard.press('Control+,');
    await expect(sheet(page)).toBeVisible();
    for (let i = 0; i < 8; i += 1) await page.getByRole('button', { name: '글자 크게' }).click();
    // 한 줄이 30자로 줄었지만 보면서 고르는 중이다.
    await expect(page.locator('main')).not.toHaveAttribute('inert');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+,');
    await expect(page.getByRole('dialog', { name: '보기 설정' })).toBeVisible();
  });
});

test('조각이 늦게 와도 2단의 마지막 쪽에서 다음 조각의 첫 쪽으로 넘어간다', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 700 });
  await openBook(page, 'tiny&slow=200');
  const start = await spot(page);
  // 기다리는 동안 앞뒤로 더 눌러도 마지막에 누른 쪽으로 한 번만 간다.
  for (const key of ['PageDown', 'PageUp', 'PageDown']) await page.keyboard.press(key);
  await expect.poll(async () => (await visible(page)).text.slice(0, 3)).toBe('제2화');
  expect(await spot(page)).not.toBe(start);
  await press(page, 'PageUp');
  expect((await visible(page)).text.slice(0, 3)).toBe('제1화');
});
