// 작품 안으로 들어가고 나오기(#238).
import type { Locator, Page } from '@playwright/test';
import { expect, steady, test } from './screens';

const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });
const calls = async (page: Page) =>
  JSON.parse((await page.locator('html').getAttribute('data-calls')) ?? '[]') as unknown[];
const opens = async (page: Page) =>
  (await calls(page)).filter((call) => (call as unknown[])[0] === 'reader_open');
const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const titles = (page: Page) => page.locator('li .open > .title');
const current = (page: Page) => page.locator('li [aria-current="true"]');
const work = (page: Page) => page.locator('[data-entry="work-1"] .open');
const file = (page: Page, book: number) => page.locator(`[data-entry="${book}"] .open`);
const topOf = (target: Locator) => target.evaluate((each) => each.getBoundingClientRect().top);
const scrolled = (page: Page) => page.evaluate(() => window.scrollY);
const names = ['1-100화', '101-200화', '201-250화'].map((part) => `소금바람 연대기 ${part}`);

async function openLibrary(page: Page, query = '') {
  await page.goto(`/app.html?library=6&works${query}`);
  await expect(button(page, '이어 읽기')).toBeFocused();
}

async function isInside(page: Page) {
  await expect(heading(page)).toHaveText('소금바람 연대기');
  await expect(titles(page)).toHaveText(names);
}

async function isOutside(page: Page) {
  await expect(heading(page)).toHaveText('서재');
  await expect(work(page)).toBeFocused();
  await expect(work(page)).toHaveAttribute('aria-current', 'true');
  await expect(current(page)).toHaveCount(1);
}

/** 화면을 거치지 않고 명령을 부른다. 서재는 목록을 다시 받아야 안다. */
const invoke = (page: Page, command: string, args: Record<string, unknown>) =>
  page.evaluate(
    ([command, args]) =>
      (
        window as unknown as {
          __TAURI_INTERNALS__: { invoke: (command: string, args: unknown) => Promise<unknown> };
        }
      ).__TAURI_INTERNALS__.invoke(command, args),
    [command, args] as const,
  );
const makeWork = (page: Page, title: string, books: number[]) =>
  invoke(page, 'work_create', { title, books });

async function closeBook(page: Page) {
  await expect(page.locator('.view [data-seg]').first()).toBeAttached();
  await page.keyboard.press('Control+w');
}

for (const [how, enter] of [
  ['두 번 누르면', (page: Page) => work(page).dblclick()],
  ['Enter를 누르면', (page: Page) => work(page).press('Enter')],
] as const) {
  test(`작품을 ${how} 파일이 차례대로 나오고 읽던 파일이 골라진다`, async ({ page }) => {
    await openLibrary(page);
    await enter(page);

    await isInside(page);
    await expect(page.getByText('파일 3개', { exact: true })).toBeVisible();
    await expect(file(page, 8)).toBeFocused();
    await expect(current(page)).toHaveCount(1);
    await expect(file(page, 8)).toHaveAttribute('aria-current', 'true');
    await expect(page.getByRole('list', { name: '소금바람 연대기 파일' })).toBeVisible();
    // 이어 읽기 카드와 정렬은 서재의 것이다.
    await expect(button(page, '이어 읽기')).toHaveCount(0);
    await expect(page.getByLabel('정렬')).toHaveCount(0);
    expect(await calls(page)).toEqual([]);
  });
}

