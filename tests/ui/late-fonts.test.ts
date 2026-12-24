// 앱에 넣은 글꼴이 본문보다 늦게 와도 글꼴이 먼저 온 때와 같은 자리에 있는지 본다(#150).
import type { Page } from '@playwright/test';
import { mockBook } from '../../src/lib/ipc/mock/reader';
import type { Settings } from '../../src/lib/ipc/types/Settings';
import { change, lastSaved, visible } from './reading';
import { expect, test } from './screens';

/**
 * 본문 글꼴이 올 때까지 쓰는 글꼴. OS에 어떤 글꼴이 있든 같게 배치되도록 앱에 넣은 파일로 만들고 폭과 높이만
 * 바꾼다. 좁은 글꼴은 한글 글꼴이 없는 환경이고, 맑은 고딕의 값은 글꼴 파일에 적힌 것이다(한글의 폭 1em,
 * 마루 부리는 0.97em).
 */
const stand = {
  '좁은 글꼴': 'size-adjust: 60%;',
  '맑은 고딕': 'size-adjust: 103%; ascent-override: 106%; descent-override: 23%;',
};
/** 본문 글꼴보다 훨씬 큰 글꼴. 본문 글꼴이 오면 글이 줄어든다. */
const large = { '큰 글꼴': 'size-adjust: 300%;' };
type Stand = keyof typeof stand | keyof typeof large;
const BODY = /MaruBuri-Regular/;

const settled = (page: Page) => page.waitForTimeout(450);
const card = (page: Page) => page.getByRole('region', { name: '다음 파일 이어 읽기' });
const send = (page: Page, detail: unknown) =>
  page.evaluate((detail) => dispatchEvent(new CustomEvent('app-event', { detail })), detail);

/** 책 7이 읽던 위치와 위치를 저장한 횟수. */
const saved = (page: Page) =>
  page.evaluate(() => {
    const { shelf, reads } = document.documentElement.dataset;
    return {
      byte: (JSON.parse(shelf!) as { positions: Record<number, number> }).positions[7],
      saves: (JSON.parse(reads!) as [string][]).filter(([name]) => name === 'save').length,
    };
  });

const address = (at: number, settings: Partial<Settings>, more = '') =>
  `works&at=${at}${more}&settings=${encodeURIComponent(JSON.stringify(settings))}`;

type Shape = 'short' | 'full';

/** 서재에서 `load`로 글꼴을 불러 둔 뒤 책 7을 연다. */
async function openFromLibrary(page: Page, query: string, load: () => Promise<number>) {
  await page.goto(`/app.html?library=6&open=7&${query}`);
  await expect(page.getByRole('heading', { name: '서재', exact: true })).toBeVisible();
  expect(await page.evaluate(load)).toBeGreaterThan(0);
  await send(page, { type: 'open_requested', book: 7 });
  await expect(page.locator('[data-seg]').first()).toBeAttached();
  await settled(page);
}

const openWithFonts = (page: Page, at: number, settings: Partial<Settings>, shape = 'short') =>
  openFromLibrary(page, `shape=${shape}&${address(at, settings)}`, async () => {
    const faces = [...document.fonts].map((face) => face.load());
    return (await Promise.all(faces)).length;
  });

