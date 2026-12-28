// Enter로 열고 닫는 도구 막대(#222, docs/DESIGN.md 7.2절).
import type { Page } from '@playwright/test';
import { lastSaved, openBook, spot } from './reading';
import { expect, settled, test } from './screens';

// 서랍과 시트가 본문을 덮지 않고 비키는 창이다(docs/DESIGN.md 6.1절).
test.use({ viewport: { width: 1280, height: 720 } });

const bar = (page: Page) => page.getByRole('toolbar', { name: '도구 막대', exact: true });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const text = (page: Page) => page.locator('main');
const library = (page: Page) => page.getByRole('heading', { name: '서재', exact: true });
const opens = (page: Page) =>
  page.evaluate(() =>
    (JSON.parse(document.documentElement.dataset.calls ?? '[]') as [string, unknown][])
      .filter(([name]) => name === 'reader_open')
      .map(([, book]) => book),
  );
/** 저절로 숨거나 다시 나오는 움직임이 있었다면 끝났을 만큼 기다린다. */
const linger = (page: Page) => page.waitForTimeout(400);

async function enterBar(page: Page) {
  await page.keyboard.press('Enter');
  await expect(bar(page)).toBeFocused();
}

for (const mode of ['page', 'scroll'] as const) {
  test(`Enter로 열고 Enter로 닫는다. 책과 읽던 자리는 그대로다: ${mode}`, async ({ page }) => {
    await openBook(page, 'short', { 'reader.mode': mode });
    await page.keyboard.press('PageDown');
    await expect.poll(() => lastSaved(page)).toBeDefined();
    await linger(page);
    const before = await lastSaved(page);

    await enterBar(page);
    await page.keyboard.press('Enter');
    await expect(bar(page)).toHaveCount(0);
    await expect(text(page)).toBeFocused();
    await enterBar(page);
    await page.keyboard.press('Enter');
    await expect(bar(page)).toHaveCount(0);

    await linger(page);
    await expect(library(page)).toHaveCount(0);
    await expect(page.locator('[data-seg]').first()).toBeAttached();
    expect(await lastSaved(page)).toEqual(before);
  });
}

for (const [key, name] of [
  ['ArrowRight', '서재'],
  ['ArrowLeft', '전체 화면'],
  ['Tab', '서재'],
]) {
  test(`막 나온 막대에서 ${key}를 누르면 [${name}]로 간다`, async ({ page }) => {
    await openBook(page, 'short');
    await enterBar(page);
    await page.keyboard.press(key);
    await expect(button(page, name)).toBeFocused();
    await expect(bar(page)).toBeVisible();
  });
}

test('Tab을 두 번 누르면 막대를 나간다', async ({ page }) => {
  await openBook(page, 'short');
  await enterBar(page);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(bar(page).locator(':focus')).toHaveCount(0);
  await expect(bar(page)).not.toBeFocused();
});

