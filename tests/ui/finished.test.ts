// 마지막 글까지 읽은 책의 100%와 "다 읽음"(#221). 이름 앞의 번호는 이슈의 "입력 → 기대 결과" 표의 줄이다.
import type { Page } from '@playwright/test';
import { mockBook } from '../../src/lib/ipc/mock/reader';
import type { Settings } from '../../src/lib/ipc/types/Settings';
import { change, openBook, press, shows, spot, visible } from './reading';
import { expect, test } from './screens';

type Setup = Partial<Settings>;
const oneColumn: Setup = { 'reader.columns': '1' };
const twoColumns: Setup = { 'reader.columns': '2' };
const scroll: Setup = { 'reader.mode': 'scroll' };
const views = [
  ['한 단', 960, oneColumn],
  ['두 단', 1600, twoColumns],
  ['스크롤', 960, scroll],
] as const satisfies [string, number, Setup][];

/** 서재에도 있는 새 책. 한 번도 읽지 않았다. */
const BOOK = 4;
const TITLE = '별을 세는 밤';

const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });
const card = (page: Page) => page.getByRole('region', { name: /^이어 읽기 / });
const entry = (page: Page, title = TITLE) =>
  page.getByRole('listitem').filter({ has: page.getByText(title, { exact: true }) });
const status = (page: Page, title = TITLE) => entry(page, title).locator('.status');
/** 읽기 화면 아래의 %. */
const percent = async (page: Page) =>
  Number(/(\d+)%/.exec(await page.locator('main > p').innerText())![1]);
const send = (page: Page, name: string, detail?: unknown) =>
  page.evaluate(([name, detail]) => dispatchEvent(new CustomEvent(name as string, { detail })), [
    name,
    detail,
  ] as const);

/** 책의 마지막 글자. */
function lastLetter(shape: string) {
  const { start: seg, paragraphs } = mockBook(shape).segments.at(-1)!;
  const para = paragraphs.length - 1;
  return { seg, para, ch: paragraphs[para].t.length - 1 };
}
const atEnd = (page: Page, shape: string) => shows(page, lastLetter(shape));

/** 서재의 새 책을 `at`에서 연다. */
const open = (page: Page, shape: string, at: number, settings: Setup, query = '') =>
  openBook(page, `${shape}&library=6&open=${BOOK}&at=${at}${query}`, settings);

async function toLibrary(page: Page) {
  await page.keyboard.press('Control+w');
  await expect(page.getByRole('heading', { name: '서재', exact: true })).toBeVisible();
}

const scrollTop = (page: Page) => page.locator('.scroller').evaluate((each) => each.scrollTop);

/** 다음 쪽이나 다음 화면으로 하나 넘긴다. */
async function turn(page: Page, settings: Setup) {
  if (settings['reader.mode'] !== 'scroll') return press(page, 'PageDown');
  const before = await scrollTop(page);
  // 다음 조각이 붙기 전이면 내려갈 곳이 없을 수 있어 움직일 때까지 누른다.
  await expect(async () => {
    await page.keyboard.press('PageDown');
    await expect.poll(() => scrollTop(page), { timeout: 1000 }).toBeGreaterThan(before);
  }).toPass();
}

/** 마지막 글자가 보일 때까지 넘기고, 넘긴 횟수를 돌려준다. */
async function readToEnd(page: Page, shape: string, settings: Setup): Promise<number> {
  for (let turns = 0; turns < 60; turns += 1) {
    if (await atEnd(page, shape)) return turns;
    await turn(page, settings);
  }
  throw new Error('마지막 글자가 나오지 않는다');
}