/** 앱에 넣은 글꼴을 붙잡아 두고 책 7을 연다. 돌려준 함수를 부르면 이름이 맞는 글꼴이 온다. */
async function openWithoutFonts(
  page: Page,
  instead: Stand,
  at: number,
  settings: Partial<Settings>,
  { shape = 'short', more = '' }: { shape?: Shape; more?: string } = {},
) {
  const held: { url: string; go: () => void }[] = [];
  const arrived: RegExp[] = [];
  await page.route(/\.(otf|woff2)$/, async (route) => {
    const url = route.request().url();
    if (!arrived.some((name) => name.test(url)))
      await new Promise<void>((go) => held.push({ url, go }));
    await route.continue();
  });
  await page.route(/\.css$/, async (route) => {
    const response = await route.fetch();
    const face = `@font-face {
      font-family: 'Noto Serif KR';
      src: url('/fonts/maruburi/MaruBuri-Regular.otf?instead');
      ${{ ...stand, ...large }[instead]}
    }`;
    await route.fulfill({ response, body: `${await response.text()}\n${face}` });
  });
  // 앞에 적힌 글꼴을 기다리는 동안에는 브라우저가 이 글꼴을 받지 않는다. 책을 열기 전에 불러 둔다.
  await openFromLibrary(page, `shape=${shape}&${address(at, settings, more)}`, async () => {
    return (await document.fonts.load("18px 'Noto Serif KR'", '가')).length;
  });
  return async (name: RegExp) => {
    arrived.push(name);
    for (const { url, go } of held) if (name.test(url)) go();
    await page.evaluate(
      (name) =>
        Promise.all(
          [...document.fonts]
            .filter(({ family, weight, status }) => {
              const file = `${family}-${weight === '600' ? 'SemiBold' : 'Regular'}`;
              return status === 'loading' && new RegExp(name).test(file.replace(/["']/g, ''));
            })
            .map(({ loaded }) => loaded),
        ).then(() => {}),
      name.source,
    );
  };
}

/** 본문 글꼴이 먼저 오고 나머지가 조금 뒤에 온다. */
async function bodyThenRest(page: Page, arrive: (name: RegExp) => Promise<void>) {
  await arrive(BODY);
  await settled(page);
  await arrive(/./);
  await settled(page);
}

for (const instead of Object.keys(stand) as Stand[]) {
  for (const [place, at] of [
    ['가운데', 9_000],
    ['끝', 999_999],
  ] as const) {
    test(`스크롤 모드에서 연 자리가 글꼴이 먼저 온 때와 같다: 책의 ${place}, ${instead}`, async ({
      page,
    }) => {
      const settings = { 'reader.mode': 'scroll' } as const;
      await openWithFonts(page, at, settings);
      const { text } = await visible(page);
      expect(text.length).toBeGreaterThan(50);

      const arrive = await openWithoutFonts(page, instead, at, settings);
      await bodyThenRest(page, arrive);
      expect((await visible(page)).text).toBe(text);
      if (place === '끝') await expect(card(page)).toBeInViewport({ ratio: 1 });
      // 독자가 움직이지 않았다. 저장하면 다음에 다른 곳에서 열린다.
      expect(await saved(page)).toEqual({ byte: at, saves: 0 });
    });
  }

  test(`페이지 모드에서 글꼴이 오자마자 넘겨도 다음 파일 카드가 나온다: ${instead}`, async ({
    page,
  }) => {
    const arrive = await openWithoutFonts(page, instead, 999_999, {});
    await arrive(BODY);
    await page.keyboard.press('PageDown');
    await expect(card(page)).toBeInViewport({ ratio: 1 });
    await arrive(/./);
    await settled(page);
    await expect(card(page)).toBeInViewport({ ratio: 1 });
    expect(await saved(page)).toEqual({ byte: 999_999, saves: 0 });
  });

  for (const [shape, at] of [
    ['short', 11_500],
    ['full', 300_000],
  ] as const) {
    test(`페이지 모드에서 글꼴이 오자마자 넘긴 쪽이 글꼴이 먼저 온 때와 같다: ${shape}, ${instead}`, async ({
      page,
    }) => {
      await openWithFonts(page, at, {}, shape);
      await page.keyboard.press('PageDown');
      await settled(page);
      const { text } = await visible(page);
      const { byte } = await saved(page);
      expect(byte).toBeGreaterThan(at);

      const arrive = await openWithoutFonts(page, instead, at, {}, { shape });
      await arrive(BODY);
      await page.keyboard.press('PageDown');
      await settled(page);
      await arrive(/./);
      await settled(page);
      expect((await visible(page)).text).toBe(text);
      expect(await saved(page)).toEqual({ byte, saves: 1 });
    });
  }

  test(`스크롤하다 멈춘 뒤에 글꼴이 와도 저장한 자리에 있다: ${instead}`, async ({ page }) => {
    const arrive = await openWithoutFonts(page, instead, 0, { 'reader.mode': 'scroll' });
    for (let i = 0; i < 3; i += 1) await page.keyboard.press('PageDown');
    await settled(page);
    const before = await saved(page);
    expect(before.byte).toBeGreaterThan(0);
    const { seg, para, ch } = (await lastSaved(page))!;

    await bodyThenRest(page, arrive);
    expect(await saved(page)).toEqual(before);
    // 저장한 글자가 있는 줄이 맨 위에 있다.
    const top = await page.evaluate(
      ({ seg, para, ch }) => {
        const range = document.createRange();
        const paragraph = document.querySelector(`[data-seg="${seg}"] [data-p="${para}"]`)!;
        const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
        let rest = ch;
        while (walker.nextNode()) {
          const node = walker.currentNode as Text;
          if (rest >= node.length) {
            rest -= node.length;
            continue;
          }
          range.setStart(node, rest);
          range.setEnd(node, rest + 1);
          break;
        }
        const scroller = document.querySelector('.scroller')!.getBoundingClientRect();
        return range.getClientRects()[0].top - scroller.top;
      },
      { seg, para, ch },
    );
    expect(top).toBeGreaterThanOrEqual(-2);
    expect(top).toBeLessThan(30);
  });

  test(`글꼴이 늦게 온 책을 닫고 다시 열어도 같은 자리다: ${instead}`, async ({ page }) => {
    const arrive = await openWithoutFonts(page, instead, 9_000, { 'reader.mode': 'scroll' });
    await bodyThenRest(page, arrive);
    const { text } = await visible(page);
    await page.keyboard.press('Control+w');
    await expect(page.getByRole('heading', { name: '서재', exact: true })).toBeVisible();
    await send(page, { type: 'open_requested', book: 7 });
    await expect(page.locator('.scroller')).toBeVisible();
    await settled(page);
    expect((await visible(page)).text).toBe(text);
    expect((await saved(page)).byte).toBe(9_000);
  });
}

test('글꼴이 와서 글이 줄어들면 독자가 움직이지 않아도 이어질 글을 더 받는다', async ({ page }) => {
  // 조각의 끝에 가깝다. 큰 글꼴로는 여러 화면이 남아 다음 조각을 받지 않는다.
  const at = mockBook('short').segments[0].end - 3000;
  const arrive = await openWithoutFonts(page, '큰 글꼴', at, { 'reader.mode': 'scroll' });
  const segments = page.locator('[data-seg]');
  const before = await segments.count();
  await bodyThenRest(page, arrive);
  const { below, height } = await page.locator('.scroller').evaluate((box) => ({
    below: box.scrollHeight - box.scrollTop - box.clientHeight,
    height: box.clientHeight,
  }));
  expect(await segments.count()).toBeGreaterThan(before);
  expect(below).toBeGreaterThan(height);
  expect((await saved(page)).saves).toBe(0);
});

for (const mode of ['page', 'scroll'] as const) {
  test(`화면을 만든 뒤 더한 글꼴이 와도 보던 글이 화면에 남는다: ${mode}`, async ({ page }) => {
    await openWithFonts(page, 300_000, { 'reader.mode': mode }, 'full');
    const { text } = await visible(page);
    const before = await saved(page);
    await page.evaluate(async () => {
      const done = new Promise((resolve) =>
        document.fonts.addEventListener('loadingdone', resolve, { once: true }),
      );
      const [sheet] = document.styleSheets;
      sheet.insertRule(
        `@font-face {
          font-family: 'MaruBuri';
          src: url('/fonts/maruburi/MaruBuri-Regular.otf?added');
          size-adjust: 130%;
        }`,
        sheet.cssRules.length,
      );
      await done;
    });
    await settled(page);
    const now = (await visible(page)).text;
    expect(now, '글이 다시 놓였다').not.toBe(text);
    expect(now).toContain(text.slice(0, 8));
    expect(await saved(page)).toEqual(before);
  });
}

test('본문 글꼴만 와서 화면 밖으로 나간 북마크는 지워지지 않는다', async ({ page }) => {
  // 좁은 글꼴로는 편 쪽에 있고, 본문 글꼴이 오면 다음 쪽으로 밀린다.
  const byte = 300_200;
  const arrive = await openWithoutFonts(
    page,
    '좁은 글꼴',
    300_000,
    {},
    {
      shape: 'full',
      more: `&marks=${byte}`,
    },
  );
  await page.keyboard.press('Enter');
  const mark = page.getByRole('toolbar').getByRole('button', { name: '북마크', exact: true });
  await expect(mark).toHaveAttribute('aria-pressed', 'true');

  await arrive(BODY);
  await expect(mark).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Control+b');
  await expect(mark).toHaveAttribute('aria-pressed', 'true');
  const { bookmarks } = await page.evaluate(
    () =>
      JSON.parse(document.documentElement.dataset.shelf!) as {
        bookmarks: Record<number, number[]>;
      },
  );
  expect(bookmarks[7]).toHaveLength(2);
  expect(bookmarks[7]).toContain(byte);
});

test('맑은 고딕으로 읽다가 바꾼 마루 부리가 늦게 와도 읽던 자리다', async ({ page }) => {
  const at = 9_000;
  await openWithFonts(page, at, { 'reader.mode': 'scroll' });
  const { text } = await visible(page);

  const settings = { 'reader.mode': 'scroll', 'typo.font': 'malgun_gothic' } as const;
  const arrive = await openWithoutFonts(page, '좁은 글꼴', at, settings);
  await change(page, { 'typo.font': 'maru_buri' });
  await settled(page);
  await bodyThenRest(page, arrive);
  expect((await visible(page)).text).toBe(text);
  expect(await saved(page)).toEqual({ byte: at, saves: 0 });
});

test('기본 글꼴과 사용자 글꼴이 차례로 늦게 와도 읽던 자리다', async ({ page }) => {
  const at = 9_000;
  const settings = { 'reader.mode': 'scroll', 'typo.font': { user: 1 } } as const;
  const arrive = await openWithoutFonts(page, '좁은 글꼴', at, settings, {
    more: '&fonts=1&font_ms=2500',
  });
  await arrive(BODY);
  await settled(page);
  expect(await saved(page)).toEqual({ byte: at, saves: 0 });
  await expect(page.locator('.text')).toHaveCSS('font-family', /user-font-1/);
  await arrive(/./);
  await settled(page);
  const { text } = await visible(page);
  expect(await saved(page)).toEqual({ byte: at, saves: 0 });
  // 다 온 뒤에 다시 열면 같은 자리다.
  await page.keyboard.press('Control+w');
  await expect(page.getByRole('heading', { name: '서재', exact: true })).toBeVisible();
  await send(page, { type: 'open_requested', book: 7 });
  await expect(page.locator('.scroller')).toBeVisible();
  await settled(page);
  expect((await visible(page)).text).toBe(text);
});

test('본문 글꼴을 쓸 수 없어도 대체 글꼴로 읽던 자리가 열린다', async ({ page }) => {
  await page.route(/MaruBuri-Regular\.otf$/, (route) =>
    route.fulfill({ body: '글꼴이 아니다', contentType: 'font/otf' }),
  );
  await page.goto(`/app.html?book=short&open=7&${address(9_000, { 'reader.mode': 'scroll' })}`);
  await expect(page.locator('[data-seg]').first()).toBeAttached();
  await page.evaluate(() => document.fonts.ready);
  await settled(page);
  expect((await visible(page)).text.length).toBeGreaterThan(50);
  expect(await saved(page)).toEqual({ byte: 9_000, saves: 0 });
});

test('더한 글꼴의 loadingdone이 늦어도 브라우저가 옮긴 스크롤을 읽은 위치로 저장하지 않는다', async ({
  page,
}) => {
  // 바쁜 컴퓨터에서는 글이 다시 놓이고 몇 번 그린 뒤에 loadingdone이 오기도 한다(#76).
  await page.addInitScript(() => {
    const add = document.fonts.addEventListener.bind(document.fonts);
    document.fonts.addEventListener = (type: string, listener: unknown, options?: unknown) => {
      const call = listener as (event: Event) => void;
      const late = (event: Event) => {
        let frames = 3;
        const next = () => (frames-- > 0 ? requestAnimationFrame(next) : call(event));
        next();
      };
      add(type, type === 'loadingdone' ? late : call, options as AddEventListenerOptions);
    };
  });
  await openWithFonts(page, 300_000, { 'reader.mode': 'scroll' }, 'full');
  const { text } = await visible(page);
  const before = await saved(page);
  await page.evaluate(async () => {
    const done = new Promise((resolve) =>
      document.fonts.addEventListener('loadingdone', resolve, { once: true }),
    );
    const [sheet] = document.styleSheets;
    sheet.insertRule(
      `@font-face {
        font-family: 'MaruBuri';
        src: url('/fonts/maruburi/MaruBuri-Regular.otf?added');
        size-adjust: 130%;
      }`,
      sheet.cssRules.length,
    );
    await done;
  });
  await settled(page);
  const now = (await visible(page)).text;
  expect(now, '글이 다시 놓였다').not.toBe(text);
  expect(now).toContain(text.slice(0, 8));
  expect(await saved(page)).toEqual(before);
});

/** 글꼴이 와서 글이 다시 놓이고 몇 번 그린 뒤에야 왔다고 알린다. 바쁜 컴퓨터에서 가끔 그렇다(#170). */
const announceLate = (page: Page) =>
  page.addInitScript(() => {
    const late = (then: () => void) => {
      let frames = 5;
      const next = () => (frames-- > 0 ? requestAnimationFrame(next) : then());
      next();
    };
    const { get } = Object.getOwnPropertyDescriptor(FontFace.prototype, 'loaded')!;
    Object.defineProperty(FontFace.prototype, 'loaded', {
      get(this: FontFace) {
        const loaded = get!.call(this) as Promise<FontFace>;
        return loaded.then((face) => new Promise((done) => late(() => done(face))));
      },
    });
    const { fonts } = document;
    const add = fonts.addEventListener.bind(fonts);
    const remove = fonts.removeEventListener.bind(fonts);
    type Listener = (event: Event) => void;
    const slowed = new Map<Listener, Listener>();
    fonts.addEventListener = (type: string, listener: unknown, options?: unknown) => {
      const call = listener as Listener;
      if (type === 'loadingdone') {
        // 기다리는 동안 그만 듣기로 했으면 부르지 않는다.
        slowed.set(call, (event) => late(() => slowed.has(call) && call(event)));
      }
      add(type, slowed.get(call) ?? call, options as AddEventListenerOptions);
    };
    fonts.removeEventListener = (type: string, listener: unknown) => {
      const call = listener as Listener;
      remove(type, slowed.get(call) ?? call);
      slowed.delete(call);
    };
  });

for (const [kind, more] of [
  ['글자가 깨져 보이는 책', '&detected=GBK'],
  ['인코딩이 맞는 책', ''],
] as const) {
  test(`글꼴이 왔다는 알림이 늦어도 움직이지 않은 자리를 저장하지 않는다: ${kind}`, async ({
    page,
  }) => {
    await announceLate(page);
    const settings = { 'reader.mode': 'scroll' } as const;
    const arrive = await openWithoutFonts(page, '좁은 글꼴', 5_000, settings, { more });
    const { text } = await visible(page);
    await bodyThenRest(page, arrive);
    const now = (await visible(page)).text;
    expect(now, '글이 다시 놓였다').not.toBe(text);
    expect(now.slice(0, 8)).toBe(text.slice(0, 8));
    expect(await saved(page)).toEqual({ byte: 5_000, saves: 0 });
  });
}

test('스크롤하다 멈춘 뒤에 온 글꼴의 알림이 늦어도 저장한 자리가 그대로다', async ({ page }) => {
  await announceLate(page);
  const settings = { 'reader.mode': 'scroll' } as const;
  const arrive = await openWithoutFonts(page, '좁은 글꼴', 0, settings);
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('PageDown');
  await settled(page);
  const before = await saved(page);
  expect(before.byte).toBeGreaterThan(0);
  await bodyThenRest(page, arrive);
  expect(await saved(page)).toEqual(before);
});

test('글꼴이 왔다는 알림보다 먼저 누른 쪽 넘김도 듣는다', async ({ page }) => {
  await announceLate(page);
  const settings = { 'reader.mode': 'scroll' } as const;
  const arrive = await openWithoutFonts(page, '좁은 글꼴', 5_000, settings);
  // 글꼴이 온 것을 본 그 자리에서 누른다. 그리기나 스크롤 이벤트보다 먼저다.
  const pressed = page.evaluate(
    () =>
      new Promise<void>((done) => {
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = () => {
          const body = [...document.fonts].find(
            ({ family, weight }) => /MaruBuri/.test(family) && weight === '400',
          )!;
          if (body.status !== 'loaded') return port2.postMessage(null);
          document
            .querySelector('main')!
            .dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true }));
          done();
        };
        port2.postMessage(null);
      }),
  );
  await arrive(BODY);
  await pressed;
  await arrive(/./);
  await settled(page);
  const { byte, saves } = await saved(page);
  expect(byte).toBeGreaterThan(5_000);
  expect(saves).toBe(1);
});

