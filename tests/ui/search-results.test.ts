// 검색 결과 목록의 자리(#116). 다시 열거나 크기가 바뀌어도 고른 결과가 보인다.
import type { Page } from '@playwright/test';
import { focusReturned } from './reading';
import { resizeWindow, scaledTest } from './scaled';
import { expect, test } from './screens';

// 이보다 좁은 창에서는 서랍이 본문을 덮어, 결과를 고르면 닫힌다(#31).
test.use({ viewport: { width: 1200, height: 720 } });

const field = (page: Page) => page.getByRole('textbox', { name: '찾을 말' });
const line = (page: Page, number: number) =>
  page.locator(`aside li[aria-posinset="${number}"] button`);
const picked = (page: Page) => page.locator('aside li:has(button[aria-current])');

/** 화면이 다시 배치되고 그 뒤의 관찰까지 끝나기를 기다린다. */
const settle = (page: Page) =>
  page.evaluate(async () => {
    for (let i = 0; i < 6; i++) await new Promise((done) => requestAnimationFrame(done));
  });

/** 책을 열어 "이"를 찾는다. `short`는 200개가 넘고, `full`은 상한인 10,000개가 나온다. */
async function find(page: Page, book: 'short' | 'full') {
  await page.goto(`/app.html?book=${book}`);
  await expect(page.locator('[data-seg]').first()).toBeAttached();
  await page.evaluate(() => document.fonts.ready);
  await page.keyboard.press('Control+f');
  await field(page).fill('이');
  await page.keyboard.press('Enter');
  await expect(page.getByText(/개를 찾았습니다\.$/)).toBeVisible();
}

/** `number`번째 결과를 키보드로 고른다. */
async function pick(page: Page, number: number) {
  const total = Number(await page.locator('aside li').first().getAttribute('aria-setsize'));
  const fromEnd = total - number < number;
  await field(page).focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('aside li button:focus')).toHaveCount(1);
  await page.keyboard.press(fromEnd ? 'End' : 'Home');
  await expect(line(page, fromEnd ? total : 1)).toBeFocused();
  const steps = fromEnd ? total - number : number - 1;
  for (let i = 0; i < steps; i++) await page.keyboard.press(fromEnd ? 'ArrowUp' : 'ArrowDown');
  await expect(line(page, number)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(picked(page)).toHaveAttribute('aria-posinset', String(number));
}

/**
 * 고른 줄이 목록 밖으로 나간 px과, 목록의 가운데에서 벗어난 px. 브라우저가 목록의 높이를 정수로 알려 주어
 * 끝에 맞춘 줄은 1px까지 어긋난다.
 */
const place = (page: Page) =>
  page.evaluate(() => {
    const list = document.querySelector('aside .results')!.getBoundingClientRect();
    const row = document.querySelector('aside li:has([aria-current])')!.getBoundingClientRect();
    return {
      out: Math.max(0, Math.round(list.top - row.top), Math.round(row.bottom - list.bottom)),
      off: Math.round(Math.abs(row.top + row.height / 2 - list.top - list.height / 2)),
    };
  });
const out = async (page: Page) => (await place(page)).out;
const off = async (page: Page) => (await place(page)).off;
const top = (page: Page) => page.locator('aside .results').evaluate((element) => element.scrollTop);

/** 글자 크기를 바꾸고, 프레임을 기다리지 않고 바로 다시 배치한다. */
async function textSize(page: Page, size: string) {
  await page.evaluate((size) => {
    document.documentElement.style.fontSize = size;
    return document.querySelector('aside .results')!.scrollTop;
  }, size);
  await settle(page);
}

async function closeAndOpen(page: Page) {
  await page.keyboard.press('Escape');
  await expect(field(page)).toHaveCount(0);
  await page.keyboard.press('Control+f');
  await expect(field(page)).toBeFocused();
  await settle(page);
}

async function switchTabs(page: Page) {
  await page.keyboard.press('Control+t');
  await expect(field(page)).toHaveCount(0);
  await page.keyboard.press('Control+f');
  await expect(field(page)).toBeFocused();
  await settle(page);
}

for (const [name, again] of [
  ['탭을 옮겼다 돌아옴', switchTabs],
  ['닫았다 엶', closeAndOpen],
] as const) {
  test(`다시 열 때마다 고른 결과가 가운데에 있다: ${name}`, async ({ page }) => {
    await find(page, 'short');
    await pick(page, 31);
    await page.keyboard.press('F3');
    await expect(picked(page)).toHaveAttribute('aria-posinset', '32');
    for (let i = 0; i < 10; i++) {
      await again(page);
      expect(await off(page), `${i + 1}번째`).toBeLessThanOrEqual(1);
    }
  });
}

