import type { Locator, Page } from '@playwright/test';
import { answer, expect, test } from './screens';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const calls = async (page: Page) =>
  JSON.parse((await page.locator('html').getAttribute('data-calls')) ?? '[]') as unknown[];
const chapters = async (page: Page) =>
  JSON.parse((await page.locator('html').getAttribute('data-chapters')) ?? '[]') as number[];
const details = (page: Page) => page.getByRole('complementary', { name: '고른 책' });
const current = (page: Page) => page.locator('li [aria-current="true"]');
/** `at`번째 칸(1부터). */
const cell = (page: Page, at: number) => page.locator(`li[aria-posinset="${at}"] .open`);
const focusedCell = (page: Page) =>
  page.evaluate(() =>
    Number(document.activeElement?.closest('li')?.getAttribute('aria-posinset') ?? 0),
  );
/** NVDA가 단추에서 Enter를 누를 때 WebView2가 보내는 차례와 값이다(CI의 NVDA로 잰 것). */
const pressLikeNvda = (target: Locator) =>
  target.evaluate((element) => {
    for (const [type, detail] of [
      ['mousedown', 0],
      ['click', 1],
    ] as const) {
      element.dispatchEvent(new MouseEvent(type, { detail, bubbles: true, cancelable: true }));
    }
  });
const readText = '바람이 불자 등대의 불빛이 흔들렸다.';
const moon = '달빛 정류장 42% · 어제';
const night = '별을 세는 밤 새 책';

/** 칸이 모두 창 안에 들어와 있는지. */
const inWindow = (cell: Locator) =>
  cell.evaluate((element) => {
    const { top, bottom } = element.closest('li')!.getBoundingClientRect();
    return Math.round(top) >= 0 && Math.round(bottom) <= innerHeight;
  });

test('처음에는 고른 책이 없고, 고르는 법을 안내한다', async ({ page }) => {
  await page.goto('/app.html?library=6');
  await expect(details(page)).toContainText('두 번 누르거나 Enter를 누르면 책이 열립니다.');
  await expect(current(page)).toHaveCount(0);
  await expect(button(page, '이어 읽기')).toBeFocused();
});

test('한 번 누르면 고르기만 하고, 언제 어디까지 읽었는지 보인다', async ({ page }) => {
  await page.goto('/app.html?library=6');
  await button(page, moon).click();

  await expect(button(page, moon)).toHaveAttribute('aria-current', 'true');
  await expect(details(page).getByRole('heading', { name: '달빛 정류장' })).toBeVisible();
  await expect(details(page)).toContainText('한여울');
  await expect(details(page)).toContainText('42%');
  await expect(details(page)).toContainText('어제 밤 11:42');
  await expect(details(page)).toContainText('제12화 막차가 떠난 뒤');
  expect(await calls(page)).toEqual([]);
});

test('두 번 누르면 책이 한 번 열린다', async ({ page }) => {
  await page.goto('/app.html?library=6');
  await button(page, night).dblclick();
  await expect(page.getByText(readText)).toBeVisible();
  expect(await calls(page)).toEqual([['reader_open', 4]]);
});

test('다른 두 책을 빠르게 누르면 둘째를 고르고 열지 않는다', async ({ page }) => {
  await page.goto('/app.html?library=6');
  await button(page, moon).click();
  await button(page, night).click();
  await expect(current(page)).toHaveAccessibleName(night);
  expect(await calls(page)).toEqual([]);
});

test('두 번 누르는 사이에 다른 책이 포인터 아래로 오면 열지 않는다', async ({ page }) => {
  await page.goto('/app.html?library=60');
  const { x, y } = (await cell(page, 1).boundingBox())!;
  await page.mouse.move(x + 60, y + 60);
  await page.mouse.down();
  await page.mouse.up();
  // 첫 번째와 두 번째 누름 사이에 화면이 내려간 것과 같다.
  const second = await page.evaluate(
    ([left, top]) => {
      const row = document.querySelector('li[aria-posinset="5"]')!.getBoundingClientRect();
      const first = document.querySelector('li')!.getBoundingClientRect();
      scrollBy({ top: row.top - first.top, behavior: 'instant' });
      return document.elementFromPoint(left, top)?.closest('li')?.getAttribute('aria-posinset');
    },
    [x + 60, y + 60] as const,
  );
  expect(second).not.toBe('1');
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  await expect.poll(() => focusedCell(page)).toBe(Number(second));
  expect(await calls(page)).toEqual([]);
});

