// 키 지도의 모든 키와 단축키 목록(#41, docs/DESIGN.md 8·10장).
import type { Page } from '@playwright/test';
import { mockBook } from '../../src/lib/ipc/mock/reader';
import type { Settings } from '../../src/lib/ipc/types/Settings';
import { sections, shelfKeys, type Action } from '../../src/lib/keys/key-map';
import { text } from '../../src/lib/strings/ko';
import { openBook, shows, spot } from './reading';
import { scaledTest } from './scaled';
import { expect, test } from './screens';

test.use({ viewport: { width: 1280, height: 720 } });

const { toc, segments } = mockBook('short');
const [, second, third] = toc.items;
const paragraphs = segments[1].paragraphs;
/** 둘째 장의 앞쪽 문단. 앞뒤로 넘길 쪽이 있고, 장의 끝은 아직 보이지 않는다. */
const para = Math.floor(paragraphs.length / 4);
const middle = paragraphs[para].b;
const chapterEnd = {
  seg: segments[1].start,
  para: paragraphs.length - 1,
  ch: paragraphs.at(-1)!.t.length - 1,
};

const list = (page: Page) => page.getByRole('dialog', { name: '단축키', exact: true });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const count = (page: Page, name: string) =>
  page.evaluate((name) => {
    const calls = JSON.parse(document.documentElement.dataset.calls ?? '[]') as [string][];
    return calls.filter(([each]) => each === name).length;
  }, name);
const savedByte = (page: Page) =>
  page.evaluate(() => JSON.parse(document.documentElement.dataset.shelf!).positions[1] as number);
const size = (page: Page) =>
  page
    .locator('[data-p]')
    .last()
    .evaluate((element) => getComputedStyle(element).fontSize);

/** 표기를 Playwright의 키 이름으로 바꾼다. */
const playwrightKeys: Record<string, string> = {
  '→': 'ArrowRight',
  '←': 'ArrowLeft',
  '↑': 'ArrowUp',
  '↓': 'ArrowDown',
  PgDn: 'PageDown',
  PgUp: 'PageUp',
  Esc: 'Escape',
  Ctrl: 'Control',
};
const pressed = (combo: string) =>
  combo
    .split(/\+(?=.)/)
    .map((name) => playwrightKeys[name] ?? (/^[A-Z]$/.test(name) ? name.toLowerCase() : name))
    .join('+');

interface Effect {
  /** 책을 연 다음 할 일. 적지 않으면 그대로 누른다. */
  before?: (page: Page) => Promise<unknown>;
  /** 책이 아니라 이 주소에서 누른다. */
  path?: string;
  /** 누르기 전에는 거짓이고 누른 뒤에는 참이다. */
  done: (page: Page) => Promise<boolean>;
}
const tabOpen = (name: string | RegExp) => (page: Page) =>
  page.getByRole('tab', { name, exact: true, selected: true }).isVisible();
const at = (byte: number) => async (page: Page) => (await savedByte(page)) === byte;
const search = async (page: Page) => {
  await page.keyboard.press('Control+f');
  await page.getByRole('textbox', { name: '찾을 말' }).fill('지도');
  await page.keyboard.press('Enter');
  await expect(page.getByText('개를 찾았습니다.')).toBeVisible();
};
/** 검색 결과 하나를 골랐는지. */
const picked = async (page: Page) =>
  (await page.locator('aside button[aria-current="true"]').count()) === 1;