for (const [how, leave] of [
  ['Backspace', (page: Page) => page.keyboard.press('Backspace')],
  ['Esc', (page: Page) => page.keyboard.press('Escape')],
  ['← 단추', (page: Page) => button(page, '서재로 나가기').click()],
] as const) {
  test(`${how}로 나오면 초점, 선택, 스크롤이 들어가기 전과 같다`, async ({ page }) => {
    // 책이 많아 칸을 모두 그리지 않고, 줄마다 높이가 다르다. 작품은 한참 아래에 있다.
    await page.goto('/app.html?library=300&varied&settings={"library.sort":"added"}');
    await expect(button(page, '이어 읽기')).toBeFocused();
    await makeWork(page, '지어낸 이야기 6 연작', [150, 151, 152]);
    await page.getByLabel('정렬').selectOption('title');
    await expect(page.locator('li[aria-setsize="298"]').first()).toBeVisible();
    for (let i = 0; i < 60 && !(await work(page).count()); i += 1) {
      await page.evaluate(() => scrollBy(0, 500));
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(done)));
    }
    await work(page).click();
    // 칸이 창의 가운데쯤에 오게 한다.
    const middle = (await topOf(work(page))) - 200;
    await page.evaluate((by) => scrollBy(0, by), middle);
    await expect.poll(async () => Math.abs((await topOf(work(page))) - 200)).toBeLessThan(2);
    const before = { top: await topOf(work(page)), y: await scrolled(page) };
    expect(before.y).toBeGreaterThan(1000);

    await work(page).dblclick();
    await expect(heading(page)).toHaveText('지어낸 이야기 6 연작');
    await expect(titles(page)).toHaveCount(3);
    expect(await scrolled(page)).toBe(0);
    await leave(page);

    await isOutside(page);
    await expect.poll(async () => Math.abs((await topOf(work(page))) - before.top)).toBeLessThan(2);
    // 그대로 멈춰 있다.
    await page.waitForTimeout(200);
    expect(Math.abs((await topOf(work(page))) - before.top)).toBeLessThan(2);
    expect(await opens(page)).toEqual([]);
  });
}

for (const [where, by] of [
  ['아래로', 3000],
  ['위로', -3000],
] as const) {
  test(`초점만 두고 ${where} 멀리 스크롤한 뒤 들어갔다 나오면 칸이 창 안에 다 보인다`, async ({
    page,
  }) => {
    await page.goto('/app.html?library=300&varied&settings={"library.sort":"added"}');
    await expect(button(page, '이어 읽기')).toBeFocused();
    await makeWork(page, '지어낸 이야기 6 연작', [150, 151, 152]);
    await page.getByLabel('정렬').selectOption('title');
    await expect(page.locator('li[aria-setsize="298"]').first()).toBeVisible();
    for (let i = 0; i < 60 && !(await work(page).count()); i += 1) {
      await page.evaluate(() => scrollBy(0, 500));
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(done)));
    }
    await work(page).click();
    const from = await scrolled(page);
    await page.mouse.wheel(0, by);
    await expect.poll(async () => Math.abs((await scrolled(page)) - from)).toBeGreaterThan(2000);
    await expect(work(page)).not.toBeInViewport();
    await expect(work(page)).toBeFocused();

    await page.keyboard.press('Enter');
    await expect(heading(page)).toHaveText('지어낸 이야기 6 연작');
    await page.keyboard.press('Backspace');

    await isOutside(page);
    // 고른 표시는 칸의 둘레 밖에 그린다. 그 선까지 창 안에 있다.
    const hidden = () =>
      page.locator('[data-entry="work-1"]').evaluate((cell) => {
        const { top, bottom } = cell.getBoundingClientRect();
        const out = -parseFloat(getComputedStyle(cell, '::before').top);
        return Math.max(0, out - top, bottom + out - innerHeight);
      });
    await expect.poll(hidden).toBe(0);
    await page.waitForTimeout(200);
    expect(await hidden()).toBe(0);
  });
}

test('일부만 보이던 작품에 들어갔다 나와도 스크롤이 그대로다', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 500 });
  await openLibrary(page);
  await steady(page);
  await work(page).evaluate((each) =>
    scrollTo(0, scrollY + each.getBoundingClientRect().top + 120),
  );
  const before = await scrolled(page);
  // 칸이 움직이는 중이면 Playwright가 칸을 창 아래에 맞춰 스크롤한 뒤에 누른다. 그러면 들어가기 전의 자리가 달라진다.
  await work(page).dblclick({ position: { x: 60, y: 180 }, scroll: 'none' });
  await isInside(page);
  await page.keyboard.press('Backspace');
  await isOutside(page);
  expect(await scrolled(page)).toBe(before);
});

test('안에서 파일을 두 번 누르거나 Enter를 누르면 열리고, 닫으면 안으로 돌아온다', async ({
  page,
}) => {
  await openLibrary(page);
  await work(page).dblclick();
  await page.keyboard.press('Enter');
  await expect.poll(() => opens(page)).toEqual([['reader_open', 8]]);
  await closeBook(page);
  await isInside(page);
  await expect(file(page, 8)).toBeFocused();
  await expect(file(page, 8)).toHaveAttribute('aria-current', 'true');

  // 다른 파일을 읽고 돌아오면 그 파일이다. 서재로 나가면 작품이다.
  await file(page, 9).dblclick();
  await closeBook(page);
  await isInside(page);
  await expect(file(page, 9)).toBeFocused();
  expect(await opens(page)).toEqual([
    ['reader_open', 8],
    ['reader_open', 9],
  ]);
  await page.keyboard.press('Backspace');
  await isOutside(page);
});