test('글꼴 알림이 늦는 책을 여러 번 여닫아도 자리가 밀리지 않는다', async ({ context }) => {
  // 문단 가운데의 줄이다. 한 번에 몇 줄씩 문단의 첫머리까지 밀렸다.
  let at = 12_345;
  const settings = { 'reader.mode': 'scroll' } as const;
  for (let i = 0; i < 3; i += 1) {
    const page = await context.newPage();
    await announceLate(page);
    const arrive = await openWithoutFonts(page, '좁은 글꼴', at, settings);
    await bodyThenRest(page, arrive);
    await page.keyboard.press('Control+w');
    await expect(page.getByRole('heading', { name: '서재', exact: true })).toBeVisible();
    at = (await saved(page)).byte;
    await page.close();
  }
  expect(at).toBe(12_345);
});

type Act =
  'PageDown' | 'PageUp' | '휠 아래로' | '휠 위로' | '오른쪽 클릭' | '왼쪽 클릭' | '조각 도착';

/** 본문 글꼴이 온 것을 본 그 자리에서 한다. 앱이 글꼴의 알림을 받기 전이다. */
const actOnArrival = (page: Page, act: Act) =>
  page.evaluate(
    (act) =>
      new Promise<void>((done) => {
        const main = document.querySelector('main')!;
        const init = { bubbles: true, cancelable: true };
        const roll = (notches: number) =>
          main.dispatchEvent(
            new WheelEvent('wheel', {
              ...init,
              deltaY: 100 * notches,
              ...{ wheelDeltaY: -120 * notches },
            }),
          );
        const click = (across: number) => {
          const { left, top, width, height } = main.getBoundingClientRect();
          const mouse = (type: string, across: number) =>
            main.querySelector('.text')!.dispatchEvent(
              new MouseEvent(type, {
                ...init,
                detail: 1,
                clientX: left + width * across,
                clientY: top + height / 2,
              }),
            );
          mouse('mousedown', across);
          mouse('click', across);
          // 다른 자리를 누르면 앱은 두 번 클릭인지 더 기다리지 않고 앞의 클릭으로 넘긴다.
          mouse('mousedown', 0.5);
        };
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = () => {
          const body = [...document.fonts].find(
            ({ family, weight }) => /MaruBuri/.test(family) && weight === '400',
          )!;
          if (body.status !== 'loaded') return port2.postMessage(null);
          if (act === '휠 아래로') roll(1);
          else if (act === '휠 위로') roll(-1);
          else if (act === '오른쪽 클릭') click(0.9);
          else if (act === '왼쪽 클릭') click(0.1);
          else if (act === '조각 도착') dispatchEvent(new Event('segment-go'));
          else main.dispatchEvent(new KeyboardEvent('keydown', { ...init, key: act }));
          done();
        };
        port2.postMessage(null);
      }),
    act,
  );