const effects: Record<Action, Effect> = {
  next: { done: async (page) => (await savedByte(page)) > middle },
  prev: { done: async (page) => (await savedByte(page)) < middle },
  mode: {
    done: async (page) =>
      (await page.locator('.scroller').isVisible()) !== page.url().includes('scroll'),
  },
  larger: { done: async (page) => (await size(page)) === '20px' },
  smaller: { done: async (page) => (await size(page)) === '18px' },
  default_size: {
    before: async (page) => {
      await page.keyboard.press('Control+=');
      await expect.poll(() => size(page)).toBe('20px');
    },
    done: async (page) => (await size(page)) === '19px',
  },
  next_chapter: { done: at(third.byte) },
  prev_chapter: { done: at(toc.items[0].byte) },
  chapter_start: { done: at(second.byte) },
  chapter_end: { done: (page) => shows(page, chapterEnd) },
  book_start: { done: at(0) },
  book_end: { done: async (page) => (await savedByte(page)) > third.byte },
  back: {
    before: async (page) => {
      await page.keyboard.press('Control+t');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      await expect.poll(() => savedByte(page)).toBe(third.byte);
    },
    done: async (page) => (await savedByte(page)) < third.byte,
  },
  toc: { done: tabOpen('목차') },
  search: { done: tabOpen('검색') },
  next_result: {
    before: search,
    done: async (page) => (await picked(page)) && (await savedByte(page)) >= middle,
  },
  prev_result: {
    before: search,
    done: async (page) => (await picked(page)) && (await savedByte(page)) <= middle,
  },
  bookmark: {
    done: (page) =>
      page.evaluate(
        () => (JSON.parse(document.documentElement.dataset.shelf!).bookmarks[1] ?? []).length === 1,
      ),
  },
  bookmarks: { done: tabOpen(/^북마크/) },
  open_bar: { done: (page) => page.getByRole('toolbar').isVisible() },
  close: {
    before: async (page) => {
      await page.keyboard.press('Enter');
      await expect(page.getByRole('toolbar', { name: '도구 막대' })).toBeFocused();
    },
    done: async (page) => (await page.getByRole('toolbar').count()) === 0,
  },
  settings: { done: (page) => page.getByRole('heading', { name: '보기 설정' }).isVisible() },
  open_files: { done: async (page) => (await count(page, 'library_pick_files')) === 1 },
  library: { done: (page) => page.getByRole('heading', { name: '서재', exact: true }).isVisible() },
  fullscreen: { done: async (page) => (await count(page, 'window_set_fullscreen')) === 1 },
  shortcuts: { done: (page) => list(page).isVisible() },
  volume_up: { path: '/app.html?library=6&works', before: volumes, done: reordered },
  volume_down: { path: '/app.html?library=6&works', before: volumes, done: reordered },
};

async function volumes(page: Page) {
  await button(page, '소금바람 연대기 작품 정보').press('Enter');
  // 가운데 파일이라 위로도 아래로도 옮길 수 있다.
  await page.locator('aside [aria-keyshortcuts]').nth(1).focus();
}
async function reordered(page: Page) {
  return (await count(page, 'work_reorder')) === 1;
}
const views = [
  ['1단', 1280, {}],
  ['2단', 1600, { 'reader.columns': '2' }],
  ['스크롤', 1280, { 'reader.mode': 'scroll' }],
] as const satisfies [string, number, Partial<Settings>][];

for (const [view, width, settings] of views) {
  test.describe(view, () => {
    for (const { action, keys, also = [] } of sections.flatMap(({ rows }) => rows.flat())) {
      const { before, path, done } = effects[action];
      // 읽기 화면이 아닌 곳의 키는 한 번만 본다.
      if (path && view !== '1단') continue;
      for (const combo of [...keys, ...also]) {
        test(`${combo}: ${text(`keys.${action}`)}`, async ({ page }) => {
          await page.setViewportSize({ width, height: 720 });
          if (path) await page.goto(path);
          else await openBook(page, `short&at=${middle}`, settings);
          await expect(page.locator('main')).toBeVisible();
          await before?.(page);
          expect(await done(page), '누르기 전').toBe(false);
          await page.keyboard.press(pressed(combo));
          await expect.poll(() => done(page)).toBe(true);
        });
      }
    }
  });
}