test('다시 연 첫 프레임부터 고른 결과가 같은 자리에 있다', async ({ page }) => {
  await find(page, 'short');
  await pick(page, 32);
  const places = await page.evaluate(async () => {
    const frame = () => new Promise((done) => requestAnimationFrame(done));
    const press = (key: string, code: string) =>
      dispatchEvent(new KeyboardEvent('keydown', { key, code, ctrlKey: true }));
    const seen: number[] = [];
    for (let i = 0; i < 10; i++) {
      press('t', 'KeyT');
      await frame();
      press('f', 'KeyF');
      await frame();
      seen.push(document.querySelector('aside .results')!.scrollTop);
      for (let j = 0; j < 4; j++) await frame();
      seen.push(document.querySelector('aside .results')!.scrollTop);
    }
    return seen;
  });
  expect([...new Set(places)]).toHaveLength(1);
  expect(await off(page)).toBeLessThanOrEqual(1);
});

for (const number of [1, 32, 9990, 10000]) {
  test(`결과가 10,000개여도 다시 열거나 크기를 바꾼 뒤 보인다: ${number}번째`, async ({ page }) => {
    await find(page, 'full');
    await pick(page, number);
    for (const again of [switchTabs, closeAndOpen]) {
      await again(page);
      expect(await out(page)).toBeLessThanOrEqual(1);
    }
    for (const [size, height] of [
      ['200%', 720],
      ['100%', 1400],
      ['150%', 720],
      ['100%', 480],
      ['100%', 400],
      ['100%', 720],
    ] as const) {
      await page.setViewportSize({ width: 1200, height });
      await textSize(page, size);
      expect(await out(page), `${size} ${height}`).toBeLessThanOrEqual(1);
    }
  });
}

test('F3과 Shift+F3으로 옮기는 동안 고른 줄이 보이고, 그 뒤에 크기가 바뀌어도 보인다', async ({
  page,
}) => {
  await find(page, 'short');
  await pick(page, 5);
  for (const [key, step] of [
    ['F3', 1],
    ['Shift+F3', -1],
  ] as const) {
    const from = Number(await picked(page).getAttribute('aria-posinset'));
    for (let i = 1; i <= 20; i++) {
      await page.keyboard.press(key);
      await expect(picked(page)).toHaveAttribute('aria-posinset', String(from + step * i));
      expect(await out(page), `${key} ${i}번`).toBeLessThanOrEqual(1);
    }
  }
  for (let i = 0; i < 9; i++) await page.keyboard.press('F3');
  await expect(picked(page)).toHaveAttribute('aria-posinset', '14');
  await textSize(page, '200%');
  expect(await out(page)).toBeLessThanOrEqual(1);
  await textSize(page, '100%');
  await page.setViewportSize({ width: 1200, height: 400 });
  await settle(page);
  expect(await out(page)).toBeLessThanOrEqual(1);
});

test('목록에 있던 초점은 F3으로 고른 줄을 따라가고, 검색 칸의 초점은 그대로다', async ({
  page,
}) => {
  await find(page, 'short');
  await pick(page, 5);
  for (let i = 0; i < 20; i++) await page.keyboard.press('F3');
  await expect(picked(page)).toHaveAttribute('aria-posinset', '25');
  await expect(line(page, 25)).toBeFocused();

  await field(page).focus();
  await page.keyboard.press('F3');
  await expect(picked(page)).toHaveAttribute('aria-posinset', '26');
  await expect(field(page)).toBeFocused();
});

/** 목록에 다 보이는 첫 줄의 번호. */
const firstVisible = (page: Page) =>
  page.evaluate(() => {
    const { top } = document.querySelector('aside .results')!.getBoundingClientRect();
    const rows = [...document.querySelectorAll('aside .results li')].filter(
      (row) => row.getBoundingClientRect().top >= top - 1,
    );
    return Math.min(...rows.map((row) => Number(row.getAttribute('aria-posinset'))));
  });

/** 독자가 목록을 옮기는 방법. 옮긴 뒤 보여야 하는 줄의 번호를 돌려준다. */
const moves: Record<string, (page: Page) => Promise<number>> = {
  휠: async (page) => {
    const from = await top(page);
    await page.mouse.move(180, 500);
    await page.mouse.wheel(0, 5000);
    await expect.poll(async () => Math.round((await top(page)) - from)).toBe(5000);
    await settle(page);
    return firstVisible(page);
  },
  '초점 없이 스크롤만': async (page) => {
    await page.locator('aside .results').evaluate((element) => (element.scrollTop += 5000));
    await settle(page);
    return firstVisible(page);
  },
  화살표: async (page) => {
    await page.keyboard.press('ArrowDown');
    await expect(line(page, 32)).toBeFocused();
    for (const number of [42, 52, 62, 72]) {
      await page.keyboard.press('PageDown');
      await expect(line(page, number)).toBeFocused();
    }
    return 72;
  },
  // 화면 읽기 프로그램이 화살표를 가로채면 이렇게 옮긴다.
  '키 없이 초점만': async (page) => {
    for (let number = 33; number <= 72; number++) {
      await line(page, number).evaluate((element: HTMLElement) => element.focus());
      await settle(page);
      await expect(line(page, number)).toBeInViewport({ ratio: 0.9 });
    }
    return 72;
  },
};