/** 글꼴이 먼저 온 책을 `at`에서 열고 키로 한 쪽 넘긴 모습. */
async function turnedWithFonts(
  page: Page,
  at: number,
  key: 'PageDown' | 'PageUp',
  settings: Partial<Settings> = {},
  shape: Shape = 'short',
) {
  await openWithFonts(page, at, settings, shape);
  await page.keyboard.press(key);
  await settled(page);
  const { text } = await visible(page);
  const { byte } = await saved(page);
  expect(Math.sign(byte - at)).toBe(key === 'PageDown' ? 1 : -1);
  return { text, byte };
}

for (const [act, key] of [
  ['PageDown', 'PageDown'],
  ['PageUp', 'PageUp'],
  ['휠 아래로', 'PageDown'],
  ['휠 위로', 'PageUp'],
  ['오른쪽 클릭', 'PageDown'],
  ['왼쪽 클릭', 'PageUp'],
] as const) {
  test(`페이지 모드에서 글꼴이 왔다는 알림보다 먼저 넘겨도 한 쪽만 넘어간다: ${act}`, async ({
    page,
  }) => {
    const { text, byte } = await turnedWithFonts(page, 11_500, key);

    await announceLate(page);
    const arrive = await openWithoutFonts(page, '좁은 글꼴', 11_500, {});
    const acted = actOnArrival(page, act);
    await arrive(BODY);
    await acted;
    await settled(page);
    await arrive(/./);
    await settled(page);
    expect(await saved(page)).toEqual({ byte, saves: 1 });
    expect((await visible(page)).text).toBe(text);
  });
}

