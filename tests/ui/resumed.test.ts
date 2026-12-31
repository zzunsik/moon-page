// 읽던 책을 열 때 어디서 이어 읽는지 알리기(#225).
import type { Page } from '@playwright/test';
import { mockBook } from '../../src/lib/ipc/mock/reader';
import type { BookEvent } from '../../src/lib/ipc/types/BookEvent';
import type { Settings } from '../../src/lib/ipc/types/Settings';
import { focusReturned, visible } from './reading';
import { expect, test } from './screens';

const book = mockBook('short');
/** 둘째 장 가운데 문단의 처음. */
const READ = book.segments[1].paragraphs[8].b;
const PERCENT = Math.round((READ / book.size) * 100);
const CHAPTER = '제2화 2번째 정류장';
const LAST_NIGHT = `어제 밤 11:42 · ${CHAPTER} · ${PERCENT}%에서 이어 읽습니다`;

const notice = (page: Page) => page.locator('.toast').filter({ hasText: '에서 이어 읽습니다' });
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });
const position = (page: Page, id = 1) =>
  page.evaluate(
    (id) => JSON.parse(document.documentElement.dataset.shelf!).positions[id] as number,
    id,
  );
const bookEvent = (page: Page, detail: BookEvent) =>
  page.evaluate(
    (detail) => dispatchEvent(new CustomEvent('book-event', { detail })),
    detail as unknown,
  );
const edition = (id: number): BookEvent => ({
  type: 'identity',
  kind: 'new_edition',
  book: id,
  saved_byte: null,
});

async function open(page: Page, query: string, settings: Partial<Settings> = {}) {
  const saved = encodeURIComponent(JSON.stringify(settings));
  await page.goto(`/app.html?book=short&${query}&settings=${saved}`);
  await expect(page.locator('[data-seg]').first()).toBeAttached();
  await page.evaluate(() => document.fonts.ready);
}
const openRead = (page: Page, more = '', settings: Partial<Settings> = {}) =>
  open(page, `at=${READ}&read_days=1${more}`, settings);

/** 알림이 뜰 틈을 준 뒤에도 없는지 본다. 목차를 받은 뒤에 알리므로 장 이름이 나온 뒤에 본다. */
async function staysQuiet(page: Page) {
  await expect(page.locator('main > p')).toContainText('%');
  await expect(page.locator('main > p')).toContainText(/정류장|준비 중|부분/);
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  await expect(notice(page)).toHaveCount(0);
}

for (const mode of ['page', 'scroll'] as const) {
  test(`어제 읽던 책을 열면 알리고, 본문을 가리거나 초점을 빼앗지 않는다: ${mode}`, async ({
    page,
  }) => {
    await openRead(page, '', { 'reader.mode': mode });
    await expect(notice(page)).toBeVisible();
    expect(await notice(page).locator('> span').innerText()).toBe(LAST_NIGHT);
    // 스크롤 모드에서는 읽는 줄이 초점을 받는다(#216).
    await expect(page.locator('.toast :focus')).toHaveCount(0);

    const place = async () =>
      (await page.locator(mode === 'page' ? '.view' : '.scroller').boundingBox())!;
    const [text, toast] = [await place(), (await notice(page).boundingBox())!];
    expect(text.y + text.height).toBeLessThanOrEqual(toast.y);
    await notice(page).getByRole('button', { name: '닫기' }).click();
    await expect(notice(page)).toHaveCount(0);
    expect(await place(), '알림이 있어도 쪽을 다시 나누지 않는다').toEqual(text);
    expect(await position(page)).toBe(READ);
  });

  test(`넘기면 사라지고 다시 나오지 않는다: ${mode}`, async ({ page }) => {
    await openRead(page, '', { 'reader.mode': mode });
    await expect(notice(page)).toBeVisible();
    await page.keyboard.press('PageDown');
    await expect(notice(page)).toHaveCount(0);
    await page.keyboard.press('PageUp');
    await staysQuiet(page);
  });

  test(`휠을 굴리면 사라진다: ${mode}`, async ({ page }) => {
    await openRead(page, '', { 'reader.mode': mode });
    await expect(notice(page)).toBeVisible();
    await page.mouse.move(480, 300);
    await page.mouse.wheel(0, 100);
    await expect(notice(page)).toHaveCount(0);
  });

  test(`처음부터를 누르면 처음으로 가고, Alt+←로 읽던 자리에 돌아온다: ${mode}`, async ({
    page,
  }) => {
    await openRead(page, '', { 'reader.mode': mode });
    await button(page, '처음부터').click();
    await expect.poll(() => position(page)).toBe(0);
    await expect(notice(page)).toHaveCount(0);
    await expect(page.locator('main > p')).toContainText('0%');
    await page.keyboard.press('Alt+ArrowLeft');
    await expect.poll(() => position(page)).toBe(READ);
    await staysQuiet(page);
  });
}