test('세 번 넘게 눌러도 한 번 열리고 쪽이 넘어가지 않는다', async ({ page }) => {
  // 책이 오른쪽 끝에 놓여, 같은 자리를 누르면 읽기 화면의 다음 쪽이다.
  const shelf =
    '/app.html?library=6&shape=long&settings={"library.sort":"title","library.details":false}';
  await page.goto(shelf);
  const { x, y } = (await button(page, night).boundingBox())!;
  const at = [x + 100, y + 60] as const;
  await page.mouse.click(...at, { clickCount: 5 });
  const lookOf = () => page.locator('article').first().getAttribute('style');
  await expect(page.locator('article').first()).toBeAttached();
  expect(await calls(page)).toEqual([['reader_open', 4]]);
  await page.waitForTimeout(300);
  const first = await lookOf();
  // 셋째 누름부터는 읽기 화면이 듣지 않는다. 들으면 그 자리의 낱말이나 문단이 골라진다.
  expect(await page.evaluate(() => getSelection()!.toString())).toBe('');

  await page.goto(shelf);
  await button(page, night).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('article').first()).toBeAttached();
  await page.waitForTimeout(300);
  expect(first).toBe(await lookOf());
  // 같은 자리를 새로 누르면 넘어간다.
  await page.mouse.click(...at);
  await expect.poll(lookOf).not.toBe(first);
});

test('이어 읽기 카드는 한 번 누르면 열린다', async ({ page }) => {
  await page.goto('/app.html?library=6');
  await button(page, '이어 읽기').click();
  expect(await calls(page)).toEqual([['reader_open', 2]]);
});

test('Enter를 누르고 있어도 책이 한 번 열린다', async ({ page }) => {
  await page.goto('/app.html?library=6');
  await button(page, night).focus();
  for (let i = 0; i < 5; i++) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(page.getByText(readText)).toBeVisible();
  expect(await calls(page)).toEqual([['reader_open', 4]]);
});

test('화면 읽기 프로그램처럼 click만 보내면 열린다', async ({ page }) => {
  await page.goto('/app.html?library=6');
  await button(page, night).evaluate((element: HTMLElement) => element.click());
  await expect(page.getByText(readText)).toBeVisible();
  expect(await calls(page)).toEqual([['reader_open', 4]]);
});

test('NVDA의 Enter처럼 마우스를 흉내 낸 누르기로도 열린다', async ({ page }) => {
  await page.goto('/app.html?library=6');
  await pressLikeNvda(button(page, night));
  await expect(page.getByText(readText)).toBeVisible();
  expect(await calls(page)).toEqual([['reader_open', 4]]);
});