test('페이지 모드에서 다음 조각을 기다리는 동안 온 글꼴의 알림이 늦어도 한 쪽만 넘어간다', async ({
  page,
}) => {
  // 좁은 글꼴로는 조각의 마지막 쪽에 있어 다음 조각을 기다린다. 본문 글꼴로는 뒤에 한 쪽이 더 있다.
  const [first] = mockBook('full').segments;
  const at = first.end - 800;
  const settings = { 'typo.size': 21 };
  const { text, byte } = await turnedWithFonts(page, at, 'PageDown', settings, 'full');
  expect(byte).toBeLessThan(first.end);

  await announceLate(page);
  const arrive = await openWithoutFonts(page, '좁은 글꼴', at, settings, {
    shape: 'full',
    more: '&hold',
  });
  await page.keyboard.press('PageDown');
  await settled(page);
  expect(await saved(page), '다음 조각을 기다린다').toEqual({ byte: at, saves: 0 });
  const acted = actOnArrival(page, '조각 도착');
  await arrive(BODY);
  await acted;
  await settled(page);
  await arrive(/./);
  await settled(page);
  expect(await saved(page)).toEqual({ byte, saves: 1 });
  expect((await visible(page)).text).toBe(text);
});

test('페이지 모드에서 글꼴이 왔다는 알림이 늦어도 움직이지 않은 자리가 그대로다', async ({
  page,
}) => {
  await openWithFonts(page, 11_500, {});
  const { text } = await visible(page);

  await announceLate(page);
  const arrive = await openWithoutFonts(page, '좁은 글꼴', 11_500, {});
  expect((await visible(page)).text).not.toBe(text);
  await bodyThenRest(page, arrive);
  expect((await visible(page)).text).toBe(text);
  expect(await saved(page)).toEqual({ byte: 11_500, saves: 0 });
});