/** 서재, 책 정보, 이어 읽기 카드가 모두 "다 읽음"이다. */
async function expectFinished(page: Page) {
  await expect(status(page)).toHaveText('다 읽음');
  await expect(entry(page).locator('.bar'), '진행 선').toHaveCount(0);
  await expect(card(page)).toContainText(TITLE);
  await expect(card(page)).toContainText(/다 읽음 · 오늘 .+에 읽음/);
  await expect(card(page)).not.toContainText('%');
  await button(page, `${TITLE} 책 정보`).click();
  const panel = page.getByRole('complementary', { name: '책 정보' });
  await expect(panel.getByText('다 읽음', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
}

/** 서재와 이어 읽기 카드가 99% 이하이고 "다 읽음"이 아니다. */
async function expectUnfinished(page: Page, least = 0) {
  await expect(status(page)).toHaveText(/^\d{1,2}% · 오늘$/);
  expect(parseInt(await status(page).innerText())).toBeGreaterThanOrEqual(least);
  await expect(card(page)).toContainText(TITLE);
  await expect(card(page)).toContainText(/(^|\D)\d{1,2}% · 오늘/);
  await expect(card(page)).not.toContainText('다 읽음');
}

/** 앱이 다 읽은 것으로 저장한 책. */
const savedAsFinished = (page: Page) =>
  page.evaluate(() => JSON.parse(document.documentElement.dataset.shelf!).finished as number[]);

const short = mockBook('short');
/** 마지막 장의 앞쪽. */
const lastChapter = short.toc.items.at(-1)!.byte;
/** 책의 끝에서 몇 쪽 앞. */
const nearEnd = (shape: string, bytes: number) => mockBook(shape).size - bytes;

for (const [name, width, settings] of views) {
  test.describe(name, () => {
    test.use({ viewport: { width, height: 720 } });

    test('1·2·3 끝까지 넘겨 마지막 글이 보이면 100%이고 "다 읽음"이다', async ({ page }) => {
      await open(page, 'short', lastChapter, settings);
      expect(await percent(page)).toBeLessThanOrEqual(99);
      expect(await readToEnd(page, 'short', settings)).toBeGreaterThan(0);
      await expect.poll(() => percent(page)).toBe(100);
      await toLibrary(page);
      await expectFinished(page);
    });

    test('5 마지막 바로 앞 쪽까지만 읽으면 99.5%를 넘어도 99%다', async ({ page }) => {
      const at = nearEnd('full', 12_000);
      // 끝까지 몇 번 넘겨야 하는지 먼저 센다. 다시 열면 목은 처음 상태다.
      await open(page, 'full', at, settings);
      const turns = await readToEnd(page, 'full', settings);
      expect(turns).toBeGreaterThan(1);

      await open(page, 'full', at, settings);
      for (let i = 1; i < turns; i += 1) await turn(page, settings);
      expect(await atEnd(page, 'full')).toBe(false);
      await expect.poll(() => percent(page)).toBe(99);
      await toLibrary(page);
      await expectUnfinished(page, 99);
    });

    test('6 한 화면에 다 들어가는 책은 열기만 해도 100%이고 "다 읽음"이다', async ({ page }) => {
      await open(page, 'lighthouse', 0, settings);
      expect(await atEnd(page, 'lighthouse')).toBe(true);
      await expect.poll(() => percent(page)).toBe(100);
      await toLibrary(page);
      await expectFinished(page);
    });

    test('8 다 읽고 앞으로 돌아가면 %만 내려가고 "다 읽음"은 남는다', async ({ page }) => {
      await open(page, 'short', lastChapter, settings);
      await readToEnd(page, 'short', settings);
      await expect.poll(() => percent(page)).toBe(100);
      await page.keyboard.press('Control+Home');
      await expect.poll(() => percent(page)).toBe(0);
      await toLibrary(page);
      await expectFinished(page);
    });

    test('9 다 읽은 책을 다시 열면 보던 쪽이 나온다', async ({ page }) => {
      const reopen = async () => {
        await toLibrary(page);
        await button(page, `${TITLE} 다 읽음`).dblclick();
        await expect(page.locator('[data-seg]').first()).toBeAttached();
      };
      await open(page, 'short', lastChapter, settings);
      await readToEnd(page, 'short', settings);
      await expect.poll(() => percent(page)).toBe(100);
      await reopen();
      await expect.poll(() => atEnd(page, 'short')).toBe(true);
      await expect.poll(() => percent(page)).toBe(100);

      await page.keyboard.press('Control+Home');
      await expect.poll(() => percent(page)).toBe(0);
      await reopen();
      await expect.poll(async () => (await visible(page)).text.slice(0, 3)).toBe('제1화');
      expect(await percent(page)).toBe(0);
    });

    test('10 마지막 글이 보이자마자 책을 닫아도 "다 읽음"이다', async ({ page }) => {
      await open(page, 'short', lastChapter, settings, '&save_ms=300');
      await readToEnd(page, 'short', settings);
      await page.keyboard.press('Control+w');
      await expect(status(page)).toHaveText('다 읽음');
    });

    test('10 마지막 글이 보이자마자 앱을 닫아도 "다 읽음"으로 저장한다', async ({ page }) => {
      await open(page, 'short', lastChapter, settings, '&save_ms=300');
      await readToEnd(page, 'short', settings);
      await send(page, 'app-event', { type: 'close_requested' });
      await expect(page.locator('html')).toHaveAttribute('data-reads', /close_ready/);
      expect(await savedAsFinished(page)).toContain(BOOK);
    });

    test('11 글자를 키워 마지막 글이 밀려나면 %만 내려간다', async ({ page }) => {
      await open(page, 'short', lastChapter, settings);
      await readToEnd(page, 'short', settings);
      await expect.poll(() => percent(page)).toBe(100);
      await change(page, { 'typo.size': 32, 'typo.line_height': 2.4 });
      await expect.poll(() => atEnd(page, 'short')).toBe(false);
      await expect.poll(() => percent(page)).toBeLessThanOrEqual(99);
      await toLibrary(page);
      await expectFinished(page);
    });

    test('11 창을 줄여 마지막 글이 밀려나면 %만 내려간다', async ({ page }) => {
      await open(page, 'short', lastChapter, settings);
      await readToEnd(page, 'short', settings);
      await expect.poll(() => percent(page)).toBe(100);
      await page.setViewportSize({ width, height: 260 });
      await expect.poll(() => atEnd(page, 'short')).toBe(false);
      await expect.poll(() => percent(page)).toBeLessThanOrEqual(99);
      await page.setViewportSize({ width, height: 720 });
      await toLibrary(page);
      await expectFinished(page);
    });

    test('12 글자를 줄여 마지막 글이 보이면 넘기지 않아도 100%다', async ({ page }) => {
      await page.setViewportSize({ width, height: 1400 });
      await open(page, 'short', lastChapter, { ...settings, 'typo.size': 32 });
      expect(await atEnd(page, 'short')).toBe(false);
      expect(await percent(page)).toBeLessThanOrEqual(99);
      await change(page, { 'typo.size': 14, 'typo.line_height': 1.4, 'typo.margin': 'narrow' });
      await expect.poll(() => atEnd(page, 'short')).toBe(true);
      await expect.poll(() => percent(page)).toBe(100);
      await toLibrary(page);
      await expectFinished(page);
    });

    test('12 창을 키워 마지막 글이 보이면 넘기지 않아도 100%다', async ({ page }) => {
      await open(page, 'short', lastChapter, { ...settings, 'typo.size': 14 });
      expect(await atEnd(page, 'short')).toBe(false);
      expect(await percent(page)).toBeLessThanOrEqual(99);
      await page.setViewportSize({ width, height: 2600 });
      await expect.poll(() => atEnd(page, 'short')).toBe(true);
      await expect.poll(() => percent(page)).toBe(100);
      await toLibrary(page);
      await expectFinished(page);
    });
  });
}

/** 장이 짧아 마지막 장으로 가면 마지막 글이 바로 보인다. */
const brief = mockBook('brief');
const lastParagraph = brief.segments.at(-1)!.paragraphs.at(-1)!;
/** 마지막 문단에만 있는 글. */
const landmark = /\d+번째 밤이었다/.exec(lastParagraph.t)![0];

async function closeDrawer(page: Page) {
  if (await page.locator('aside').count()) await page.keyboard.press('Escape');
  await expect(page.locator('aside')).toHaveCount(0);
}

/** 마지막 글로 건너뛰는 방법. 서랍을 열었으면 닫는다. */
const jumps: Record<string, (page: Page) => Promise<void>> = {
  'Ctrl+End': (page) => page.keyboard.press('Control+End'),
  목차: async (page) => {
    await page.keyboard.press('Control+t');
    await page.locator('aside ol').getByRole('button', { name: '제12화 12번째 정류장' }).click();
    await closeDrawer(page);
  },
  북마크: async (page) => {
    await page.keyboard.press('Control+Shift+B');
    await page.locator('aside .go').click();
    await closeDrawer(page);
  },
  '검색 결과': async (page) => {
    await page.keyboard.press('Control+f');
    await page.getByRole('textbox', { name: '찾을 말' }).fill(landmark);
    await page.keyboard.press('Enter');
    await page.locator('aside li button').click();
    await closeDrawer(page);
  },
};

/** 둘째 장을 읽다가 마지막 글로 건너뛴다. */
async function jumpToEnd(page: Page, settings: Setup, jump: (page: Page) => Promise<void>) {
  await open(page, 'brief', brief.toc.items[1].byte, settings, `&marks=${lastParagraph.b}`);
  expect(await atEnd(page, 'brief')).toBe(false);
  await jump(page);
  await expect.poll(() => atEnd(page, 'brief')).toBe(true);
  await expect.poll(() => percent(page)).toBe(100);
}

for (const [name, width, settings] of views) {
  test.describe(`건너뛰기, ${name}`, () => {
    test.use({ viewport: { width, height: 720 } });

    for (const [how, jump] of Object.entries(jumps)) {
      // Ctrl+End는 돌아올 자리를 남기지 않는다. 앞으로 옮기는 것은 아래에서 본다.
      if (how !== 'Ctrl+End')
        test(`7a ${how}로 끝을 보고 원래 자리로 돌아오면 "다 읽음"이 아니다`, async ({ page }) => {
          await jumpToEnd(page, settings, jump);
          await page.keyboard.press('Alt+ArrowLeft');
          await expect.poll(() => percent(page)).toBeLessThan(50);
          const left = await percent(page);
          await toLibrary(page);
          await expectUnfinished(page);
          await expect(status(page)).toHaveText(`${left}% · 오늘`);
        });

      test(`7b ${how}로 끝에 간 채로 책을 닫으면 "다 읽음"이다`, async ({ page }) => {
        await jumpToEnd(page, settings, jump);
        await toLibrary(page);
        await expectFinished(page);
      });
    }

    for (const key of ['PageUp', 'Control+Home']) {
      test(`7a 끝으로 건너뛰었다가 ${key}로 앞으로 가면 "다 읽음"이 아니다`, async ({ page }) => {
        await jumpToEnd(page, settings, jumps['Ctrl+End']);
        await page.keyboard.press(key);
        await expect.poll(() => atEnd(page, 'brief')).toBe(false);
        await expect.poll(() => percent(page)).toBeLessThanOrEqual(99);
        await toLibrary(page);
        await expectUnfinished(page);
      });
    }

    test('7b 끝으로 건너뛴 채로 앱을 닫으면 "다 읽음"으로 저장한다', async ({ page }) => {
      await jumpToEnd(page, settings, jumps['Ctrl+End']);
      expect(await savedAsFinished(page), '보기만 했다').not.toContain(BOOK);
      await send(page, 'app-event', { type: 'close_requested' });
      await expect(page.locator('html')).toHaveAttribute('data-reads', /close_ready/);
      expect(await savedAsFinished(page)).toContain(BOOK);
    });

    test('7c 마지막 장의 처음으로 건너뛴 뒤 넘겨 읽으면 "다 읽음"이 남는다', async ({ page }) => {
      await open(page, 'short', 0, settings);
      await page.keyboard.press('Control+t');
      await page.locator('aside ol').getByRole('button', { name: '제3화 3번째 정류장' }).click();
      await closeDrawer(page);
      await expect.poll(() => percent(page)).toBeGreaterThan(60);
      expect(await readToEnd(page, 'short', settings)).toBeGreaterThan(0);
      await expect.poll(() => percent(page)).toBe(100);
      await page.keyboard.press('Control+Home');
      await expect.poll(() => percent(page)).toBe(0);
      await toLibrary(page);
      await expectFinished(page);
    });

    test('7c 끝으로 건너뛰었다가 앞 쪽부터 다시 읽어 끝에 닿으면 "다 읽음"이다', async ({
      page,
    }) => {
      await jumpToEnd(page, settings, jumps['Ctrl+End']);
      await page.keyboard.press('PageUp');
      await expect.poll(() => atEnd(page, 'brief')).toBe(false);
      await expect.poll(() => percent(page)).toBeLessThanOrEqual(99);
      await readToEnd(page, 'brief', settings);
      await expect.poll(() => percent(page)).toBe(100);
      await page.keyboard.press('Control+Home');
      await expect.poll(() => percent(page)).toBe(0);
      await toLibrary(page);
      await expectFinished(page);
    });
  });
}

/** 그 장의 첫 글자가 보인다. 스크롤 모드에서는 앞 장의 끝줄이 위에 조금 걸칠 수 있다. */
const startShown = (page: Page, chapter: number) =>
  shows(page, { seg: short.segments[chapter].start, para: 0, ch: 0 });

/** 둘째 장을 읽다가 목차에서 마지막 장으로 건너뛴다. 끝은 아직 보이지 않고, 서랍은 열려 있다. */
async function jumpToLastChapter(page: Page, settings: Setup) {
  await open(page, 'short', short.toc.items[1].byte, settings);
  expect(await atEnd(page, 'short')).toBe(false);
  await page.keyboard.press('Control+t');
  await page.locator('aside ol').getByRole('button', { name: '제3화 3번째 정류장' }).click();
  await expect.poll(() => percent(page)).toBeGreaterThan(60);
  await expect.poll(() => startShown(page, 2)).toBe(true);
  expect(await atEnd(page, 'short'), '건너뛴 화면에 끝이 없다').toBe(false);
}

const small: Setup = { 'typo.size': 14, 'typo.line_height': 1.4, 'typo.margin': 'narrow' };
interface Reveal {
  name: string;
  size: [number, number];
  settings: Setup;
  /** 넘기지 않고 배치만 바꿔 끝을 보이게 한다. */
  reveal: (page: Page) => Promise<void>;
  /** 배치를 되돌려 끝을 다시 감춘다. */
  hide: (page: Page) => Promise<unknown>;
}
const reveals: Reveal[] = [
  {
    name: '서랍을 닫아, 두 단',
    size: [1300, 1000],
    settings: { ...twoColumns, 'typo.size': 14 },
    reveal: closeDrawer,
    hide: async (page) => {
      await page.keyboard.press('Control+t');
      await expect(page.locator('aside')).toBeVisible();
    },
  },
  ...views.flatMap(([name, width, settings]): Reveal[] => [
    {
      name: `창을 키워, ${name}`,
      size: [width, 720],
      settings: { ...settings, 'typo.size': 14 },
      reveal: async (page) => {
        await closeDrawer(page);
        expect(await atEnd(page, 'short')).toBe(false);
        await page.setViewportSize({ width, height: 2600 });
      },
      hide: (page) => page.setViewportSize({ width, height: 720 }),
    },
    {
      name: `글자를 줄여, ${name}`,
      size: [width, 1400],
      settings: { ...settings, 'typo.size': 32 },
      reveal: async (page) => {
        await closeDrawer(page);
        expect(await atEnd(page, 'short')).toBe(false);
        await change(page, small);
      },
      hide: (page) => change(page, { 'typo.size': 32 }),
    },
  ]),
];

for (const { name, size, settings, reveal, hide } of reveals) {
  test.describe(`건너뛴 뒤 끝이 보이게 됨: ${name}`, () => {
    test.use({ viewport: { width: size[0], height: size[1] } });

    test.beforeEach(async ({ page }) => {
      await jumpToLastChapter(page, settings);
      await reveal(page);
      await expect.poll(() => atEnd(page, 'short')).toBe(true);
      await expect.poll(() => percent(page)).toBe(100);
    });

    test('7a 원래 자리로 돌아와 닫으면 "다 읽음"이 아니다', async ({ page }) => {
      await page.keyboard.press('Alt+ArrowLeft');
      await expect.poll(() => startShown(page, 1)).toBe(true);
      expect(await atEnd(page, 'short'), '돌아온 화면에 끝이 없다').toBe(false);
      await expect.poll(() => percent(page)).toBe(33);
      await toLibrary(page);
      await expect(status(page)).toHaveText('33% · 오늘');
      await expectUnfinished(page);
    });

    test('7b 끝이 보이는 채로 닫으면 "다 읽음"이다', async ({ page }) => {
      await toLibrary(page);
      await expectFinished(page);
    });

    test('7c 끝이 다시 가린 뒤 이어 읽어 끝에 닿으면 "다 읽음"이 남는다', async ({ page }) => {
      await hide(page);
      await expect.poll(() => atEnd(page, 'short')).toBe(false);
      await expect.poll(() => percent(page)).toBeLessThanOrEqual(99);
      await closeDrawer(page);
      // 서랍은 닫으면 끝이 도로 보인다. 앞 쪽부터 읽는다.
      if (await atEnd(page, 'short')) await page.keyboard.press('PageUp');
      await expect.poll(() => atEnd(page, 'short')).toBe(false);
      expect(await readToEnd(page, 'short', settings)).toBeGreaterThan(0);
      await expect.poll(() => percent(page)).toBe(100);
      await page.keyboard.press('Control+Home');
      await expect.poll(() => percent(page)).toBe(0);
      await toLibrary(page);
      await expectFinished(page);
    });
  });
}

/** 스크롤 모드에서 마지막 줄의 아래쪽이 화면 아래로 `hidden`px 가리게 둔다. */
const hideLastLine = (page: Page, hidden: number) =>
  page.evaluate((hidden) => {
    const scroller = document.querySelector('.scroller')!;
    const last = [...document.querySelectorAll('[data-seg] [data-p]:last-child')].at(-1)!;
    const range = document.createRange();
    range.selectNodeContents(last);
    const { bottom } = [...range.getClientRects()].at(-1)!;
    scroller.scrollTop += bottom - scroller.getBoundingClientRect().bottom - hidden;
  }, hidden);

test('4 스크롤 모드에서 마지막 줄이 가려 있으면 99%를 넘지 않는다', async ({ page }) => {
  await open(page, 'full', nearEnd('full', 5000), scroll);
  await expect.poll(() => percent(page)).toBeGreaterThanOrEqual(99);
  // 줄의 절반쯤이 가린다.
  await hideLastLine(page, 12);
  await expect.poll(() => scrollTop(page)).toBeGreaterThan(0);
  await expect.poll(async () => (await visible(page)).cut).not.toBe('');
  expect(await atEnd(page, 'full')).toBe(false);
  await expect.poll(() => percent(page)).toBe(99);
  await toLibrary(page);
  await expectUnfinished(page, 99);

  await button(page, new RegExp(`^${TITLE} 99%`)).dblclick();
  await expect(page.locator('[data-seg]').first()).toBeAttached();
  await readToEnd(page, 'full', scroll);
  await expect.poll(() => percent(page)).toBe(100);
  await toLibrary(page);
  await expectFinished(page);
});

test('14 장의 마지막 쪽이어도 뒤에 장이 남았으면 100%가 아니다', async ({ page }) => {
  // 장마다 한 쪽이라, 뒤에서 둘째 장은 99.9%를 넘는다.
  const { segments } = mockBook('many');
  await open(page, 'many', segments.at(-2)!.start, oneColumn);
  await expect.poll(async () => (await visible(page)).text).toContain('제4999화');
  expect(await percent(page)).toBe(99);
  await toLibrary(page);
  await expectUnfinished(page, 99);
});

for (const [name, settings] of [
  ['한 단', oneColumn],
  ['두 단', twoColumns],
] as const) {
  test(`14 End로 장의 끝에 가도 뒤에 장이 있으면 "다 읽음"이 아니다: ${name}`, async ({ page }) => {
    await open(page, 'short', short.toc.items[1].byte, settings);
    const before = await spot(page);
    await page.keyboard.press('End');
    await expect.poll(() => spot(page)).not.toBe(before);
    expect(await percent(page)).toBeLessThanOrEqual(99);
    await toLibrary(page);
    await expectUnfinished(page);
  });
}

const [first, , third] = ['1-100화', '101-200화', '201-250화'].map(
  (part) => `소금바람 연대기 ${part}`,
);
const WORK = '소금바람 연대기';
const workPanel = (page: Page) => page.getByRole('complementary', { name: '작품 정보' });
const volume = (page: Page, book: number) => workPanel(page).locator(`[data-volume="${book}"]`);

test('15·17 작품의 첫 파일을 다 읽으면 카드까지 100%이고, 그 파일만 "다 읽음"이다', async ({
  page,
}) => {
  await openBook(page, `short&library=6&works&open=7&at=${lastChapter}`, oneColumn);
  await readToEnd(page, 'short', oneColumn);
  await expect.poll(() => percent(page)).toBe(100);
  await page.keyboard.press('PageDown');
  await expect(page.getByRole('region', { name: '다음 파일 이어 읽기' })).toContainText(first);
  expect(await percent(page)).toBe(100);

  await toLibrary(page);
  await expect(status(page, WORK)).toHaveText(/1\/3 파일 · \d{1,2}%$/);
  await button(page, `${WORK} 작품 정보`).click();
  await expect(volume(page, 7)).toContainText('다 읽음');
  await expect(volume(page, 9)).toContainText('안 읽음');
});

test('16 작품의 마지막 파일을 다 읽으면 작품도 "다 읽음"이고, 첫 파일로 돌아가도 남는다', async ({
  page,
}) => {
  await openBook(page, `short&library=6&works&open=9&at=${lastChapter}`, oneColumn);
  await readToEnd(page, 'short', oneColumn);
  await expect.poll(() => percent(page)).toBe(100);
  await toLibrary(page);
  await expect(status(page, WORK)).toContainText('3/3 파일 · 다 읽음');
  await expect(entry(page, WORK).locator('.bar')).toHaveCount(0);
  await expect(card(page)).toContainText('다 읽음 · 오늘');
  await expect(card(page)).not.toContainText('%');

  await button(page, `${WORK} 작품 정보`).click();
  await expect(volume(page, 9)).toContainText(third);
  await expect(volume(page, 9)).toContainText('다 읽음');
  await button(page, `${first} 열기`).dblclick();
  await expect(page.locator('[data-seg]').first()).toBeAttached();
  await page.keyboard.press('Control+Home');
  await expect.poll(() => percent(page)).toBe(0);
  await toLibrary(page);
  await expect(status(page, WORK)).toContainText('1/3 파일 · 다 읽음');
  await expect(entry(page, WORK).locator('.bar')).toHaveCount(0);
});

test('19 다 읽은 책의 이어 읽기 카드는 진행 막대가 가득 찬다', async ({ page }) => {
  await open(page, 'lighthouse', 0, oneColumn);
  await toLibrary(page);
  await expect(card(page)).toContainText(/다 읽음 · 오늘 .+에 읽음/);
  const filled = await card(page)
    .locator('.bar')
    .evaluate((bar) => {
      const inner = bar.firstElementChild!.getBoundingClientRect().width;
      return inner / bar.getBoundingClientRect().width;
    });
  expect(filled).toBeCloseTo(1, 2);
});

test('21 다 읽은 뒤 줄 잇기를 바꿔도 "다 읽음"이 남고 %는 새 글에서 정한다', async ({ page }) => {
  await open(page, 'short', lastChapter, oneColumn);
  await readToEnd(page, 'short', oneColumn);
  await expect.poll(() => percent(page)).toBe(100);
  await page.keyboard.press('Control+Home');
  await expect.poll(() => percent(page)).toBe(0);
  await page.keyboard.press('Control+,');
  await page.getByRole('switch', { name: '끊긴 줄 이어 붙이기' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-shelf', /"unwrap":false/);
  await page.keyboard.press('Escape');
  expect(await percent(page)).toBeLessThanOrEqual(99);
  await toLibrary(page);
  await expectFinished(page);
});

test('22 읽는 동안 파일이 바뀌었으면 마지막 쪽에 가도 "다 읽음"이 아니다', async ({ page }) => {
  await open(page, 'short', lastChapter, oneColumn);
  await send(page, 'replace-file');
  await readToEnd(page, 'short', oneColumn);
  await send(page, 'book-event', { type: 'file_changed' });
  const dialog = page.getByRole('dialog', { name: '읽는 동안 파일이 바뀌었습니다.' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await toLibrary(page);
  await expectUnfinished(page);
});

test('20 후보 고르기에서 다 읽은 책은 % 대신 "다 읽음"이고, 나머지는 99%를 넘지 않는다', async ({
  page,
}) => {
  await page.goto('/app.html?book=short&choose=finished');
  const row = (name: string) =>
    page.locator('dialog label').filter({ has: page.getByText(name, { exact: true }) });
  await expect(row('달빛 정류장')).toContainText(/다 읽음 · /);
  await expect(row('달빛 정류장')).not.toContainText('%');
  await expect(row('달빛 정류장(개정판)')).toContainText(/(^|\D)99% · /);
  await expect(row('달빛 정류장(개정판)')).not.toContainText('다 읽음');
});