test('마지막 쪽에서 다음 파일 카드로 넘겨도 사라진다', async ({ page }) => {
  await open(page, 'open=7&works&at=999999&read_days=1');
  await expect(notice(page)).toBeVisible();
  await page.keyboard.press('PageDown');
  await expect(page.getByText('또는 다음 쪽 키')).toBeVisible();
  await expect(notice(page)).toHaveCount(0);
});

test('목차로 옮기면 사라진다', async ({ page }) => {
  await openRead(page);
  await expect(notice(page)).toBeVisible();
  await page.keyboard.press('Control+End');
  await expect(notice(page)).toHaveCount(0);
});

test.describe('시간', () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.install();
  });

  test('10초가 지나면 사라진다', async ({ page }) => {
    await openRead(page);
    await expect(notice(page)).toBeVisible();
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
    await page.clock.runFor(6_500);
    await expect(notice(page), '행동 단추가 없는 알림의 6초로는 사라지지 않는다').toBeVisible();
    await page.clock.runFor(3_500);
    await expect(notice(page)).toHaveCount(0);
  });

  for (const [name, hold, release] of [
    [
      '단추에 초점이',
      (page: Page) => button(page, '처음부터').focus(),
      (page: Page) => button(page, '처음부터').blur(),
    ],
    ['포인터가', (page: Page) => notice(page).hover(), (page: Page) => page.mouse.move(480, 300)],
  ] as const) {
    test(`${name} 올라가 있으면 남고, 떠나면 남은 시간만 더 보인다`, async ({ page }) => {
      await openRead(page);
      await expect(notice(page)).toBeVisible();
      await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
      await page.clock.runFor(4_000);
      await hold(page);
      await page.clock.runFor(30_000);
      await expect(notice(page)).toBeVisible();
      await release(page);
      await page.clock.runFor(2_000);
      await expect(notice(page)).toBeVisible();
      await page.clock.runFor(4_000);
      await expect(notice(page)).toHaveCount(0);
    });
  }

  test('새 판 알림에 밀린 동안에는 시간이 가지 않는다', async ({ page }) => {
    await openRead(page);
    await expect(notice(page)).toBeVisible();
    await bookEvent(page, edition(1));
    await expect(page.getByText('내용이 바뀐 새 판일 수 있습니다.')).toBeVisible();
    await page.clock.runFor(30_000);
    await button(page, '닫기').click();
    await expect(notice(page)).toBeVisible();
  });
});

for (const [name, query] of [
  ['새 책', `at=0`],
  ['책의 처음에 있던 책', `at=0&read_days=1`],
  ['5분 전에 닫은 책', `at=${READ}&read_minutes=5`],
  ['오래 읽고 5분 전에 닫은 책', `at=${READ}&read_minutes=300&left_minutes=5`],
] as const) {
  test(`${name}에는 알리지 않는다`, async ({ page }) => {
    await open(page, query);
    await staysQuiet(page);
  });
}