test('안에서 읽다가 작품에 없는 책을 열었으면 서재로 돌아온다', async ({ page }) => {
  await openLibrary(page);
  await work(page).dblclick();
  await page.keyboard.press('Enter');
  await expect(page.locator('.view [data-seg]').first()).toBeAttached();
  await page.evaluate(() =>
    dispatchEvent(new CustomEvent('app-event', { detail: { type: 'open_requested', book: 4 } })),
  );
  await expect.poll(async () => (await opens(page)).at(-1)).toEqual(['reader_open', 4]);
  await closeBook(page);
  await expect(heading(page)).toHaveText('서재');
  await expect(button(page, '이어 읽기')).toBeFocused();
  await expect(file(page, 4)).toHaveAttribute('aria-current', 'true');
  // 나왔으므로 Esc는 할 일이 없다.
  await page.keyboard.press('Escape');
  await expect(heading(page)).toHaveText('서재');
});

test('작품을 고르고 이어 읽기를 누르면 읽던 파일이 바로 열리고, 닫으면 서재다', async ({
  page,
}) => {
  await openLibrary(page);
  await work(page).click();
  await button(page, '소금바람 연대기 이어 읽기').click();
  await expect.poll(() => opens(page)).toEqual([['reader_open', 8]]);
  await closeBook(page);
  await expect(heading(page)).toHaveText('서재');
  await expect(work(page)).toHaveAttribute('aria-current', 'true');
});

test.describe('남은 누름', () => {
  test('누르고 있는 Enter는 들어가기만 한다', async ({ page }) => {
    await openLibrary(page);
    await work(page).focus();
    for (let i = 0; i < 12; i += 1) await page.keyboard.down('Enter');
    await isInside(page);
    for (let i = 0; i < 5; i += 1) await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
    await isInside(page);
    expect(await calls(page)).toEqual([]);
    // 새로 누르면 열린다.
    await page.keyboard.press('Enter');
    await expect.poll(() => opens(page)).toEqual([['reader_open', 8]]);
  });

  for (const count of [3, 4, 5, 6]) {
    test(`${count}번 빠르게 눌러도 들어가기만 한다`, async ({ page }) => {
      await openLibrary(page);
      // 들어간 뒤 첫 파일이 올 자리와 겹치게 작품 칸을 옮긴다.
      await work(page).dblclick();
      const first = (await file(page, 7).boundingBox())!;
      await page.keyboard.press('Backspace');
      await isOutside(page);
      const cell = (await work(page).boundingBox())!;
      await page.evaluate(
        (by) => {
          const main = document.querySelector<HTMLElement>('main')!;
          main.style.transform = `translate(${by.x}px, ${by.y}px)`;
        },
        { x: first.x - cell.x, y: first.y - cell.y },
      );
      const [x, y] = [first.x + 70, first.y + 100];
      await page.mouse.move(x, y);
      for (let at = 1; at <= count; at += 1) {
        await page.mouse.down({ clickCount: at });
        await page.mouse.up({ clickCount: at });
        if (at === 2) {
          await page.evaluate(() => {
            document.querySelector<HTMLElement>('main')!.style.transform = '';
          });
        }
      }
      await isInside(page);
      await page.waitForTimeout(100);
      expect(await calls(page)).toEqual([]);
      await expect(file(page, 8)).toHaveAttribute('aria-current', 'true');
    });
  }

  test('누르고 있는 Esc나 Backspace는 나오기까지만 한다', async ({ page }) => {
    await openLibrary(page);
    await page.keyboard.press('F11');
    for (const key of ['Escape', 'Backspace']) {
      await work(page).dblclick();
      await isInside(page);
      for (let i = 0; i < 4; i += 1) await page.keyboard.down(key);
      await page.keyboard.up(key);
      await isOutside(page);
    }
    expect(await calls(page)).toEqual([['window_set_fullscreen', true]]);
  });
});