for (const [name, move] of Object.entries(moves)) {
  test(`독자가 옮긴 뒤에는 크기가 바뀌어도 그 자리에 남고, F3을 누르면 다시 고른 줄이 보인다: ${name}`, async ({
    page,
  }) => {
    await find(page, 'short');
    await pick(page, 32);
    await closeAndOpen(page);
    const number = await move(page);

    for (const height of [560, 720]) {
      await page.setViewportSize({ width: 1200, height });
      await settle(page);
      await expect(line(page, number), `${height}`).toBeInViewport({ ratio: 0.9 });
    }
    for (const size of ['200%', '100%']) {
      await textSize(page, size);
      await expect(line(page, number), size).toBeInViewport({ ratio: 0.9 });
      // 멀리 있는 줄은 그리지 않으므로 자리를 재지 않는다.
      await expect(picked(page), size).not.toBeInViewport({ ratio: 0.9 });
    }

    await page.keyboard.press('F3');
    await expect(picked(page)).toHaveAttribute('aria-posinset', '33');
    expect(await out(page)).toBeLessThanOrEqual(1);
    await textSize(page, '200%');
    expect(await out(page)).toBeLessThanOrEqual(1);
  });
}

test('보이는 줄로 초점만 옮겨도 고른 줄로 되돌리지 않는다', async ({ page }) => {
  await find(page, 'short');
  await pick(page, 32);
  await closeAndOpen(page);
  await line(page, 30).evaluate((element: HTMLElement) => element.focus());
  await settle(page);
  expect(await off(page)).toBeLessThanOrEqual(1);

  await textSize(page, '200%');

  await expect(line(page, 30)).toBeInViewport({ ratio: 0.9 });
  expect(await off(page)).toBeGreaterThan(50);
});

test('창이 잠깐 아주 작아졌다 돌아와도 독자가 보던 자리는 그대로다', async ({ page }) => {
  await find(page, 'short');
  await pick(page, 32);
  await closeAndOpen(page);
  await moves['화살표'](page);
  const before = await top(page);

  await page.setViewportSize({ width: 1200, height: 1 });
  await settle(page);
  await page.setViewportSize({ width: 1200, height: 720 });
  await settle(page);

  expect(await top(page)).toBe(before);
});

for (const name of ['휠', '초점 없이 스크롤만']) {
  test(`결과를 고르지 않고 목록을 옮겨도 크기가 바뀐 뒤 보던 줄이 그대로다: ${name}`, async ({
    page,
  }) => {
    await find(page, 'full');
    const number = await moves[name](page);
    expect(number).toBeGreaterThan(50);
    for (const size of ['200%', '100%', '150%', '100%']) {
      await textSize(page, size);
      // 줄이 목록 위쪽에 걸쳐 있으면 다 보이는 첫 줄은 하나까지 달라진다.
      expect(Math.abs((await firstVisible(page)) - number), size).toBeLessThanOrEqual(1);
    }
    // 새로 찾으면 처음부터 보인다.
    await field(page).fill('정류장');
    await page.keyboard.press('Enter');
    await expect(page.getByText(/개를 찾았습니다\.$/)).toBeVisible();
    await settle(page);
    expect(await top(page)).toBe(0);
  });
}

test('고른 결과가 없거나 새로 찾으면 처음부터 보인다', async ({ page }) => {
  await find(page, 'short');
  await closeAndOpen(page);
  expect(await top(page)).toBe(0);

  await pick(page, 32);
  expect(await top(page)).toBeGreaterThan(0);
  await field(page).fill('밤');
  await page.keyboard.press('Enter');
  await expect(page.locator('aside li strong').first()).toHaveText('밤');
  await settle(page);
  expect(await top(page)).toBe(0);
  await expect(line(page, 1)).toBeInViewport({ ratio: 1 });
});