test.describe('화살표로 옮기기', () => {
  /** 정보 칸을 닫은 960px 창에는 4칸이 한 줄이다. */
  const four = 'settings={"library.details":false}';

  test('앞뒤와 위아래로 가고, 옮긴 책이 골라진다', async ({ page }) => {
    await page.goto(`/app.html?library=12&${four}`);
    await cell(page, 6).focus();
    const steps = [
      ['ArrowLeft', 5],
      ['ArrowRight', 6],
      ['ArrowUp', 2],
      ['ArrowDown', 6],
      ['End', 12],
      ['Home', 1],
    ] as const;
    for (const [key, to] of steps) {
      await page.keyboard.press(key);
      expect(await focusedCell(page), key).toBe(to);
      await expect(cell(page, to), key).toHaveAttribute('aria-current', 'true');
      await expect(current(page), key).toHaveCount(1);
    }
  });

  test('끝에서는 제자리고 화면도 움직이지 않는다', async ({ page }) => {
    await page.goto(`/app.html?library=40&${four}`);
    for (const [at, keys] of [
      [1, ['ArrowLeft', 'ArrowUp', 'Home']],
      [40, ['ArrowRight', 'ArrowDown', 'End']],
    ] as const) {
      await cell(page, at).focus();
      // 문서의 끝이 아니라 위아래로 더 스크롤할 수 있고, 칸은 다 보이는 자리다.
      await page.evaluate((by) => scrollBy(0, by), at === 1 ? 20 : -10);
      const before = await page.evaluate(() => scrollY);
      expect(before).toBeGreaterThan(0);
      for (const key of keys) await page.keyboard.press(key);
      expect(await focusedCell(page)).toBe(at);
      expect(await page.evaluate(() => scrollY)).toBe(before);
    }
  });

  test('바로 아래에 책이 없으면 마지막 책으로 간다', async ({ page }) => {
    await page.goto(`/app.html?library=9&${four}`);
    await cell(page, 7).focus();
    await page.keyboard.press('ArrowDown');
    expect(await focusedCell(page)).toBe(9);
  });

  for (const [key, count] of [
    ['ArrowRight', 999],
    ['ArrowDown', 249],
  ] as const) {
    test(`1,000권에서 ${key}를 누르고 있어도 초점이 끊기지 않는다`, async ({ page }) => {
      await page.goto(`/app.html?library=1000&varied&${four}`);
      await cell(page, 1).focus();
      await page.evaluate(() => {
        // 격자가 옮긴 다음에 창이 받는다. 누를 때마다 옮겨 간 칸을 적는다.
        const log: [number, boolean][] = [];
        Object.assign(globalThis, { focusLog: log });
        addEventListener('keydown', () => {
          const row = document.activeElement!.closest('li');
          const { top, bottom } = (row ?? document.body).getBoundingClientRect();
          const visible = Math.round(top) >= 0 && Math.round(bottom) <= innerHeight;
          log.push([Number(row?.getAttribute('aria-posinset') ?? 0), visible]);
        });
      });
      for (let i = 0; i < count; i++) await page.keyboard.down(key);
      await page.keyboard.up(key);

      const step = key === 'ArrowRight' ? 1 : 4;
      const log = await page.evaluate(
        () => (globalThis as unknown as { focusLog: unknown[] }).focusLog,
      );
      expect(log).toEqual(Array.from({ length: count }, (_, i) => [1 + (i + 1) * step, true]));
      expect(await focusedCell(page)).toBe(1 + count * step);
      expect(await inWindow(cell(page, 1 + count * step))).toBe(true);
    });
  }

  test('Tab 한 번에 격자를 지나고, 돌아오면 고른 책이다', async ({ page }) => {
    await page.goto('/app.html?library=1000');
    await cell(page, 1).focus();
    await page.keyboard.press('End');
    await page.keyboard.press('Home');
    for (let i = 0; i < 99; i++) await page.keyboard.press('ArrowDown');
    const chosen = await focusedCell(page);
    expect(chosen).toBeGreaterThan(200);

    await page.keyboard.press('Tab');
    await expect(button(page, '고른 책 닫기')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    expect(await focusedCell(page)).toBe(chosen);
    await page.keyboard.press('Shift+Tab');
    await expect(button(page, '이어 읽기')).toBeFocused();

    await page.mouse.move(300, 400);
    await page.mouse.wheel(0, -100_000);
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
    await page.keyboard.press('Tab');
    expect(await focusedCell(page)).toBe(chosen);
    await expect.poll(() => inWindow(cell(page, chosen))).toBe(true);
  });

  test('창의 너비가 바뀌면 바뀐 줄로 옮긴다', async ({ page }) => {
    await page.goto(`/app.html?library=12&${four}`);
    await cell(page, 1).focus();
    await page.setViewportSize({ width: 600, height: 720 });
    // 격자는 너비가 바뀐 다음 프레임에 열을 다시 센다.
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    );
    await page.keyboard.press('ArrowDown');
    expect(await focusedCell(page)).toBe(3);
  });
});