test.describe('터치', () => {
  test.use({ hasTouch: true });

  for (const count of [2, 3]) {
    test(`작품을 ${count}번 두드리면 들어가고 파일은 열리지 않는다`, async ({ page }) => {
      await openLibrary(page);
      // 들어간 뒤 첫 파일이 올 자리와 겹치게 작품 칸을 옮긴다.
      await work(page).dblclick();
      const first = (await file(page, 7).boundingBox())!;
      await page.keyboard.press('Backspace');
      await isOutside(page);
      const cell = (await work(page).boundingBox())!;
      const move = (transform: string) =>
        page.evaluate(
          (transform) => (document.querySelector<HTMLElement>('main')!.style.transform = transform),
          transform,
        );
      await move(`translate(${first.x - cell.x}px, ${first.y - cell.y}px)`);
      // 앞의 두 번 누르기에서 이어지지 않게 간격을 넘긴다.
      await page.waitForTimeout(700);
      const client = await page.context().newCDPSession(page);
      const touchPoints = [{ x: first.x + 70, y: first.y + 100 }];
      for (let at = 1; at <= count; at += 1) {
        await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints });
        await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        if (at === 2) await move('');
      }

      await isInside(page);
      await page.waitForTimeout(100);
      expect(await calls(page)).toEqual([]);
      await expect(file(page, 8)).toBeFocused();
      await expect(file(page, 8)).toHaveAttribute('aria-current', 'true');
    });
  }
});