test('한글 상태에서도 Ctrl 단축키를 듣고, 조합하는 중에는 아무 키도 듣지 않는다', async ({
  page,
}) => {
  await openBook(page, 'short');
  const send = (key: string, code: string, init: { ctrlKey?: boolean; isComposing?: boolean }) =>
    page.evaluate(
      ([key, code, init]) => {
        const event = new KeyboardEvent('keydown', {
          key,
          code,
          bubbles: true,
          cancelable: true,
          ...init,
        });
        document.body.dispatchEvent(event);
        return event.defaultPrevented;
      },
      [key, code, init] as const,
    );
  for (const [key, code, ctrlKey] of [
    ['F1', 'F1', false],
    ['F11', 'F11', false],
    ['ㅐ', 'KeyO', true],
    ['ㅅ', 'KeyT', true],
    [' ', 'Space', false],
  ] as const) {
    expect(await send(key, code, { ctrlKey, isComposing: true }), `${code} 조합 중`).toBe(false);
  }
  await expect(page.locator('aside, dialog[open]')).toHaveCount(0);
  expect(await count(page, 'library_pick_files')).toBe(0);
  expect(await count(page, 'window_set_fullscreen')).toBe(0);
  expect(await send('ㅅ', 'KeyT', { ctrlKey: true })).toBe(true);
  await expect(page.getByRole('tab', { name: '목차', exact: true })).toBeVisible();
});

