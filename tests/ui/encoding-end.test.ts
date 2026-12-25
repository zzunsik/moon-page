// 인코딩을 바꾸고 새 목차가 오기 전에 옮긴 자리(#183). 그때는 장을 모르고 나눠, 목차가 온 뒤와 쪽의 경계가
// 다르다. 기대하는 자리는 숫자로 적지 않고, 목차까지 온 뒤에 같은 키를 누른 것과 견준다.
import type { Page } from '@playwright/test';
import { mockBook } from '../../src/lib/ipc/mock/reader';
import type { Settings } from '../../src/lib/ipc/types/Settings';
import { openBook, visible } from './reading';
import { expect as baseExpect, test } from './screens';

/** 느린 PC에서 기다리는 시간 때문에 실패하지 않게 한다. */
const expect = baseExpect.configure({ timeout: 30_000 });

const BOOK = 3;
/** 둘째 장의 가운데. */
const START = 5000;

const send = (page: Page, name: string, detail?: unknown) =>
  page.evaluate(([name, detail]) => dispatchEvent(new CustomEvent(name as string, { detail })), [
    name,
    detail,
  ] as const);

const indexReady = { type: 'index_ready', toc_kind: 'chapters' };
const savedByte = (page: Page) =>
  page.evaluate(
    (book) => JSON.parse(document.documentElement.dataset.shelf!).positions[book] as number,
    BOOK,
  );
/** 자리를 저장한 횟수. */
const saves = (page: Page) =>
  page.evaluate(() => (document.documentElement.dataset.reads ?? '').split('["save"').length - 1);
const shownText = async (page: Page) => (await visible(page)).text;

/**
 * 화면과 저장한 자리가 더 바뀌지 않을 때까지 기다린다. 느린 PC에서 일찍 끝나지 않게, 지난 시간만이 아니라 그린
 * 횟수도 센다.
 */
const settled = (page: Page) =>
  page.evaluate(async () => {
    const look = () => {
      const { reads, shelf, calls } = document.documentElement.dataset;
      const view = document.querySelector('.view, .scroller');
      const places = [...document.querySelectorAll('[data-seg]')].map((each) => {
        const { left, top, width, height } = each.getBoundingClientRect();
        return [each.getAttribute('data-seg'), left, top, width, height];
      });
      const box = view?.getBoundingClientRect();
      const fonts = document.fonts.status;
      return JSON.stringify([reads, shelf, calls, places, box, view?.scrollTop, fonts]);
    };
    let before = '';
    let since = performance.now();
    for (let frames = 0; frames < 30 || performance.now() - since < 400; frames += 1) {
      await new Promise((done) => requestAnimationFrame(done));
      const now = look();
      if (now === before && document.fonts.status === 'loaded') continue;
      before = now;
      since = performance.now();
      frames = 0;
    }
  });

const changes = (page: Page) =>
  page.evaluate(
    () => (document.documentElement.dataset.calls ?? '').split('"reader_set_encoding"').length - 1,
  );