type Press = { key: string; code?: string; ctrlKey?: boolean } | 'close';
const actions = {
  '책 닫기': { key: 'w', code: 'KeyW', ctrlKey: true },
  '모드 바꾸기': { key: 'm', code: 'KeyM', ctrlKey: true },
  '마지막 장에서 다음 장': { key: 'PageDown', ctrlKey: true },
  '앞 장': { key: 'PageUp', ctrlKey: true },
  '장의 처음': { key: 'Home' },
  '장의 끝': { key: 'End' },
  '책의 처음': { key: 'Home', ctrlKey: true },
  '책의 끝': { key: 'End', ctrlKey: true },
  '화면에 있는 검색 결과': { key: 'F3' },
  '다른 화면의 검색 결과': { key: 'F3' },
  북마크: { key: 'b', code: 'KeyB', ctrlKey: true },
  '창 닫기': 'close',
} satisfies Record<string, Press>;
type Action = keyof typeof actions;

/** 본문 글꼴이 온 것을 본 그 자리에서 키를 누르거나 창을 닫는다. 이미 와 있으면 바로 한다. */
const pressOnArrival = (page: Page, action: Action) =>
  page.evaluate(
    (action) =>
      new Promise<void>((done) => {
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = () => {
          const body = [...document.fonts].find(
            ({ family, weight }) => /MaruBuri/.test(family) && weight === '400',
          )!;
          if (body.status !== 'loaded') return port2.postMessage(null);
          if (action === 'close') {
            dispatchEvent(new CustomEvent('app-event', { detail: { type: 'close_requested' } }));
          } else {
            const init = { ...action, bubbles: true, cancelable: true };
            document.querySelector('main')!.dispatchEvent(new KeyboardEvent('keydown', init));
          }
          done();
        };
        port2.postMessage(null);
      }),
    actions[action] as Press,
  );