test('다 읽은 책은 % 대신 다 읽음으로 적는다', async ({ page }) => {
  await openRead(page, '&read_finished');
  await expect(notice(page)).toContainText(
    `어제 밤 11:42 · 다 읽음 · ${CHAPTER}에서 이어 읽습니다`,
  );
});

test('장 색인이 아직 없으면 장 이름 없이 바로 알린다', async ({ page }) => {
  await openRead(page, '&indexing');
  await expect(notice(page)).toContainText(`어제 밤 11:42 · ${PERCENT}%에서 이어 읽습니다`);
  await bookEvent(page, { type: 'index_ready', toc_kind: 'chapters' });
  await expect(notice(page)).toHaveCount(1);
});

test('장 이름이 길어도 한 줄이다', async ({ page }) => {
  const names = mockBook('names');
  await page.setViewportSize({ width: 800, height: 600 });
  await page.goto(`/app.html?book=names&at=${names.segments[2].paragraphs[4].b}&read_days=1`);
  await expect(notice(page)).toBeVisible();
  expect((await notice(page).boundingBox())!.height).toBeLessThan(50);
  await expect(notice(page)).toContainText('%에서 이어 읽습니다');
});

for (const [name, query] of [
  ['먼저 온', `&book_event=${encodeURIComponent(JSON.stringify(edition(1)))}`],
  ['나중에 온', ''],
] as const) {
  test(`${name} 새 판 알림이 먼저 보이고, 닫으면 이어 읽는 자리가 나온다`, async ({ page }) => {
    await openRead(page, `&read_finished${query}`);
    if (!query) {
      await expect(notice(page)).toContainText('다 읽음');
      await bookEvent(page, edition(1));
    }
    const fresh = page.getByText('내용이 바뀐 새 판일 수 있습니다.');
    await expect(fresh).toBeVisible();
    await expect(page.locator('.toast')).toHaveCount(1);
    await button(page, '닫기').click();
    // 다 읽은 것은 옛 판이다.
    await expect(notice(page)).toContainText(LAST_NIGHT);
  });
}

test('나중에 온 다른 알림도 먼저 보이고, 닫으면 다시 나온다', async ({ page }) => {
  await openRead(page);
  await expect(notice(page)).toBeVisible();
  await bookEvent(page, {
    type: 'left_work',
    work: 1,
    work_title: '정류장 연작',
    title: '달빛 정류장(사본)',
    book: 1,
    kept_in: 2,
    kept_in_title: '밤의 이야기',
  });
  await expect(page.getByText('한 권으로 합쳤습니다.')).toBeVisible();
  await expect(notice(page)).toHaveCount(0);
  await button(page, '닫기').click();
  await expect(notice(page)).toContainText(LAST_NIGHT);
});

test('새 판 알림이 떠 있을 때 넘기면 이어 읽는 자리는 나오지 않는다', async ({ page }) => {
  await openRead(page);
  await bookEvent(page, edition(1));
  await page.keyboard.press('PageDown');
  await expect.poll(() => position(page)).toBeGreaterThan(READ);
  await button(page, '닫기').click();
  await staysQuiet(page);
});

test('다른 책으로 합쳤으면 그 책의 알림만 남는다', async ({ page }) => {
  await openRead(page);
  await expect(notice(page)).toBeVisible();
  await bookEvent(page, { type: 'identity', kind: 'merged', book: 9, saved_byte: 0 });
  await expect(page.getByText('전에 읽던 곳이 따로 있습니다.')).toBeVisible();
  await button(page, '닫기').click();
  await staysQuiet(page);
});

test('단추에 초점을 둔 채 넘겨도 이어서 넘길 수 있다', async ({ page }) => {
  await openRead(page);
  await button(page, '처음부터').focus();
  await page.keyboard.press('PageDown');
  await expect(notice(page)).toHaveCount(0);
  const next = await position(page);
  await page.keyboard.press('Space');
  await expect.poll(() => position(page)).toBeGreaterThan(next);
});