test('글자 칸에서는 글을 고치는 키가 먼저고, 나머지 단축키는 그대로 듣는다', async ({ page }) => {
  await openBook(page, `short&at=${middle}`);
  await page.keyboard.press('Control+f');
  const field = page.getByRole('textbox', { name: '찾을 말' });
  await field.fill('달 지도');
  const start = await spot(page);
  // macOS의 Chromium은 Home·End로 커서를 옮기지 않아, 칸에 그대로 넘기는지만 본다.
  const left = await page.evaluate(() =>
    ['Home', 'End', 'ArrowLeft', 'ArrowRight'].filter((key) =>
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
      ),
    ),
  );
  expect(left).toEqual(['Home', 'End', 'ArrowLeft', 'ArrowRight']);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Space');
  await expect(field).toHaveValue('달 지 도');
  for (const key of ['Control+Home', 'Control+End']) await page.keyboard.press(key);
  await page.waitForTimeout(300);
  expect(await spot(page), '본문은 그대로다').toBe(start);

  await page.keyboard.press('Control+PageDown');
  await expect.poll(() => savedByte(page)).toBe(third.byte);
  await page.keyboard.press('F1');
  await expect(list(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(field).toBeFocused();
});

for (const mode of ['page', 'scroll'] as const) {
  test(`글자 크기는 누르고 있으면 끝까지 가서 멈추고, 읽던 자리는 그대로다: ${mode}`, async ({
    page,
  }) => {
    await openBook(page, `short&at=${middle}`, { 'reader.mode': mode });
    const place = { seg: segments[1].start, para, ch: 0 };
    await page.keyboard.down('Control');
    for (let i = 0; i < 20; i += 1) await page.keyboard.down('=');
    await page.keyboard.up('=');
    await page.keyboard.up('Control');
    await expect.poll(() => size(page)).toBe('32px');
    await expect.poll(() => shows(page, place)).toBe(true);
    await expect(page.locator('html')).toHaveAttribute('data-saved', '{"typo.size":32}');
    for (let i = 0; i < 25; i += 1) await page.keyboard.press('Control+-');
    await expect.poll(() => size(page)).toBe('14px');
    await page.keyboard.press('Control+0');
    await expect.poll(() => size(page)).toBe('19px');
    await expect(page.locator('html')).toHaveAttribute('data-saved', '{"typo.size":null}');
    await expect.poll(() => shows(page, place)).toBe(true);
    expect(await savedByte(page)).toBe(middle);
  });
}

test.describe('단축키 목록', () => {
  test('키 지도의 모든 동작과 키를 구역대로 보인다', async ({ page }) => {
    await page.goto('/app.html?library=6');
    await expect(button(page, '이어 읽기')).toBeFocused();
    await page.keyboard.press('F1');
    await expect(button(page, '닫기').first()).toBeFocused();
    const shown = await list(page)
      .locator('section')
      .evaluateAll((all) =>
        all.map((section) => [
          section.querySelector('h3')!.textContent,
          ...[...section.querySelectorAll('dl > div')].map((row) => [
            row.querySelector('dt')!.textContent,
            [...row.querySelectorAll('.combo')].map((combo) =>
              combo.textContent.replace(/\s+/g, ''),
            ),
          ]),
        ]),
      );
    expect(shown).toEqual([
      ...sections.map(({ section, rows }) => [
        text(`keys.section.${section}`),
        ...rows.map((row) => [
          row.map(({ action }) => text(`keys.${action}`)).join(' · '),
          row.flatMap(({ keys }) => keys),
        ]),
      ]),
      [
        '서재',
        ...shelfKeys.map((row) => [
          row.map(({ name }) => text(`keys.shelf.${name}`)).join(' · '),
          row.flatMap(({ keys }) => [...keys]),
        ]),
      ],
    ]);
    await expect(list(page)).toContainText('한 글자 단축키는 쓰지 않습니다.');
    await page.keyboard.press('Escape');
    await expect(list(page)).toHaveCount(0);
    await expect(button(page, '이어 읽기')).toBeFocused();
  });

  test('떠 있는 동안 뒤의 화면은 키를 듣지 않는다', async ({ page }) => {
    await openBook(page, `short&at=${middle}`);
    const start = await spot(page);
    await page.keyboard.press('F1');
    await expect(list(page)).toBeVisible();
    for (const key of [
      'F1',
      'PageDown',
      'End',
      'Control+t',
      'Control+o',
      'Control+w',
      'Control+=',
    ]) {
      await page.keyboard.press(key);
    }
    await page.waitForTimeout(200);
    await expect(list(page)).toHaveCount(1);
    await expect(page.locator('aside')).toHaveCount(0);
    expect(await count(page, 'library_pick_files')).toBe(0);
    await page.keyboard.press('Escape');
    await expect(list(page)).toHaveCount(0);
    expect(await spot(page)).toBe(start);
    expect(await size(page)).toBe('19px');
    // 닫은 뒤에는 다시 듣는다.
    await page.keyboard.press('PageDown');
    await expect.poll(() => spot(page)).not.toBe(start);
  });

  for (const where of ['서재', '다른 책']) {
    test(`떠 있는 동안 새 책이 열리면 닫히고 그 책을 읽는다: ${where}`, async ({ page }) => {
      // 앱이 켜지며 여는 책이 다 열린 뒤에 누른다. 먼저 누르면 그 책이 목록을 닫는다.
      await page.goto('/app.html?book=short&library=3');
      await expect(page.locator('[data-seg]').first()).toBeAttached();
      if (where === '서재') {
        await page.keyboard.press('Control+w');
        await expect(page.getByRole('heading', { name: '서재', exact: true })).toBeVisible();
      }
      await page.keyboard.press('F1');
      await expect(list(page)).toBeVisible();
      await page.evaluate(() => {
        const detail = { type: 'open_requested', book: 8 };
        dispatchEvent(new CustomEvent('app-event', { detail }));
      });

      await expect(list(page)).toHaveCount(0);
      await expect(page.locator('[data-seg]').first()).toBeAttached();
      await page.evaluate(() => document.fonts.ready);
      const start = await spot(page);
      await page.keyboard.press('PageDown');
      await expect.poll(() => spot(page)).not.toBe(start);
      await page.keyboard.press('F1');
      await expect(list(page)).toBeVisible();
    });
  }

  test('사용자 색으로 읽어도 정해진 테마의 색으로 보인다', async ({ page }) => {
    await openBook(page, 'short', {
      'theme.name': 'custom',
      'theme.follow_os': false,
      'theme.custom': { background: '#102040', text: '#f0f0f0' },
    });
    const colors = (selector: string) =>
      page.locator(selector).evaluate((element) => {
        const { backgroundColor, color } = getComputedStyle(element);
        return [backgroundColor, color];
      });
    await page.keyboard.press('Control+,');
    const sheet = await colors('aside');
    await page.keyboard.press('F1');
    await expect(list(page)).toBeVisible();
    expect(await colors('dialog[open]')).toEqual(sheet);
  });

  test('다른 대화 상자 위에는 뜨지 않는다', async ({ page }) => {
    await page.goto('/app.html?book=short&choose');
    await expect(page.locator('dialog[open]')).toBeVisible();
    await page.keyboard.press('F1');
    await page.waitForTimeout(200);
    await expect(page.locator('dialog[open]')).toHaveCount(1);
    await expect(list(page)).toHaveCount(0);
  });

  test('막대와 서랍에서 열어도 닫으면 있던 곳으로 돌아온다', async ({ page }) => {
    await openBook(page, 'short');
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowRight');
    await expect(button(page, '서재')).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(button(page, '목차')).toBeFocused();
    await page.keyboard.press('F1');
    await expect(list(page)).toBeVisible();
    // 막대가 저절로 숨는 3초보다 오래 본다.
    await page.waitForTimeout(3_600);
    await page.keyboard.press('Escape');
    await expect(button(page, '목차')).toBeFocused();

    await page.keyboard.press('Enter');
    const row = page.locator('aside ol :focus');
    await expect(row).toHaveCount(1);
    await page.keyboard.press('F1');
    await expect(button(page, '닫기').last()).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(list(page)).toHaveCount(0);
    await expect(row, '서랍은 그대로 열려 있다').toHaveCount(1);

    await expect(page.locator('dialog')).toHaveCount(0);
    // 목록의 글을 누르면 초점이 대화 상자를 떠난다. 그때의 Esc도 목록만 닫는다.
    await page.keyboard.press('F1');
    await list(page).getByText('한 글자 단축키는 쓰지 않습니다.').click();
    await page.keyboard.press('Escape');
    await expect(list(page)).toHaveCount(0);
    await expect(page.locator('aside')).toHaveCount(1);
  });

  test('작은 창에서는 한 열이고, 키보드로 끝까지 볼 수 있다', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/app.html?library=6');
    await expect(button(page, '이어 읽기')).toBeFocused();
    await page.keyboard.press('F1');
    const columns = () =>
      list(page)
        .locator('section')
        .evaluateAll(
          (all) => new Set(all.map((each) => Math.round(each.getBoundingClientRect().left))).size,
        );
    await expect.poll(columns).toBe(2);
    await page.setViewportSize({ width: 800, height: 600 });
    await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
    await expect.poll(columns).toBe(1);
    await page.keyboard.press('Tab');
    await expect(button(page, '키 바꾸기')).toBeFocused();
    await expect(button(page, '키 바꾸기')).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Tab');
    await expect(button(page, '닫기').last()).toBeFocused();
    await expect(button(page, '닫기').last()).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Shift+Tab');
    await expect(button(page, '닫기').first()).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('PageDown');
    await expect.poll(() => list(page).evaluate(({ scrollTop }) => scrollTop)).toBeGreaterThan(100);
  });
});

for (const scale of [1.25, 1.5]) {
  scaledTest.describe(`화면 배율 ${scale * 100}%`, () => {
    scaledTest.use({ scale });
    scaledTest('스크롤 모드의 책 끝에서 다음 쪽 키로 다음 파일을 연다', async ({ page }) => {
      // 글자 크기마다 끝에서 남는 소수가 다르다.
      for (const fontSize of [17, 18, 19, 20, 21, 22]) {
        const settings = { 'reader.mode': 'scroll', 'typo.size': fontSize };
        await page.goto(
          `/app.html?book=short&open=7&works&settings=${encodeURIComponent(JSON.stringify(settings))}`,
        );
        await expect(page.locator('[data-seg]').first()).toBeAttached();
        await page.keyboard.press('Control+End');
        await expect(button(page, '이어 읽기')).toBeVisible();
        await expect(async () => {
          await page.keyboard.press('PageDown');
          await page.waitForTimeout(100);
          expect(await count(page, 'reader_open'), `글자 ${fontSize}px`).toBe(2);
        }).toPass({ timeout: 3_000 });
      }
    });
  });
}