test('단추로 옮긴 뒤의 Enter는 그 단추를 누른다', async ({ page }) => {
  await openBook(page, 'short');
  await enterBar(page);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(button(page, '설정')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: '보기 설정' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(bar(page)).toHaveCount(0);

  await enterBar(page);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(library(page)).toBeVisible();
});

test('막대를 닫은 Enter를 누르고 있어도 다시 나오지 않는다', async ({ page }) => {
  await openBook(page, 'short');
  await enterBar(page);
  await page.keyboard.down('Enter');
  await expect(bar(page)).toHaveCount(0);
  for (let i = 0; i < 5; i += 1) await page.keyboard.down('Enter');
  await linger(page);
  await expect(bar(page)).toHaveCount(0);
  await page.keyboard.up('Enter');
  await linger(page);
  await expect(bar(page)).toHaveCount(0);
});

for (const [how, call] of [
  ['오른쪽 클릭', (page: Page) => page.mouse.click(640, 400, { button: 'right' })],
  ['위쪽 가장자리', (page: Page) => page.mouse.move(640, 4)],
] as const) {
  test(`포인터로 부르면 초점을 가져오지 않고, 이어 누른 Enter가 가져온다: ${how}`, async ({
    page,
  }) => {
    await openBook(page, 'short');
    await call(page);
    await expect(bar(page)).toBeVisible();
    await linger(page);
    await expect(bar(page)).not.toBeFocused();
    await expect(bar(page).locator(':focus')).toHaveCount(0);

    await enterBar(page);
    await linger(page);
    await expect(bar(page)).toBeVisible();
    // 포인터가 위쪽 가장자리에 있으면 닫은 막대를 다시 부를 수 있다.
    await page.mouse.move(640, 500);
    await page.keyboard.press('Enter');
    await expect(bar(page)).toHaveCount(0);
  });
}

test('Esc로도 닫히고 초점이 본문으로 간다', async ({ page }) => {
  await openBook(page, 'short');
  await enterBar(page);
  await page.keyboard.press('Escape');
  await expect(bar(page)).toHaveCount(0);
  await expect(text(page)).toBeFocused();
});

test('다음 파일 카드가 있으면 막대를 닫은 초점이 카드로 가고, 파일은 열리지 않는다', async ({
  page,
}) => {
  await page.goto('/app.html?book=short&open=7&works&at=999999');
  await expect(page.locator('[data-seg]').first()).toBeAttached();
  await page.evaluate(() => document.fonts.ready);
  await page.keyboard.press('PageDown');
  await expect(button(page, '이어 읽기')).toBeFocused();
  await page.mouse.click(480, 600, { button: 'right' });
  await expect(bar(page)).toBeVisible();
  await bar(page).focus();
  await page.keyboard.press('Enter');
  await expect(bar(page)).toHaveCount(0);
  await expect(button(page, '이어 읽기')).toBeFocused();
  await linger(page);
  expect(await opens(page)).toEqual([7]);
});

for (const [name, key, shown] of [
  ['목차', 'Control+t', (page: Page) => page.getByRole('complementary')],
  ['단축키 목록', 'F1', (page: Page) => page.getByRole('dialog', { name: '단축키', exact: true })],
] as const) {
  test(`막대에서 연 것을 Esc로 닫으면 초점이 막대로 돌아온다: ${name}`, async ({ page }) => {
    await openBook(page, 'short');
    await enterBar(page);
    await page.keyboard.press(key);
    await expect(shown(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(shown(page)).toHaveCount(0);
    await expect(bar(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(bar(page)).toHaveCount(0);
  });
}

test('패널이 열려 있으면 막대의 Enter는 아무것도 닫지 않는다', async ({ page }) => {
  await openBook(page, 'short');
  await page.keyboard.press('Control+t');
  const drawer = page.getByRole('complementary');
  await expect(drawer).toBeVisible();
  await bar(page).focus();
  await page.keyboard.press('Enter');
  await linger(page);
  await expect(drawer).toBeVisible();
  await expect(bar(page)).toBeVisible();
  await expect(library(page)).toHaveCount(0);
});

test('막대에 초점이 있으면 넘김 키가 쪽을 넘기거나 단추를 누르지 않는다', async ({ page }) => {
  await openBook(page, 'short');
  const start = await spot(page);
  await enterBar(page);
  for (const key of ['Space', 'ArrowUp', 'ArrowDown', 'PageDown']) {
    await page.keyboard.press(key);
    await linger(page);
    expect(await spot(page), key).toBe(start);
    await expect(bar(page), key).toBeFocused();
  }
  await expect(library(page)).toHaveCount(0);
});

test.describe('Alt+←로 되돌아간 뒤에도 초점이 막대에 있으면 숨지 않는다(#233)', () => {
  const back = (page: Page) => button(page, '원래 자리로');
  /** 막대가 숨을 때를 훌쩍 넘긴 뒤, 사라지는 움직임도 끝날 만큼 기다린다. */
  const idle = async (page: Page) => {
    await page.clock.runFor(60_000);
    await linger(page);
  };
  /** 목차에서 장을 골라 돌아갈 자리를 하나 쌓고, 막대와 서랍을 닫는다. */
  const jump = async (page: Page, chapter: RegExp) => {
    await page.keyboard.press('Control+t');
    const drawer = page.getByRole('complementary');
    await drawer.getByRole('button', { name: chapter }).click();
    await page.keyboard.press('Control+t');
    await expect(drawer).toHaveCount(0);
    await expect(back(page)).toBeVisible();
    await text(page).focus();
    await page.keyboard.press('Escape');
    await expect(bar(page)).toHaveCount(0);
  };

  test.beforeEach(({ page }) => page.clock.install());

  for (const mode of ['page', 'scroll'] as const) {
    test(`돌아갈 자리가 없을 때: ${mode}`, async ({ page }) => {
      await openBook(page, 'short', { 'reader.mode': mode });
      await page.keyboard.press('Control+End');
      await enterBar(page);
      await page.keyboard.press('Alt+ArrowLeft');
      await idle(page);
      await expect(bar(page)).toBeFocused();

      // 초점이 본문으로 돌아가면 그때부터 재서 숨는다.
      await text(page).focus();
      await page.clock.runFor(2500);
      await linger(page);
      await expect(bar(page)).toBeVisible();
      await page.clock.runFor(1000);
      await expect(bar(page)).toHaveCount(0);
      await expect(text(page)).toBeFocused();
    });
  }

  test('마지막 자리로 돌아가 [원래 자리로]가 사라질 때', async ({ page }) => {
    await openBook(page, 'short');
    await jump(page, /^제3화/);
    await enterBar(page);
    await page.keyboard.press('Alt+ArrowLeft');
    await expect(back(page)).toHaveCount(0);
    await idle(page);
    await expect(bar(page)).toBeFocused();
  });

  test('다른 단추에 초점이 있을 때', async ({ page }) => {
    await openBook(page, 'short');
    await enterBar(page);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Alt+ArrowLeft');
    await idle(page);
    await expect(button(page, '서재')).toBeFocused();
  });

  for (const key of ['Enter', 'Alt+ArrowLeft']) {
    test(`초점이 있던 [원래 자리로]가 사라지면 초점이 본문으로 가고 막대가 숨는다: ${key}`, async ({
      page,
    }) => {
      await openBook(page, 'short');
      await jump(page, /^제3화/);
      await enterBar(page);
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowRight');
      await expect(back(page)).toBeFocused();
      await page.keyboard.press(key);
      await expect(back(page)).toHaveCount(0);
      await expect(text(page)).toBeFocused();
      await expect(bar(page)).toBeVisible();
      await page.clock.runFor(4000);
      await expect(bar(page)).toHaveCount(0);
    });
  }
});

/** 그림의 네 변마다, 변에 나란한 강조색 줄이 몇 개인지. 변에서 8px 안쪽까지 본다. */
async function ringLines({ png, accent }: { png: string; accent: number[] }) {
  const bytes = Uint8Array.from(atob(png), (each) => each.charCodeAt(0));
  const image = await createImageBitmap(new Blob([bytes]));
  const { width, height } = image;
  const context = new OffscreenCanvas(width, height).getContext('2d')!;
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, width, height);
  const lit = (x: number, y: number) =>
    accent.every((value, i) => Math.abs(data[(y * width + x) * 4 + i] - value) <= 8);
  const lines = (length: number, at: (along: number, deep: number) => boolean) =>
    Array.from({ length: 8 }, (_, deep) => {
      let count = 0;
      // 모서리는 두 변이 만나므로 뺀다.
      for (let along = 10; along < length - 10; along += 1) if (at(along, deep)) count += 1;
      return count >= (length - 20) * 0.98;
    }).filter(Boolean).length;
  return {
    top: lines(width, (x, deep) => lit(x, deep)),
    bottom: lines(width, (x, deep) => lit(x, height - 1 - deep)),
    left: lines(height, (y, deep) => lit(deep, y)),
    right: lines(height, (y, deep) => lit(width - 1 - deep, y)),
  };
}

test('막대의 초점 표시가 네 변 안쪽에 2px로 다 보인다', async ({ page }) => {
  await openBook(page, 'short', { 'theme.follow_os': false, 'theme.name': 'light' });
  await page.keyboard.press('Enter');
  await expect(bar(page)).toBeVisible();
  await settled(page);
  const png = (await bar(page).screenshot()).toString('base64');
  const accent = [0x9a, 0x4a, 0x2e];
  expect(await page.evaluate(ringLines, { png, accent })).toEqual({
    top: 2,
    bottom: 2,
    left: 2,
    right: 2,
  });
});