test('Alt+Enter로 책 정보를 열고 Esc로 그 책에 돌아온다', async ({ page }) => {
  await page.goto('/app.html?library=6');
  await button(page, moon).focus();
  await page.keyboard.press('Alt+Enter');
  const info = page.getByRole('complementary', { name: '책 정보' });
  await expect(info).toBeVisible();
  await expect(details(page)).toBeHidden();
  expect(await info.evaluate((element) => element.contains(document.activeElement))).toBe(true);

  await page.keyboard.press('Escape');
  await expect(button(page, moon)).toBeFocused();
  await expect(details(page)).toContainText('달빛 정류장');
  expect(await calls(page)).toEqual([]);
});

test.describe('좁은 창', () => {
  test.use({ viewport: { width: 959, height: 720 } });

  test('한 번 누르면 고르기만 하고, 두 번 누르면 열린다', async ({ page }) => {
    await page.goto('/app.html?library=6');
    await button(page, night).click();
    await expect(current(page)).toHaveAccessibleName(night);
    await expect(details(page)).toBeHidden();
    await expect(button(page, '고른 책 보기')).toBeHidden();
    expect(await calls(page)).toEqual([]);
    expect(await chapters(page)).toEqual([]);

    await button(page, night).dblclick();
    await expect(page.getByText(readText)).toBeVisible();
    expect(await calls(page)).toEqual([['reader_open', 4]]);
  });
});

test.describe('터치', () => {
  test.use({ hasTouch: true });

  test('한 번 두드리면 고르고, 두 번 두드리면 열린다', async ({ page }) => {
    await page.goto('/app.html?library=6');
    await expect(button(page, '이어 읽기')).toBeFocused();
    const { x, y } = (await button(page, night).boundingBox())!;
    const client = await page.context().newCDPSession(page);
    const tap = async () => {
      const touchPoints = [{ x: x + 60, y: y + 60 }];
      await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints });
      await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };

    await tap();
    await expect(current(page)).toHaveAccessibleName(night);
    expect(await calls(page)).toEqual([]);

    // 앞의 두드리기에서 이어지지 않게 두 번 두드리는 간격을 넘긴다.
    await page.waitForTimeout(700);
    await tap();
    await tap();
    await expect(page.getByText(readText)).toBeVisible();
    expect(await calls(page)).toEqual([['reader_open', 4]]);
  });
});

test('닫은 정보 칸은 다시 켜도 닫혀 있고, 머리의 단추로 연다', async ({ page }) => {
  await page.goto('/app.html?library=6');
  await button(page, moon).click();
  await button(page, '고른 책 닫기').click();
  await expect(details(page)).toBeHidden();
  const toggle = button(page, '고른 책 보기');
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  const saved = (await page.locator('html').getAttribute('data-saved'))!;
  expect(JSON.parse(saved)).toEqual({ 'library.details': false });

  await page.goto(`/app.html?library=6&settings=${saved}`);
  await expect(button(page, moon)).toBeVisible();
  await expect(details(page)).toBeHidden();
  await button(page, moon).focus();
  await toggle.click();
  await expect(details(page)).toContainText('달빛 정류장');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
});

test('설정이 열려 있으면 정보 칸 대신 보이고, 닫으면 돌아온다', async ({ page }) => {
  await page.goto('/app.html?library=6');
  await button(page, moon).click();
  await button(page, '설정').click();
  await expect(details(page)).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(details(page)).toContainText('달빛 정류장');
});