/** 책에서 찾고 서랍을 닫는다. 결과는 아직 고르지 않는다. */
async function searchFor(page: Page, words: string) {
  await page.keyboard.press('Control+f');
  await page.getByRole('textbox', { name: '찾을 말' }).fill(words);
  await page.keyboard.press('Enter');
  await expect(page.locator('aside li button')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('aside')).toHaveCount(0);
  await settled(page);
}

/** 저장한 자리와 횟수, 북마크, 화면의 글. 책을 닫았으면 글은 `null`이다. */
async function outcome(page: Page) {
  const bookmarks = await page.evaluate(() => {
    const { shelf } = document.documentElement.dataset;
    return (JSON.parse(shelf!) as { bookmarks: Record<number, number[]> }).bookmarks[7] ?? [];
  });
  const reading = (await page.locator('.view, .scroller').count()) > 0;
  return { ...(await saved(page)), bookmarks, text: reading ? (await visible(page)).text : null };
}

for (const [mode, at, near] of [
  ['page', 11_500, '136번째 밤'],
  ['scroll', 9_000, '104번째 밤'],
] as const) {
  for (const action of Object.keys(actions) as Action[]) {
    test(`글꼴이 왔다는 알림보다 먼저 한 동작의 결과가 글꼴이 먼저 온 때와 같다: ${mode}, ${action}`, async ({
      page,
    }) => {
      const settings = { 'reader.mode': mode };
      const searches = action.endsWith('검색 결과');
      const prepare = async () => {
        if (searches) await searchFor(page, action.startsWith('화면에') ? near : '52번째 밤');
        expect(await saved(page)).toEqual({ byte: at, saves: 0 });
      };
      const finish = async () => {
        await settled(page);
        // 옮기지 않았으면 돌아갈 곳도 없다.
        if (searches) await page.keyboard.press('Alt+ArrowLeft');
        await settled(page);
        return outcome(page);
      };

      await openWithFonts(page, at, settings);
      await prepare();
      await pressOnArrival(page, action);
      const expected = await finish();
      const stays = ['책 닫기', '모드 바꾸기', '화면에 있는 검색 결과', '창 닫기'];
      if (stays.includes(action)) expect(expected).toMatchObject({ byte: at, saves: 0 });
      if (action === '북마크') expect(expected.bookmarks).toHaveLength(1);

      await announceLate(page);
      const arrive = await openWithoutFonts(page, '좁은 글꼴', at, settings);
      await prepare();
      const pressed = pressOnArrival(page, action);
      await arrive(BODY);
      await pressed;
      await settled(page);
      await arrive(/./);
      expect(await finish()).toEqual(expected);
    });
  }
}