/** 깨진 책에서 바른 인코딩을 고른다. `change-go`를 보내기 전이라 아직 옛 글이다. */
async function chooseEncoding(page: Page, settings: Partial<Settings>) {
  const query = `short&detected=GBK&library=6&open=${BOOK}&at=${START}`;
  await openBook(page, `${query}&unsplit&change_waits&index_waits`, settings);
  // 배너가 사라지며 본문의 크기가 바뀌지 않게 먼저 닫는다.
  await page.getByRole('button', { name: '닫기', exact: true }).click();
  await expect.poll(() => changes(page)).toBe(1);
  await send(page, 'change-go');
  await page.keyboard.press('Control+,');
  await page.getByRole('button', { name: '인코딩 바꾸기', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '어떤 글이 바르게 보이나요?' });
  await dialog.getByRole('radio', { name: '유니코드(UTF-8)' }).check();
  await dialog.getByRole('button', { name: '이 인코딩으로 읽기', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => changes(page)).toBe(2);
  await page.keyboard.press('Control+,');
  await expect(page.locator('aside')).toHaveCount(0);
  await page.getByRole('main').focus();
  await settled(page);
}

/** 글을 바꾼다. 목차는 아직 오지 않는다. */
async function changeText(page: Page) {
  await send(page, 'change-go');
  await expect(page.getByText('인코딩을 바꿨습니다.')).toBeAttached();
  await settled(page);
}

async function bringIndex(page: Page) {
  await send(page, 'book-event', indexReady);
  await settled(page);
}

async function press(page: Page, key: string) {
  await page.keyboard.press(key);
  await settled(page);
}

/** 키와 목차를 한 번에 보낸다. 앞의 것에 앱이 답하기 전에 뒤의 것이 온다. */
async function together(page: Page, key: string, first: 'key' | 'index') {
  await page.evaluate(
    ([key, detail, first]) => {
      const names = key.split('+');
      const sends = [
        () => {
          const init = { key: names.at(-1), ctrlKey: names.length > 1 };
          const event = new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true });
          document.querySelector('main')!.dispatchEvent(event);
        },
        () => dispatchEvent(new CustomEvent('book-event', { detail })),
      ];
      for (const each of first === 'key' ? sends : sends.reverse()) each();
    },
    [key, indexReady, first] as const,
  );
  await settled(page);
}