test.describe('정보 칸의 내용', () => {
  test('장 색인이 없으면 장을 비운다', async ({ page }) => {
    await page.goto('/app.html?library=6');
    await page.getByRole('button', { name: /긴 이야기 7%/ }).click();
    await expect(details(page)).toContainText('7%');
    await expect.poll(() => chapters(page)).toEqual([3]);
    await expect(details(page).getByText('읽던 장')).toBeHidden();
  });

  test('읽은 적이 없으면 새 책이고, 읽기 단추로 연다', async ({ page }) => {
    await page.goto('/app.html?library=6');
    await button(page, night).click();
    await expect(details(page)).toContainText('새 책');
    await expect(details(page).getByText('마지막으로 읽은 때')).toBeHidden();
    await button(page, '별을 세는 밤 읽기').click();
    expect(await calls(page)).toEqual([['reader_open', 4]]);
    expect(await chapters(page)).toEqual([]);
  });

  test('파일이 없으면 다시 찾고, 초점은 이어 읽기 단추에 남는다', async ({ page }) => {
    await page.goto('/app.html?library=6');
    await button(page, '유리 정원 파일을 찾을 수 없음').click();
    await expect(details(page)).toContainText('파일을 찾을 수 없음');
    await details(page).getByRole('button', { name: '유리 정원 다시 찾기' }).click();
    await expect(button(page, '유리 정원 이어 읽기')).toBeFocused();
    expect(await calls(page)).toEqual([['library_relocate', { book: 5 }]]);
  });

  test('작품이면 이어 읽을 파일의 자리와 장을 보이고 그 파일을 연다', async ({ page }) => {
    await page.goto('/app.html?library=6&works');
    const work = page.locator('li').filter({ hasText: '작품' }).locator('.open');
    await work.click();
    await expect(details(page)).toContainText('2/3 파일');
    await expect(details(page)).toContainText('제8화 8번째 밤');
    await details(page)
      .getByRole('button', { name: /이어 읽기$/ })
      .click();
    expect(await calls(page)).toEqual([['reader_open', 8]]);
  });

  test('늦게 온 장은 그사이 고른 책에 보이지 않는다', async ({ page }) => {
    await page.goto('/app.html?library=6&chapter_ms={"2":600}');
    await button(page, moon).click();
    await expect.poll(() => chapters(page)).toEqual([2]);
    await button(page, '바람이 머무는 언덕 다 읽음').click();
    await expect(details(page)).toContainText('제28화 28번째 밤');
    await page.waitForTimeout(700);
    await expect(details(page)).toContainText('제28화 28번째 밤');
    await expect(details(page)).not.toContainText('막차가 떠난 뒤');
  });

  test('새로 고른 책의 답이 늦는 동안 앞 책의 장이 보이지 않는다', async ({ page }) => {
    await page.goto('/app.html?library=6&chapter_ms={"1":600}');
    await button(page, moon).click();
    await expect(details(page).getByText('막차가 떠난 뒤')).toBeVisible();
    await button(page, '바람이 머무는 언덕 다 읽음').click();
    await expect.poll(() => chapters(page)).toEqual([2, 1]);
    await expect(details(page)).not.toContainText('막차가 떠난 뒤', { timeout: 100 });
    await expect(details(page).getByText('제28화 28번째 밤')).toBeVisible();
  });

  test('빠르게 지나간 책의 장은 묻지 않는다', async ({ page }) => {
    await page.goto('/app.html?library=300&varied&settings={"library.sort":"added"}');
    await cell(page, 1).focus();
    for (let i = 0; i < 84; i++) await page.keyboard.down('ArrowRight');
    await page.keyboard.up('ArrowRight');
    await expect.poll(async () => (await chapters(page)).length).toBeGreaterThan(0);
    expect((await chapters(page)).length).toBeLessThan(10);
  });

  test('장을 읽지 못해도 나머지를 보이고 알리지 않는다', async ({ page }) => {
    await page.goto('/app.html?library=6&library_book_chapter=internal');
    await button(page, moon).click();
    await expect.poll(() => chapters(page)).toEqual([2]);
    await expect(details(page)).toContainText('어제 밤 11:42');
    await expect(page.getByRole('dialog')).toBeHidden();
  });
});

test('읽다가 돌아오면 읽던 책이 골라져 있다', async ({ page }) => {
  await page.goto('/app.html?library=6');
  await button(page, night).dblclick();
  await expect(page.getByText(readText)).toBeVisible();
  await page.keyboard.press('Control+w');
  await expect(details(page).getByRole('heading', { name: '별을 세는 밤' })).toBeVisible();
  await expect(current(page)).toHaveAccessibleName(/^별을 세는 밤/);
});

test('위치가 늦게 저장돼도 돌아온 서재에 읽던 장이 새로 나온다', async ({ page }) => {
  await page.goto('/app.html?library=6&shape=short&save_ms=400');
  await button(page, moon).click();
  await expect(details(page)).toContainText('제12화 막차가 떠난 뒤');
  await button(page, moon).dblclick();
  await expect(page.locator('[data-seg]').first()).toBeAttached();
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('Control+w');

  await expect(details(page)).toContainText('0%');
  await expect(details(page)).toContainText('제1화 1번째 밤');
  await expect(details(page)).not.toContainText('막차가 떠난 뒤');
});