for (const mode of ['page', 'scroll'] as const) {
  for (const [name, target, key] of [
    ['넘겨', '처음부터', 'PageDown'],
    ['닫아', '닫기', 'Enter'],
  ] as const) {
    // 키는 창에서 들어 초점을 잃어도 넘어간다. 화면 읽기 프로그램이 읽을 줄이 초점을 받는지 따로 본다(#216).
    test(`단추에 있던 초점이 ${name} 사라지면 읽는 곳이 보이는 첫 줄로 간다: ${mode}`, async ({
      page,
    }) => {
      await page.addInitScript(() => {
        document.addEventListener('focusin', ({ target }) => {
          const line = target as HTMLElement;
          if (line.closest('[data-p]')) document.documentElement.dataset.line = line.textContent;
        });
      });
      const line = () => page.evaluate(() => document.documentElement.dataset.line ?? '');
      await openRead(page, '', { 'reader.mode': mode });
      // 책을 열 때도 첫 줄이 초점을 받는다. 그것이 끝난 뒤부터 본다.
      await expect.poll(line).not.toBe('');
      await focusReturned(page);
      await notice(page).getByRole('button', { name: target }).focus();
      await page.evaluate(() => delete document.documentElement.dataset.line);

      await page.keyboard.press(key);
      await expect(notice(page)).toHaveCount(0);
      await expect.poll(line, '읽을 줄이 초점을 받지 못했다').not.toBe('');
      // 읽는 줄은 화면의 줄보다 길어 앞쪽에서 시작했을 수 있다.
      const first = (await visible(page)).text.slice(0, 12);
      expect((await line()).replace(/\s/g, '')).toContain(first);
      await focusReturned(page);
      if (key === 'PageDown') expect(await position(page)).toBeGreaterThan(READ);
      else expect(await position(page)).toBe(READ);
    });
  }
}

test('처음부터를 두 번 눌러도 책의 처음에 머문다', async ({ page }) => {
  await openRead(page);
  await button(page, '처음부터').dblclick();
  await expect.poll(() => position(page)).toBe(0);
  // 클릭으로 넘기는 것은 두 번 클릭인지 0.3초 기다린 뒤다.
  await page.waitForTimeout(500);
  expect(await position(page)).toBe(0);
});

test.describe('서재에서', () => {
  const reading = '달빛 정류장 42% · 어제';

  test('처음부터를 누르고 바로 닫으면 책의 처음이 읽던 곳이 된다', async ({ page }) => {
    await page.goto('/app.html?library=6&shape=short&save_ms=200');
    await button(page, reading).dblclick();
    await button(page, '처음부터').click();
    await expect(page.locator('main > p')).toContainText('0%');
    await page.keyboard.press('Control+w');
    const now = button(page, '달빛 정류장 0% · 오늘');
    await expect(now).toBeVisible();
    expect(await position(page, 2)).toBe(0);
    await now.dblclick();
    await staysQuiet(page);
  });

  test('읽고 닫은 책을 바로 다시 열면 알리지 않는다', async ({ page }) => {
    await page.goto('/app.html?library=6&shape=short');
    await button(page, reading).dblclick();
    await expect(notice(page)).toContainText('42%에서 이어 읽습니다');
    await page.keyboard.press('PageDown');
    await page.keyboard.press('Control+w');
    await button(page, /^달빛 정류장 \d+% · 오늘$/).dblclick();
    await staysQuiet(page);
  });

  for (const wait of ['', '&open_ms=300']) {
    test(`빠르게 닫고 새 책을 열면 앞 책의 알림이 남지 않는다${wait}`, async ({ page }) => {
      await page.goto(`/app.html?library=6&shape=short${wait}`);
      await button(page, reading).dblclick();
      if (!wait) await expect(notice(page)).toBeVisible();
      await page.keyboard.press('Control+w');
      await button(page, '별을 세는 밤 새 책').dblclick();
      await staysQuiet(page);
    });
  }
});