test('찾는 동안 결과가 더 나와도 고른 줄이 움직이지 않는다', async ({ page }) => {
  await page.goto('/app.html?book=full&search_waits=3');
  await expect(page.locator('[data-seg]').first()).toBeAttached();
  await page.evaluate(() => document.fonts.ready);
  await page.keyboard.press('Control+f');
  await field(page).fill('밤');
  await page.keyboard.press('Enter');
  await expect(page.getByText('찾는 중… 100개')).toBeVisible();
  await pick(page, 100);
  const before = await top(page);
  expect(before).toBeGreaterThan(0);

  await page.evaluate(() => dispatchEvent(new CustomEvent('search-go')));
  await expect(page.getByText('찾는 중… 150개')).toBeVisible();
  await settle(page);

  expect(await top(page)).toBe(before);
});

test('마우스로 고른 결과도 크기가 바뀐 뒤에 보이고, 목록을 옮긴 채 닫았다 열면 가운데에 있다', async ({
  page,
}) => {
  await find(page, 'short');
  await pick(page, 32);
  await moves['초점 없이 스크롤만'](page);
  const number = await firstVisible(page);
  await line(page, number + 3).click();
  await expect(picked(page)).toHaveAttribute('aria-posinset', String(number + 3));
  await focusReturned(page);
  for (const size of ['200%', '100%']) {
    await textSize(page, size);
    expect(await out(page), size).toBeLessThanOrEqual(1);
  }

  await moves['휠'](page);
  await expect(picked(page)).not.toBeInViewport();
  await page.keyboard.press('Control+f');
  await closeAndOpen(page);
  expect(await off(page)).toBeLessThanOrEqual(1);
});

test('본문을 덮는 작은 창에서 서랍을 닫은 채 F3으로 옮긴 뒤 열어도 보인다', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 600 });
  await find(page, 'short');
  await line(page, 4).click();
  await expect(field(page)).toHaveCount(0);
  for (let i = 0; i < 30; i++) await page.keyboard.press('F3');
  await page.keyboard.press('Control+f');
  await expect(field(page)).toBeFocused();
  await settle(page);
  await expect(picked(page)).toHaveAttribute('aria-posinset', '34');
  expect(await off(page)).toBeLessThanOrEqual(1);
});

test('목록을 내리자마자 골라 서랍이 닫혀도 오류 없이 본문을 넘긴다', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 600 });
  await find(page, 'short');
  await page.evaluate(() => {
    // 스크롤이 알려지기 전에 고른다.
    document.querySelector('aside .results')!.scrollTop = 82;
    document.querySelector<HTMLElement>('aside li[aria-posinset="4"] button')!.click();
  });
  await expect(field(page)).toHaveCount(0);
  await settle(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const saved = () =>
    page.evaluate(() => JSON.parse(document.documentElement.dataset.shelf!).positions[1] as number);
  const from = await saved();
  await page.keyboard.press('PageDown');
  await expect.poll(saved).toBeGreaterThan(from);
});

test('탭을 빠르게 오가고 여닫으며 F3을 눌러도 고른 줄이 보인다', async ({ page }) => {
  await find(page, 'short');
  await pick(page, 32);
  await page.evaluate(() => {
    const press = (key: string, code: string, ctrlKey: boolean) =>
      dispatchEvent(new KeyboardEvent('keydown', { key, code, ctrlKey }));
    for (let i = 0; i < 10; i++) {
      press('t', 'KeyT', true);
      press('F3', 'F3', false);
      press('f', 'KeyF', true);
      press('F3', 'F3', false);
      press('Escape', 'Escape', false);
      press('f', 'KeyF', true);
    }
  });
  await settle(page);
  await expect(picked(page)).toHaveAttribute('aria-posinset', '52');
  expect(await out(page)).toBeLessThanOrEqual(1);
  await textSize(page, '200%');
  expect(await out(page)).toBeLessThanOrEqual(1);
});

for (const scale of [1.25, 1.5]) {
  scaledTest.describe(`화면 배율 ${scale * 100}%`, () => {
    scaledTest.use({ scale });

    for (const number of [32, 9990, 10000]) {
      scaledTest(
        `다시 열거나 크기를 바꾼 뒤 고른 결과가 보인다: ${number}번째`,
        async ({ page }) => {
          await resizeWindow(page, 1200, 720);
          await find(page, 'full');
          await pick(page, number);
          for (const again of [switchTabs, closeAndOpen]) {
            await again(page);
            expect(await out(page)).toBeLessThanOrEqual(1);
          }
          for (const [width, height, size] of [
            [1900, 1100, '100%'],
            [1200, 720, '100%'],
            [1900, 1400, '200%'],
            [1200, 720, '100%'],
            [1200, 600, '150%'],
            [1200, 720, '100%'],
          ] as const) {
            await resizeWindow(page, width, height);
            await textSize(page, size);
            expect(await out(page), `${width}×${height} ${size}`).toBeLessThanOrEqual(1);
          }
        },
      );
    }
  });
}