test.describe('창을 960px보다 좁히면', () => {
  /** 정보 칸이 사라질 때까지 좁힌다. */
  const narrow = async (page: Page) => {
    await page.setViewportSize({ width: 940, height: 720 });
    await expect(details(page)).toBeHidden();
  };

  for (const name of ['달빛 정류장 이어 읽기', '고른 책 닫기', '고른 책 보기']) {
    test(`"${name}"에 있던 초점은 고른 책으로 간다`, async ({ page }) => {
      await page.goto('/app.html?library=6');
      await button(page, moon).click();
      await button(page, name).focus();
      await narrow(page);
      await expect(button(page, moon)).toBeFocused();
    });
  }

  test('멀리 있는 고른 책도 그려서 초점을 준다', async ({ page }) => {
    await page.goto('/app.html?library=1000');
    await cell(page, 1).focus();
    for (let i = 0; i < 99; i++) await page.keyboard.press('ArrowDown');
    const chosen = await focusedCell(page);
    await button(page, '고른 책 닫기').focus();
    await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
    await narrow(page);
    await expect.poll(() => focusedCell(page)).toBe(chosen);
    await expect.poll(() => inWindow(cell(page, chosen))).toBe(true);
  });

  test('고른 책이 없으면 이어 읽기로 가고, 책을 고르지 않는다', async ({ page }) => {
    await page.goto('/app.html?library=6');
    await button(page, '고른 책 닫기').focus();
    await narrow(page);
    await expect(button(page, '이어 읽기')).toBeFocused();
    await expect(current(page)).toHaveCount(0);
  });

  test('칸을 닫은 뒤에도 초점을 잃지 않는다', async ({ page }) => {
    await page.goto('/app.html?library=6');
    await button(page, moon).click();
    await button(page, '고른 책 닫기').click();
    await expect(button(page, '고른 책 보기')).toBeFocused();
    await narrow(page);
    await expect(button(page, moon)).toBeFocused();
  });

  test('단축키 목록을 연 채 좁혀도 닫으면 고른 책으로 간다', async ({ page }) => {
    await page.goto('/app.html?library=6');
    await button(page, moon).click();
    await button(page, '달빛 정류장 이어 읽기').focus();
    await page.keyboard.press('F1');
    await expect(page.getByRole('dialog', { name: '단축키' })).toBeVisible();
    await page.setViewportSize({ width: 940, height: 720 });
    await expect(details(page)).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(button(page, moon)).toBeFocused();
  });

  test('대화 상자를 닫자마자 책이 열려 서재가 사라져도 오류가 나지 않는다', async ({ page }) => {
    await page.goto('/app.html?library=6');
    await button(page, '설정').click();
    await button(page, night).focus();
    await page.keyboard.press('F1');
    await expect(page.getByRole('dialog', { name: '단축키' })).toBeVisible();
    await page.setViewportSize({ width: 940, height: 720 });
    await expect(page.getByRole('dialog', { name: '설정', includeHidden: true })).toBeAttached();
    // 닫힘을 알리는 이벤트는 책이 열린 뒤에 온다.
    await page.evaluate(() => {
      document.querySelector<HTMLDialogElement>('dialog[open]')!.close();
      const detail = { type: 'open_requested', book: 4 };
      dispatchEvent(new CustomEvent('app-event', { detail }));
    });
    await expect(page.locator('.view [data-seg]').first()).toBeAttached();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  for (const name of ['고른 책 보기', '별을 세는 밤 새 책']) {
    test(`패널이 열려 있으면 "${name}"에 있던 초점은 패널로 간다`, async ({ page }) => {
      await page.goto('/app.html?library=6');
      await button(page, '설정').click();
      await button(page, name).focus();
      await page.setViewportSize({ width: 940, height: 720 });
      const sheet = page.getByRole('dialog', { name: '설정' });
      await expect(sheet.getByRole('button', { name: '닫기', exact: true })).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(button(page, '설정')).toBeFocused();
    });
  }

  test('다른 곳에 있던 초점은 그대로 둔다', async ({ page }) => {
    await page.goto('/app.html?library=6');
    await button(page, moon).click();
    await button(page, '파일 열기').focus();
    await narrow(page);
    await expect(button(page, '파일 열기')).toBeFocused();
  });
});

test.describe('작품 정보', () => {
  const file = '소금바람 연대기 201-250화 열기';
  const open = async (page: Page) => {
    await page.goto('/app.html?library=6&works');
    await button(page, '소금바람 연대기 작품 정보').click();
    await expect(button(page, file)).toBeVisible();
  };

  test('파일 이름을 한 번 누르면 열리지 않고, 두 번 누르면 한 번 열린다', async ({ page }) => {
    await open(page);
    await button(page, file).click();
    await expect(button(page, file)).toBeFocused();
    await page.waitForTimeout(700);
    expect(await calls(page)).toEqual([]);
    await button(page, file).dblclick();
    await expect(page.getByText(readText)).toBeVisible();
    expect(await calls(page)).toEqual([['reader_open', 9]]);
  });

  test('파일 이름에서 Enter를 누르면 한 번 열린다', async ({ page }) => {
    await open(page);
    await button(page, file).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText(readText)).toBeVisible();
    expect(await calls(page)).toEqual([['reader_open', 9]]);
  });

  test('파일 이름은 NVDA의 Enter처럼 마우스를 흉내 낸 누르기로도 한 번 열린다', async ({
    page,
  }) => {
    await open(page);
    await pressLikeNvda(button(page, file));
    await expect(page.getByText(readText)).toBeVisible();
    expect(await calls(page)).toEqual([['reader_open', 9]]);
  });

  test('읽던 장이 늦게 와도 잡으려던 파일 줄이 움직이지 않는다', async ({ page }) => {
    await page.goto('/app.html?library=6&works&chapter_ms={"8":"go"}');
    await button(page, '소금바람 연대기 작품 정보').click();
    const top = async () => (await button(page, file).boundingBox())!.y;
    await expect.poll(() => chapters(page)).toEqual([8]);
    const chapter = page.getByText('제8화 8번째 밤');
    await expect(chapter).toBeHidden();
    const before = await top();
    await answer(page, 'chapter_ms');
    await expect(chapter).toBeVisible();
    expect(await top()).toBe(before);
  });

  test('장을 모른다는 답이 와도 파일 줄이 움직이지 않는다', async ({ page }) => {
    await page.goto('/app.html?library=6&works&library_book_chapter=internal&chapter_ms={"8":500}');
    await button(page, '소금바람 연대기 작품 정보').click();
    const top = async () => (await button(page, file).boundingBox())!.y;
    await expect.poll(() => chapters(page)).toEqual([8]);
    const before = await top();
    await page.waitForTimeout(800);
    expect(await top()).toBe(before);
    await expect(page.getByText('읽던 장')).toBeHidden();
  });

  test('좁은 창에서는 이어 읽을 파일의 읽은 때와 장을 보이고 그 파일을 연다', async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 600 });
    await page.goto('/app.html?library=6&works');
    await page.locator('li').filter({ hasText: '작품' }).locator('.open').focus();
    await page.keyboard.press('Alt+Enter');
    const info = page.getByRole('dialog', { name: '작품 정보' });
    await expect(info).toContainText('마지막으로 읽은 때');
    await expect(info).toContainText('오늘 새벽 12:00');
    await expect(info).toContainText('제8화 8번째 밤');
    await info.getByRole('button', { name: '소금바람 연대기 이어 읽기' }).click();
    await expect(page.getByText(readText)).toBeVisible();
    expect(await calls(page)).toEqual([['reader_open', 8]]);
  });
});