test('Esc는 대화 상자, 고르기, 패널, 안에서 나오기, 전체 화면 순으로 하나씩 닫는다', async ({
  page,
}) => {
  await page.setViewportSize({ width: 940, height: 720 });
  await openLibrary(page);
  await page.keyboard.press('F11');
  await work(page).dblclick();
  await isInside(page);
  await button(page, '작품 정보').click();
  await button(page, '파일 더하기').click();
  await expect(heading(page)).toHaveText('서재');
  await expect(page.getByRole('checkbox')).toHaveCount(6);

  await page.keyboard.press('F1');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('checkbox')).toHaveCount(6);
  await page.keyboard.press('Escape');
  // 고르기를 그만두면 들어가 있던 작품이다.
  await isInside(page);
  await expect(file(page, 8)).toBeFocused();

  await file(page, 8).press('Alt+Enter');
  await expect(page.getByRole('dialog', { name: '책 정보' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await isInside(page);
  await expect(file(page, 8)).toBeFocused();

  await page.keyboard.press('Escape');
  await isOutside(page);
  expect(await calls(page)).toEqual([['window_set_fullscreen', true]]);
  await page.keyboard.press('Escape');
  await expect
    .poll(async () => (await calls(page)).at(-1))
    .toEqual(['window_set_fullscreen', false]);
});

test('제목 칸의 Backspace는 글자만 지운다', async ({ page }) => {
  await openLibrary(page);
  await work(page).dblclick();
  await file(page, 8).press('Alt+Enter');
  const title = page.getByLabel('제목', { exact: true });
  await title.fill('가나');
  await page.keyboard.press('Backspace');
  await expect(title).toHaveValue('가');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await expect(title).toHaveValue('');
  // 패널의 단추에 초점이 있어도 쓰던 글을 잃지 않는다.
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Backspace');
  await expect(title).toBeVisible();
  await isInside(page);

  // 정보 칸을 보다가 누르면 나온다.
  await page.keyboard.press('Escape');
  await button(page, `${names[1]} 이어 읽기`).focus();
  await page.keyboard.press('Backspace');
  await isOutside(page);
});

test('다른 키와 함께 누른 Backspace와 대화 상자 위의 Backspace는 듣지 않는다', async ({ page }) => {
  await openLibrary(page);
  await page.keyboard.press('Backspace');
  await expect(button(page, '이어 읽기')).toBeFocused();
  await work(page).dblclick();
  await isInside(page);
  for (const key of ['Control', 'Shift', 'Alt', 'Meta']) {
    await page.keyboard.press(`${key}+Backspace`);
  }
  await page.keyboard.press('F1');
  await page.keyboard.press('Backspace');
  await expect(page.getByRole('dialog', { name: '단축키' })).toBeVisible();
  await page.keyboard.press('Escape');
  await isInside(page);
});

test('작품 정보에서 연 책 정보는 작품 정보로, 칸에서 연 것은 칸으로 돌아온다', async ({ page }) => {
  await openLibrary(page);
  await work(page).dblclick();
  await button(page, `${names[2]} 책 정보`).click();
  await expect(page.getByRole('complementary', { name: '책 정보' })).toBeVisible();
  await expect(button(page, `${names[2]} 책 정보`)).toHaveAttribute('aria-expanded', 'true');
  await expect(button(page, `${names[1]} 책 정보`)).toHaveAttribute('aria-expanded', 'false');
  await button(page, '닫기').click();
  await expect(page.getByRole('complementary')).toHaveAccessibleName('고른 책');
  await expect(button(page, `${names[2]} 책 정보`)).toBeFocused();

  await button(page, '작품 정보').click();
  const panel = page.getByRole('complementary', { name: '작품 정보' });
  await panel.getByRole('button', { name: `${names[2]} 책 정보` }).click();
  await button(page, '닫기').click();
  await expect(panel).toBeVisible();
  await button(page, '닫기').click();
  await isInside(page);
  await expect(file(page, 9)).toBeFocused();
});

test('안에서 여러 파일을 넣으면 서재에 넣었다고 알린다', async ({ page }) => {
  await openLibrary(page);
  await work(page).dblclick();
  await isInside(page);
  const add = (added: number, existing: number) =>
    page.evaluate((detail) => dispatchEvent(new CustomEvent('app-event', { detail })), {
      type: 'files_added',
      added,
      existing,
      failed: 0,
    });
  const band = page.getByRole('status').locator('.band p');
  await add(3, 0);
  await expect(band).toHaveText('서재에 3권을 넣었습니다.');
  await add(0, 3);
  await expect(band).toHaveText('3권은 이미 서재에 있어 뺐습니다.');
  // 작품 안은 그대로다.
  await expect(heading(page)).toHaveText('소금바람 연대기');
  await expect(titles(page)).toHaveCount(3);
});

test('작품 정보에서 순서를 바꾸면 안의 칸도 따라 바뀐다', async ({ page }) => {
  await openLibrary(page);
  await work(page).dblclick();
  await button(page, '작품 정보').click();
  await button(page, `${names[0]} 아래로`).click();
  await expect(titles(page)).toHaveText([names[1], names[0], names[2]]);
});

test('안에서 파일을 더하면 안에 남고 새 파일이 끝에 있다', async ({ page }) => {
  await openLibrary(page);
  await work(page).dblclick();
  await button(page, '작품 정보').click();
  await button(page, '파일 더하기').click();
  await page.getByRole('checkbox', { name: /^별을 세는 밤/ }).click();
  await button(page, '더하기').click();
  await expect(heading(page)).toHaveText('소금바람 연대기');
  await expect(titles(page)).toHaveText([...names, '별을 세는 밤']);
  await expect(file(page, 8)).toHaveAttribute('aria-current', 'true');
});

test.describe('들어가 있던 작품이 바뀌면', () => {
  test('묶음을 풀면 서재로 나오고 고른 파일이 그대로 골라져 있다', async ({ page }) => {
    await openLibrary(page);
    await work(page).dblclick();
    await button(page, '작품 정보').click();
    await button(page, '묶음 풀기').click();
    await page.getByRole('dialog').getByRole('button', { name: '묶음 풀기' }).click();
    await expect(heading(page)).toHaveText('서재');
    await expect(file(page, 8)).toBeFocused();
    await expect(file(page, 8)).toHaveAttribute('aria-current', 'true');
    await expect(page.locator('li')).toHaveCount(9);
    // 다시 묶어도 저절로 들어가지 않고, 들어가면 새 작품이다.
    await button(page, `${names[1]} 책 정보`).click();
    await button(page, '작품으로 묶기').click();
    await page.getByRole('checkbox', { name: /^별을 세는 밤/ }).click();
    await button(page, '묶기').click();
    await page.getByLabel('작품 제목').fill('밤 연작');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('complementary', { name: '작품 정보' })).toBeVisible();
    await expect(heading(page)).toHaveText('서재');
    await work(page).dblclick();
    await expect(heading(page)).toHaveText('밤 연작');
    await expect(titles(page)).toHaveCount(2);
  });

  test('파일을 빼면 안에 남고, 한 권만 남으면 서재로 나온다', async ({ page }) => {
    await openLibrary(page);
    await work(page).dblclick();
    const remove = async (name: string) => {
      await button(page, `${name} 책 정보`).click();
      await button(page, '서재에서 빼기').click();
      await page.getByRole('dialog').getByRole('button', { name: '빼기' }).click();
    };
    await remove(names[2]);
    await expect(titles(page)).toHaveText(names.slice(0, 2));
    await expect(heading(page)).toHaveText('소금바람 연대기');
    await expect(heading(page)).toBeFocused();
    await remove(names[1]);
    await expect(heading(page)).toHaveText('서재');
    await expect(heading(page)).toBeFocused();
    await expect(file(page, 7)).toBeVisible();
  });

  test('읽는 동안 작품이 풀렸으면 서재에서 그 책을 고른다', async ({ page }) => {
    await openLibrary(page);
    await work(page).dblclick();
    await file(page, 9).dblclick();
    await expect(page.locator('.view [data-seg]').first()).toBeAttached();
    await invoke(page, 'work_dissolve', { work: 1 });
    await page.keyboard.press('Control+w');
    await expect(heading(page)).toHaveText('서재');
    await expect(file(page, 9)).toHaveAttribute('aria-current', 'true');
    await expect(page.locator(':focus')).toHaveAccessibleName(
      /^(이어 읽기|소금바람 연대기 201-250화 .*)$/,
    );
  });

  for (const [how, change] of [
    [
      '서재에서 빠졌으면',
      (page: Page) => invoke(page, 'library_remove', { book: 9, deleteHistory: false }),
    ],
    ['다른 작품으로 옮겨졌으면', (page: Page) => makeWork(page, '밤 연작', [4, 9])],
  ] as const) {
    test(`읽는 동안 그 파일만 ${how} 안의 이어 읽을 파일을 고른다`, async ({ page }) => {
      await openLibrary(page);
      await work(page).dblclick();
      await file(page, 9).dblclick();
      await expect(page.locator('.view [data-seg]').first()).toBeAttached();
      await change(page);
      await page.keyboard.press('Control+w');

      await expect(heading(page)).toHaveText('소금바람 연대기');
      await expect(titles(page)).toHaveText(names.slice(0, 2));
      await expect(file(page, 8)).toBeFocused();
      await expect(file(page, 8)).toHaveAttribute('aria-current', 'true');
      await expect(current(page)).toHaveCount(1);
      await page.keyboard.press('Backspace');
      await isOutside(page);
    });
  }

  test('없는 파일을 열면 알리고, 닫으면 안의 그 파일이다', async ({ page }) => {
    await openLibrary(page, '&works_missing=9');
    await work(page).dblclick();
    await file(page, 9).dblclick();
    await expect(page.getByRole('dialog', { name: '파일을 찾을 수 없습니다.' })).toBeVisible();
    await page.keyboard.press('Escape');
    await isInside(page);
    await expect(file(page, 9)).toBeFocused();
    await button(page, `${names[2]} 다시 찾기`).first().click();
    await expect(file(page, 9)).toBeFocused();
    await expect(page.getByText('파일을 찾을 수 없음')).toHaveCount(0);
  });
});

test('좁은 창과 큰 글자에서도 긴 작품 이름이 넘치지 않는다', async ({ page }) => {
  await page.setViewportSize({ width: 480, height: 360 });
  await page.goto('/app.html?library=6');
  await button(page, '달빛 정류장 책 정보').click();
  await button(page, '작품으로 묶기').click();
  await page.getByRole('checkbox', { name: /^별을 세는 밤/ }).click();
  await button(page, '묶기').click();
  await page.getByLabel('작품 제목').fill('가'.repeat(500));
  await page.keyboard.press('Enter');
  await page
    .getByRole('dialog', { name: '작품 정보' })
    .getByRole('button', { name: '닫기' })
    .click();
  await page.locator('[data-entry="work-1"] .open').press('Enter');
  await expect(heading(page)).toHaveText('가'.repeat(500));
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  // 이름이 길어도 파일이 멀리 밀리지 않는다.
  expect((await heading(page).boundingBox())!.height).toBeLessThan(200);
  await button(page, '서재로 나가기').click();
  await expect(heading(page)).toHaveText('서재');
});