/** 책을 닫고 다시 연다. 저장한 자리와 다시 열린 화면의 글이다. `closed`는 닫힌 동안 할 일이다. */
async function reopen(page: Page, closed: () => Promise<unknown> = async () => {}) {
  await page.keyboard.press('Control+w');
  await expect(page.getByRole('heading', { name: '서재', exact: true })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-reads', /\["close"\]\]$/);
  const byte = await savedByte(page);
  await closed();
  await send(page, 'app-event', { type: 'open_requested', book: BOOK });
  await expect(page.locator('[data-seg]').first()).toBeAttached();
  await settled(page);
  return { byte, text: await shownText(page) };
}

/** 글을 바꾸고 목차까지 온 뒤에 누르고, 닫았다가 다시 연 것. */
async function pressedAfter(page: Page, key: string, settings: Partial<Settings>) {
  await chooseEncoding(page, settings);
  await changeText(page);
  await bringIndex(page);
  await press(page, key);
  return reopen(page);
}

const lastWords = mockBook('short')
  .segments.at(-1)!
  .paragraphs.at(-1)!
  .t.replace(/\s/g, '')
  .slice(-12);

/** 키를 누르는 때. 모두 새 목차가 오기 전이다. 끝나면 목차가 와 있다. `look`은 목차가 오기 전의 화면을 본다. */
const moments: Record<
  string,
  (page: Page, key: string, look: () => Promise<void>) => Promise<void>
> = {
  '글이 바뀌기 전': async (page, key, look) => {
    await page.keyboard.press(key);
    await changeText(page);
    await look();
    await bringIndex(page);
  },
  '글이 바뀐 뒤': async (page, key, look) => {
    await changeText(page);
    await press(page, key);
    await look();
    await bringIndex(page);
  },
  '목차가 오기 직전': async (page, key) => {
    await changeText(page);
    await together(page, key, 'key');
  },
};

const views: [string, number, Partial<Settings>][] = [
  ['페이지', 1500, { 'reader.mode': 'page', 'reader.columns': '1' }],
  ['스크롤', 1500, { 'reader.mode': 'scroll' }],
];

for (const [name, width, settings] of views) {
  test.describe(name, () => {
    test.use({ viewport: { width, height: 720 } });
    // 책을 두 번 연다. 느린 PC에서도 시간 때문에 실패하지 않게 넉넉히 둔다.
    test.beforeEach(() => test.setTimeout(180_000));

    for (const [moment, act] of Object.entries(moments)) {
      test(`새 목차가 오기 전에 책의 끝으로 가도 다시 열면 마지막 쪽이다: ${moment}`, async ({
        page,
      }) => {
        const expected = await pressedAfter(page, 'Control+End', settings);
        expect(expected.text.endsWith(lastWords), '견줄 것이 마지막 쪽이다').toBe(true);

        await chooseEncoding(page, settings);
        await act(page, 'Control+End', async () => {
          const text = await shownText(page);
          expect(text.endsWith(lastWords), '목차가 오기 전에도 책의 끝이 보인다').toBe(true);
          if (name === '페이지') {
            expect(text, '목차가 오기 전에는 쪽의 경계가 다르다').not.toBe(expected.text);
          }
        });
        expect(await reopen(page)).toEqual(expected);
      });
    }

    // 쪽은 글이 바뀐 뒤에만 넘긴다. 바꾸는 동안 넘긴 쪽은 버린다(saved-place.test.ts).
    // 장은 글이 바뀌기 전에만 옮긴다. 그 뒤로는 목차가 올 때까지 갈 장을 모른다.
    // End는 장의 끝이다. 장을 모르고 나누면 장 사이의 빈 줄 뒤에 다음 장의 제목이 온다.
    for (const [key, moment] of [
      ['Control+Home', '글이 바뀌기 전'],
      ['Control+Home', '글이 바뀐 뒤'],
      ['PageDown', '글이 바뀐 뒤'],
      ['PageUp', '글이 바뀐 뒤'],
      ['Control+PageDown', '글이 바뀌기 전'],
      ['Control+PageUp', '글이 바뀌기 전'],
      ['Home', '글이 바뀌기 전'],
      ['End', '글이 바뀌기 전'],
    ]) {
      test(`새 목차가 오기 전에 옮겨도 다 바꾼 뒤에 옮긴 것과 같다: ${key}, ${moment}`, async ({
        page,
      }) => {
        const expected = await pressedAfter(page, key, settings);
        expect(expected.byte, '견줄 것이 움직였다').not.toBe(START);
        await chooseEncoding(page, settings);
        await moments[moment](page, key, async () => {});
        expect(await reopen(page)).toEqual(expected);
      });
    }

    for (const key of ['PageUp', 'Control+Home', 'Control+PageUp']) {
      /** 책의 끝으로 간 뒤 새 목차가 왔고 독자가 옮겼다. 옮긴 자리에 있어야 한다. */
      const expectMoved = async (page: Page) => {
        const text = await shownText(page);
        expect(text.endsWith(lastWords), '끝으로 되돌아가지 않는다').toBe(false);
        const byte = await savedByte(page);
        const opened = await reopen(page);
        expect(opened.byte, '닫으면서 자리를 바꾸지 않는다').toBe(byte);
        expect(opened.text.endsWith(lastWords), '다시 열어도 끝이 아니다').toBe(false);
        if (key === 'Control+Home') expect(byte).toBe(0);
      };

      test(`책의 끝으로 가고 목차가 온 뒤 옮긴 자리를 지킨다: ${key}`, async ({ page }) => {
        await chooseEncoding(page, settings);
        await changeText(page);
        await press(page, 'Control+End');
        await bringIndex(page);
        await press(page, key);
        await expectMoved(page);
      });

      // 목차가 오기 전에는 갈 장을 모른다.
      if (key === 'Control+PageUp') continue;

      test(`책의 끝으로 가고 목차가 오자마자 옮긴 자리를 지킨다: ${key}`, async ({ page }) => {
        await chooseEncoding(page, settings);
        await changeText(page);
        await press(page, 'Control+End');
        await together(page, key, 'index');
        await expectMoved(page);
      });

      test(`책의 끝으로 갔다가 옮긴 뒤에 목차가 와도 그 자리를 지킨다: ${key}`, async ({
        page,
      }) => {
        await chooseEncoding(page, settings);
        await changeText(page);
        await press(page, 'Control+End');
        await press(page, key);
        const seen = [await savedByte(page), await saves(page), await shownText(page)];
        await bringIndex(page);
        expect([await savedByte(page), await saves(page), await shownText(page)]).toEqual(seen);
        await expectMoved(page);
      });
    }

    test('움직이지 않으면 보던 자리 그대로고 저장하지 않는다', async ({ page }) => {
      await chooseEncoding(page, settings);
      await changeText(page);
      const text = await shownText(page);
      const { segment, para, ch } = mockBook('short').place(START);
      const here = segment.paragraphs[para].t.slice(ch).replace(/\s/g, '').slice(0, 8);
      expect(text).toContain(here);
      await bringIndex(page);
      expect(await shownText(page), '목차가 와도 화면은 그대로다').toBe(text);
      expect(await saves(page)).toBe(0);
      const opened = await reopen(page);
      expect(opened.byte).toBe(START);
      expect(opened.text).toContain(here);
    });
  });
}

/** 쪽의 경계가 한 가지 배치에서만 맞는 것이 아닌지 보려고 줄 높이를 둘로 한다. 목차가 와도 경계가 그대로인 높이도 많다(1.6, 2 등). */
for (const lineHeight of [1.85, 1.5]) {
  test.describe(`줄 높이 ${lineHeight}`, () => {
    test.use({ viewport: { width: 1500, height: 720 } });
    test.beforeEach(() => test.setTimeout(180_000));

    for (const [name, , view] of views) {
      const settings: Partial<Settings> = { ...view, 'typo.line_height': lineHeight };
      /** 목차가 오기 전에 끝으로 간 화면. 페이지 모드에서는 쪽의 경계가 견줄 것과 달라야 뜻이 있다. */
      const expectEarlyEnd = async (page: Page, expected: string) => {
        const text = await shownText(page);
        expect(text.endsWith(lastWords), '목차가 오기 전에도 책의 끝이 보인다').toBe(true);
        if (name === '페이지') expect(text, '쪽의 경계가 다르다').not.toBe(expected);
      };

      test(`책의 끝으로 가고 목차가 오기 전에 떠나도 다시 열면 마지막 쪽이다: ${name}`, async ({
        page,
      }) => {
        const { text: expected } = await pressedAfter(page, 'Control+End', settings);
        await chooseEncoding(page, settings);
        await changeText(page);
        await press(page, 'Control+End');
        await expectEarlyEnd(page, expected);
        // 끝으로 와서 떠난 자리는 마지막 쪽 안이면 된다. 바이트가 아니라 열린 쪽을 견준다.
        const opened = await reopen(page, () => send(page, 'book-event', indexReady));
        expect(opened.text).toBe(expected);
      });

      test(`책의 끝으로 가는 답보다 목차가 먼저 와도 마지막 쪽이다: ${name}`, async ({ page }) => {
        const expected = await pressedAfter(page, 'Control+End', settings);
        await chooseEncoding(page, settings);
        await changeText(page);
        const before = await shownText(page);
        await send(page, 'seek-hold');
        await press(page, 'Control+End');
        await bringIndex(page);
        expect(await shownText(page), '아직 답이 오지 않았다').toBe(before);
        await send(page, 'seek-go');
        await settled(page);
        expect(await shownText(page), '떠나기 전에도 마지막 쪽이 보인다').toBe(expected.text);
        expect(await reopen(page)).toEqual(expected);
      });
    }

    test('장의 끝으로 간 뒤 굴리고 멈추기 전에 목차가 와도 굴린 자리를 지킨다', async ({
      page,
    }) => {
      const settings: Partial<Settings> = {
        'reader.mode': 'scroll',
        'typo.line_height': lineHeight,
      };
      /**
       * 장의 끝에서 위로 굴린다. `index`면 앱이 스크롤을 들은 바로 뒤에 목차를 보낸다. 앱이 자리를 알리려고
       * 기다리는 타이머보다 늘 먼저다.
       */
      const scrolled = async (index: boolean) => {
        await chooseEncoding(page, settings);
        await page.keyboard.press('End');
        await changeText(page);
        const end = await shownText(page);
        await page.evaluate(
          ([detail, index]) => {
            const scroller = document.querySelector('.scroller')!;
            const bring = () => dispatchEvent(new CustomEvent('book-event', { detail }));
            if (index) scroller.addEventListener('scroll', bring, { once: true });
            scroller.scrollTop -= 300;
          },
          [indexReady, index] as const,
        );
        await settled(page);
        const text = await shownText(page);
        expect(text, '굴려서 다른 글이 보인다').not.toBe(end);
        return { text, byte: await savedByte(page) };
      };
      const expected = await scrolled(false);
      const seen = await scrolled(true);
      expect(seen).toEqual(expected);
      expect((await reopen(page)).byte).toBe(expected.byte);
    });
  });
}