test('멀리 있는 책을 읽다가 돌아와도 Tab을 누르면 그 책으로 간다', async ({ page }) => {
  await page.goto('/app.html?library=1000&settings={"library.sort":"added"}');
  await cell(page, 1).focus();
  for (let i = 0; i < 100; i++) await page.keyboard.press('ArrowDown');
  const chosen = await focusedCell(page);
  await page.keyboard.press('Enter');
  await expect(page.getByText(readText)).toBeVisible();
  await page.keyboard.press('Control+w');

  await expect(button(page, '이어 읽기')).toBeFocused();
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await page.keyboard.press('Tab');
  expect(await focusedCell(page)).toBe(chosen);
  expect(chosen).toBeGreaterThan(200);
});

test('고른 책을 서재에서 빼면 고른 책이 없다', async ({ page }) => {
  await page.goto('/app.html?library=6');
  await button(page, night).focus();
  await page.keyboard.press('Alt+Enter');
  await button(page, '서재에서 빼기').click();
  await button(page, '빼기').click();
  await expect(details(page)).toContainText('책을 고르면');
  await expect(current(page)).toHaveCount(0);
});

test('책 정보에서도 이어 읽고, 파일이 없으면 다시 찾는다', async ({ page }) => {
  // 고른 책 칸이 없는 좁은 창에서는 여기서 본다.
  await page.setViewportSize({ width: 800, height: 600 });
  await page.goto('/app.html?library=6');
  const info = page.getByRole('complementary', { name: '책 정보' }).or(page.getByRole('dialog'));
  await button(page, moon).focus();
  await page.keyboard.press('Alt+Enter');
  await expect(info).toContainText('어제 밤 11:42');
  await expect(info).toContainText('제12화 막차가 떠난 뒤');
  await page.keyboard.press('Escape');
  await expect(button(page, moon)).toBeFocused();

  await button(page, '유리 정원 파일을 찾을 수 없음').focus();
  await page.keyboard.press('Alt+Enter');
  await info.getByRole('button', { name: '유리 정원 다시 찾기' }).click();
  const open = info.getByRole('button', { name: '유리 정원 이어 읽기' });
  await expect(open).toBeFocused();
  await expect(info).toContainText('63%');
  await open.click();
  expect(await calls(page)).toEqual([
    ['library_relocate', { book: 5 }],
    ['reader_open', 5],
  ]);
});

test('묶을 책을 고르는 동안에는 누를 때마다 체크가 바뀌고 열리지 않는다', async ({ page }) => {
  await page.goto('/app.html?library=6');
  await button(page, '바람이 머무는 언덕 책 정보').click();
  await button(page, '작품으로 묶기').click();
  await expect(details(page)).toBeHidden();
  const night = page.getByRole('checkbox', { name: /^별을 세는 밤/ });
  await night.click();
  await expect(night).toBeChecked();
  await night.click();
  await expect(night).not.toBeChecked();
  await night.dblclick();
  await expect(night).not.toBeChecked();

  await page.keyboard.press('Home');
  await expect(page.getByRole('checkbox').first()).toBeFocused();
  await expect(night).not.toBeChecked();
  await expect(current(page)).toHaveCount(0);
  await page.keyboard.press('Alt+Enter');
  await expect(page.getByRole('complementary')).toBeHidden();
  expect(await calls(page)).toEqual([]);
});

test('단축키 목록에 서재의 키가 있고 바꿀 수 없다', async ({ page }) => {
  await page.goto('/app.html?library=6');
  await expect(button(page, '이어 읽기')).toBeFocused();
  await page.keyboard.press('F1');
  const shelf = page.getByRole('region', { name: '서재' });
  await expect(shelf.locator('dt')).toHaveText([
    '책 옮기기',
    '책 열기 · 책 정보 · 작품에서 나가기',
  ]);
  await expect(shelf.locator('kbd')).toHaveText([
    '←',
    '→',
    '↑',
    '↓',
    'Home',
    'End',
    'Enter',
    'Alt',
    'Enter',
    'Backspace',
  ]);
  // 목록이 스크롤되면 대화 상자에도 Tab이 멈춘다. 768px 화면에서는 창이 720px보다 낮다.
  await page.setViewportSize({ width: 960, height: 680 });
  const list = page.getByRole('dialog', { name: '단축키' });
  expect(await list.evaluate((all) => all.scrollHeight - all.clientHeight)).toBe(0);
  await button(page, '키 바꾸기').click();
  await expect(shelf.getByText('바꿀 수 없음')).toHaveCount(4);
  await expect(shelf.getByRole('button')).toHaveCount(0);
});
