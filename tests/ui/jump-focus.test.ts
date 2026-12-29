// 목차·북마크·검색 결과로 옮기거나 막대와 패널을 닫은 뒤 읽기 프로그램이 읽을 줄이 잠깐 초점을 받는지 본다(#216).
// 초점은 `main`이 아니라 `body`에 남는다. 읽기 프로그램을 쓰지 않는 사람의 Tab, 키, 고른 글은 전과 같아야 한다.
import type { Page } from '@playwright/test';
import { mockBook } from '../../src/lib/ipc/mock/reader';
import type { Settings } from '../../src/lib/ipc/types/Settings';
import { focusReturned, lastSaved, openBook, shows, visible } from './reading';
import { expect, test } from './screens';

const book = mockBook('short');
const starts = book.segments.map(({ start }) => String(start));
const modes = ['page', 'scroll'] as const;
type Mode = (typeof modes)[number];

interface Read {
  /** 초점을 받은 줄이 있는 문단. `조각:문단`이다. */
  place: string;
  /** 그 줄의 글. 여러 줄로 읽는 문단이면 한 줄이다. */
  line: string;
}

/** 본문에서 초점을 받은 줄을 모두 적는다. */
const watch = (page: Page) =>
  page.addInitScript(() => {
    const reads: Read[] = [];
    (window as unknown as { reads: Read[] }).reads = reads;
    document.addEventListener(
      'focusin',
      ({ target }) => {
        const paragraph = (target as Element).closest?.<HTMLElement>('[data-p]');
        if (!paragraph) return;
        const { seg } = paragraph.closest<HTMLElement>('[data-seg]')!.dataset;
        const line = (target as Element).textContent!;
        reads.push({ place: `${seg}:${paragraph.dataset.p}`, line });
      },
      true,
    );
  });
const reads = (page: Page) => page.evaluate(() => (window as unknown as { reads: Read[] }).reads);
const forget = (page: Page) =>
  page.evaluate(() => void ((window as unknown as { reads: Read[] }).reads.length = 0));

test.beforeEach(({ page }) => watch(page));

const open = (page: Page, mode: Mode, query = 'short', settings: Partial<Settings> = {}) =>
  openBook(page, `${query}&library=6&open=3&at=0`, { 'reader.mode': mode, ...settings });

/** 초점이 오가고도 남을 만큼 기다린다. */
const settle = (page: Page) => page.waitForTimeout(500);

/** 화면에 온전히 보이는 첫 줄이 있는 문단. */
const firstShown = (page: Page) =>
  page.evaluate(() => {
    const view = document.querySelector('.view, .scroller')!.getBoundingClientRect();
    const range = document.createRange();
    for (const paragraph of document.querySelectorAll<HTMLElement>(
      '.clip:not(.hidden) [data-p], .scroller [data-p]',
    )) {
      range.selectNodeContents(paragraph);
      const shown = [...range.getClientRects()].some(
        ({ left, right, top, bottom }) =>
          (left + right) / 2 > view.left &&
          (left + right) / 2 < view.right &&
          top >= view.top - 2 &&
          bottom <= view.bottom + 1,
      );
      if (shown) {
        const { seg } = paragraph.closest<HTMLElement>('[data-seg]')!.dataset;
        return `${seg}:${paragraph.dataset.p}`;
      }
    }
    return '';
  });

/** `place`의 줄만 한 번 초점을 받고, 흔적 없이 `body`로 돌아갔는지 본다. */
async function readsFrom(page: Page, place: string) {
  await expect.poll(async () => (await reads(page)).length).toBeGreaterThan(0);
  await settle(page);
  expect((await reads(page)).at(-1)!.place).toBe(place);
  expect(new Set((await reads(page)).map((read) => read.place)).size, '다른 문단').toBe(1);
  await focusReturned(page);
  await expect(page.locator('main [data-p][tabindex], [data-line][tabindex]')).toHaveCount(0);
  await expect(page.locator('body[tabindex]')).toHaveCount(0);
}

const send = (page: Page, name: string, detail: unknown) =>
  page.evaluate(([name, detail]) => dispatchEvent(new CustomEvent(name as string, { detail })), [
    name,
    detail,
  ] as const);

const bar = (page: Page) => page.getByRole('toolbar');
const drawer = (page: Page) => page.locator('aside');
const button = (page: Page, name: string) => bar(page).getByRole('button', { name });

/** 둘째 장의 둘째 화면으로 간다. */
async function toMiddle(page: Page) {
  await settle(page);
  await page.keyboard.press('Control+PageDown');
  await expect.poll(async () => (await firstShown(page)).split(':')[0]).toBe(starts[1]);
  await settle(page);
  const before = await firstShown(page);
  await page.keyboard.press('PageDown');
  await expect.poll(() => firstShown(page)).not.toBe(before);
  await settle(page);
  await forget(page);
}

/** 찾은 글이 있는 줄. 고른 결과만 강조된다. */
const hit = (page: Page) =>
  page.evaluate(() => {
    const [range] = [...(CSS.highlights.get('found') ?? [])] as Range[];
    if (!range) return null;
    const at = range.startContainer.parentElement!;
    const paragraph = at.closest<HTMLElement>('[data-p]')!;
    return {
      place: `${paragraph.closest<HTMLElement>('[data-seg]')!.dataset.seg}:${paragraph.dataset.p}`,
      line: (at.closest('[data-line]') ?? paragraph).textContent!,
    };
  });

async function search(page: Page, query: string) {
  await page.keyboard.press('Control+f');
  await page.getByRole('textbox', { name: '찾을 말' }).fill(query);
  await page.keyboard.press('Enter');
  await expect(drawer(page).locator('li button').nth(1)).toBeVisible();
}

/** 열린 서랍과 막대를 Esc로 닫는다. */
async function closeAll(page: Page) {
  await page.keyboard.press('Escape');
  await expect(drawer(page)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(bar(page)).toHaveCount(0);
}

/** 막대나 패널을 닫는 길. 끝나면 초점이 본문으로 돌아와 있다. */
const closings: { name: string; wide?: boolean; act: (page: Page) => Promise<void> }[] = [
  {
    name: '막대를 Enter로 열고 Esc로',
    act: async (page) => {
      await page.keyboard.press('Enter');
      await expect(bar(page)).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(bar(page)).toHaveCount(0);
    },
  },
  {
    name: '막대의 단추에서 Esc로',
    act: async (page) => {
      await page.keyboard.press('Enter');
      await expect(bar(page)).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(button(page, '서재')).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(bar(page)).toHaveCount(0);
    },
  },
  {
    name: '목차 단추로 연 서랍과 막대를 Esc로',
    act: async (page) => {
      await page.keyboard.press('Enter');
      await expect(bar(page)).toBeFocused();
      await button(page, '목차').focus();
      await page.keyboard.press('Enter');
      await expect(drawer(page)).toBeVisible();
      await closeAll(page);
    },
  },
  {
    name: '목차 서랍을 마우스로',
    wide: true,
    act: async (page) => {
      await page.mouse.move(700, 3);
      await button(page, '목차').click();
      await drawer(page).getByRole('button', { name: '닫기' }).click();
      await expect(drawer(page)).toHaveCount(0);
    },
  },
];

for (const mode of modes) {
  test.describe(`읽을 줄이 초점을 받는다: ${mode}`, () => {
    // 서랍이 본문을 덮는 너비다. 고르면 서랍과 막대가 닫힌다.
    test.use({ viewport: { width: 900, height: 720 } });

    test('목차에서 고르면 고른 장의 처음', async ({ page }) => {
      await open(page, mode);
      await toMiddle(page);
      await page.keyboard.press('Control+t');
      await drawer(page).locator('ol button').nth(2).press('Enter');
      await expect(drawer(page)).toHaveCount(0);
      await readsFrom(page, `${starts[2]}:0`);
    });

    test('북마크에서 고르면 북마크한 문단', async ({ page }) => {
      const { b } = book.segments[1].paragraphs[9];
      await open(page, mode, `short&marks=${b}`);
      await settle(page);
      await page.keyboard.press('Control+Shift+b');
      await expect(drawer(page)).toBeVisible();
      await forget(page);
      await drawer(page).getByRole('tabpanel').getByRole('button').first().press('Enter');
      await expect(drawer(page)).toHaveCount(0);
      // 쪽의 첫 문단이 아니라 북마크한 문단이다.
      await readsFrom(page, `${starts[1]}:9`);
    });

    test('검색 결과에서 고르거나 F3으로 옮기면 찾은 글이 있는 줄', async ({ page }) => {
      await open(page, mode, 'long');
      await settle(page);
      await search(page, '정류장');
      await forget(page);
      await drawer(page).locator('li button').first().press('Enter');
      await expect(drawer(page)).toHaveCount(0);
      let still = 0;
      for (let i = 0; i < 6; i += 1) {
        if (i > 0) {
          const before = (await visible(page)).text;
          await forget(page);
          await page.keyboard.press('F3');
          await settle(page);
          if ((await visible(page)).text === before) still += 1;
        }
        await expect.poll(() => hit(page)).not.toBeNull();
        const found = (await hit(page))!;
        await readsFrom(page, found.place);
        expect((await reads(page)).at(-1)!.line).toBe(found.line);
        expect(found.line).toContain('정류장');
      }
      expect(still, '이미 보여 화면이 그대로인 결과').toBeGreaterThan(0);
    });

    for (const [name, press] of [
      ['본문을 누른 뒤', async () => {}],
      [
        '본문을 누르고 대화 상자를 여닫은 뒤',
        async (page) => {
          await page.keyboard.press('F1');
          await expect(page.locator('dialog[open]')).toBeVisible();
          await page.keyboard.press('Escape');
          await expect(page.locator('dialog[open]')).toHaveCount(0);
        },
      ],
    ] as [string, (page: Page) => Promise<void>][]) {
      test(`${name} F3으로 옮기면 찾은 글이 있는 줄`, async ({ page }) => {
        await open(page, mode, 'long');
        await settle(page);
        await search(page, '정류장');
        await drawer(page).locator('li button').first().press('Enter');
        await expect(drawer(page)).toHaveCount(0);
        await settle(page);
        let still = 0;
        for (let i = 0; i < 5; i += 1) {
          await page.mouse.click(450, 300);
          expect(await page.evaluate(() => document.activeElement!.localName)).not.toBe('body');
          await press(page);
          const before = (await visible(page)).text;
          await forget(page);
          await page.keyboard.press('F3');
          await settle(page);
          if ((await visible(page)).text === before) still += 1;
          const found = (await hit(page))!;
          await readsFrom(page, found.place);
          expect((await reads(page)).at(-1)!.line).toBe(found.line);
        }
        expect(still, '이미 보여 화면이 그대로인 결과').toBeGreaterThan(0);
      });
    }

    test('본문을 누른 뒤 장을 옮기면 그 장의 처음', async ({ page }) => {
      await open(page, mode);
      await settle(page);
      for (const [key, chapter] of [
        ['PageDown', 1],
        ['PageDown', 2],
        ['PageUp', 1],
      ] as const) {
        await page.mouse.click(450, 300);
        expect(await page.evaluate(() => document.activeElement!.localName)).not.toBe('body');
        await forget(page);
        await page.keyboard.press(`Control+${key}`);
        await readsFrom(page, `${starts[chapter]}:0`);
      }
    });

    test('옮긴 뒤 쪽을 넘기고 막대를 닫으면 옮긴 자리가 아니라 보이는 첫 문단', async ({
      page,
    }) => {
      await open(page, mode);
      await toMiddle(page);
      await page.keyboard.press('PageDown');
      await settle(page);
      await closings[0].act(page);
      expect(await firstShown(page)).not.toBe(`${starts[1]}:0`);
      await readsFrom(page, await firstShown(page));
    });
  });

  test.describe(`막대와 패널을 닫으면: ${mode}`, () => {
    test.use({ viewport: { width: 1300, height: 720 } });

    for (const { name, wide, act } of closings) {
      test(`${name}: 보이는 첫 문단이 초점을 받고 화면은 그대로다`, async ({ page }) => {
        if (!wide) await page.setViewportSize({ width: 960, height: 720 });
        await open(page, mode, 'short', { 'reader.columns': '1' });
        await toMiddle(page);
        const saved = await lastSaved(page);
        await act(page);
        await readsFrom(page, await firstShown(page));
        expect(await lastSaved(page)).toEqual(saved);
      });
    }

    for (const key of ['Control+t', 'Control+f', 'Control+,']) {
      test(`${key}로 연 패널을 Esc로: 보이는 첫 문단이 초점을 받는다`, async ({ page }) => {
        await open(page, mode, 'short', { 'reader.columns': '1' });
        await toMiddle(page);
        await page.keyboard.press(key);
        await expect(drawer(page)).toBeVisible();
        await settle(page);
        expect(await reads(page), '패널이 열려 있는 동안').toEqual([]);
        await page.keyboard.press('Escape');
        await expect(drawer(page)).toHaveCount(0);
        await readsFrom(page, await firstShown(page));
      });
    }

    for (const key of ['Control+t', 'Control+,']) {
      test(`본문을 누른 뒤 ${key}로 연 패널을 Esc로: 보이는 첫 문단이 초점을 받는다`, async ({
        page,
      }) => {
        await open(page, mode, 'short', { 'reader.columns': '1' });
        await toMiddle(page);
        await page.mouse.click(650, 300);
        await page.keyboard.press(key);
        await expect(drawer(page)).toBeVisible();
        // 패널 안을 눌러도 본문을 눌렀던 것은 그대로다.
        await drawer(page).getByRole('heading').first().click();
        await settle(page);
        expect(await reads(page), '패널이 열려 있는 동안').toEqual([]);
        await page.keyboard.press('Escape');
        await expect(drawer(page)).toHaveCount(0);
        await readsFrom(page, await firstShown(page));
      });
    }

    test('패널을 연 단추로 초점이 돌아가면 가져가지 않는다', async ({ page }) => {
      await open(page, mode);
      await toMiddle(page);
      await page.keyboard.press('Enter');
      await button(page, '목차').focus();
      await page.keyboard.press('Enter');
      await expect(drawer(page)).toBeVisible();
      await page.keyboard.press('Escape');
      await settle(page);
      await expect(button(page, '목차')).toBeFocused();
      expect(await reads(page)).toEqual([]);
    });
  });

  test.describe(`막대와 패널을 닫은 뒤에도 전과 같다: ${mode}`, () => {
    test.use({ viewport: { width: 1300, height: 720 } });

    /** 초점이 있는 곳. 본문의 이름은 길어 줄인다. */
    const focused = (page: Page) =>
      page.evaluate(() => {
        const active = document.activeElement!;
        if (active === document.body) return 'body';
        const name = active.getAttribute('aria-label') ?? active.textContent!.trim();
        return name.startsWith('서재') ? '서재' : name;
      });

    // 띠는 본문보다 앞에 있다. 자리를 잃고 문서의 처음에서 시작하면 띠의 첫 단추로 간다.
    // 기대값은 초점을 `main`에 두던 때(#216 전)의 결과다.
    for (const { name, wide, act } of closings) {
      for (const [key, to, next] of [
        ['Tab', ...(mode === 'scroll' ? ['본문', 'body'] : ['body', '확인하기'])],
        ['Shift+Tab', ...(wide ? ['목차', '확인하지 않기'] : ['확인하지 않기', '확인하기'])],
      ] as const) {
        for (const wait of [true, false]) {
          test(`${name}, ${wait ? '초점을 거둔 뒤' : '바로'} ${key}`, async ({ page }) => {
            await open(page, mode, 'short&ask_update');
            await toMiddle(page);
            await act(page);
            if (wait) await settle(page);
            await page.keyboard.press(key);
            // Tab으로 문서 밖에 나간 뒤에도 읽을 줄이 잠깐 초점을 받을 수 있다.
            await settle(page);
            expect(await focused(page)).toBe(to);
            await page.keyboard.press(key);
            expect(await focused(page), '한 번 더 누른 뒤').toBe(next);
          });
        }
      }
    }

    for (const key of ['Control+t', 'Control+,']) {
      for (const [tab, to] of [
        ['Tab', mode === 'scroll' ? '본문' : 'body'],
        ['Shift+Tab', '서재'],
      ] as const) {
        test(`${key}로 연 패널을 Esc로 닫고 ${tab}`, async ({ page }) => {
          await open(page, mode, 'short&ask_update');
          await toMiddle(page);
          await page.keyboard.press(key);
          await expect(drawer(page)).toBeVisible();
          await settle(page);
          await page.keyboard.press('Escape');
          await settle(page);
          await page.keyboard.press(tab);
          expect(await focused(page)).toBe(to);
        });
      }
    }

    test('쪽을 넘기는 키와 단축키', async ({ page }) => {
      await open(page, mode, 'short', { 'reader.columns': '1' });
      await toMiddle(page);
      for (const [next, prev] of [
        ['PageDown', 'PageUp'],
        ['Space', 'Shift+Space'],
        ['ArrowDown', 'ArrowUp'],
        ['ArrowRight', 'ArrowLeft'],
      ]) {
        await closings[1].act(page);
        const { text } = await visible(page);
        await page.keyboard.press(next);
        await expect.poll(async () => (await visible(page)).text).not.toBe(text);
        await settle(page);
        await page.keyboard.press(prev);
        await expect.poll(async () => (await visible(page)).text).toBe(text);
      }
      await closings[0].act(page);
      await page.keyboard.press('Enter');
      await expect(bar(page)).toBeFocused();
      await page.keyboard.press('Escape');
      await page.keyboard.press('Control+f');
      await expect(page.getByRole('textbox', { name: '찾을 말' })).toBeFocused();
      await page.keyboard.press('Escape');
      await page.keyboard.press('Control+w');
      await expect(page.getByRole('heading', { name: '서재', exact: true })).toBeVisible();
    });

    test('고른 글과 찾은 글의 강조', async ({ page }) => {
      await open(page, mode, 'short', { 'reader.columns': '1' });
      await settle(page);
      await search(page, '정류장');
      await drawer(page).locator('li button').first().press('Enter');
      await expect.poll(() => hit(page)).not.toBeNull();
      const found = await hit(page);
      await closeAll(page);
      await settle(page);
      expect(await hit(page)).toEqual(found);

      // 글꼴마다 글자의 자리가 달라, 보이는 문단의 첫 글자를 재서 누른다.
      const at = await page.evaluate(() => {
        const view = document.querySelector('.view, .scroller')!.getBoundingClientRect();
        const range = document.createRange();
        for (const paragraph of document.querySelectorAll(
          '.clip:not(.hidden) p[data-p], .scroller p[data-p]',
        )) {
          range.selectNodeContents(paragraph);
          const { left, top } = range.getClientRects()[0];
          if (left >= view.left && left < view.right && top > view.top + 100)
            return { x: left + 5, y: top + 8 };
        }
        throw new Error('보이는 문단이 없다');
      });
      await page.mouse.dblclick(at.x, at.y);
      const selected = () => page.evaluate(() => String(getSelection()).trim());
      const word = await selected();
      expect(word).not.toBe('');
      for (const { act } of closings.slice(0, 3)) {
        await act(page);
        await settle(page);
        expect(await selected()).toBe(word);
      }
      expect(await hit(page)).toEqual(found);
    });
  });

  test.describe(`급하게 움직여도: ${mode}`, () => {
    test('패널과 막대를 연달아 여닫으면 보이는 첫 문단만 초점을 받는다', async ({ page }) => {
      await open(page, mode);
      await toMiddle(page);
      const first = await firstShown(page);
      for (let i = 0; i < 6; i += 1) {
        await page.keyboard.press('Control+t');
        await page.keyboard.press('Escape');
        await page.keyboard.press('Escape');
      }
      await expect(drawer(page)).toHaveCount(0);
      await expect(bar(page)).toHaveCount(0);
      await readsFrom(page, first);
      expect(await firstShown(page)).toBe(first);
    });

    test('옮기자마자 다른 장으로 옮기면 마지막에 간 장의 처음', async ({ page }) => {
      await open(page, mode);
      await toMiddle(page);
      await page.keyboard.press('Control+t');
      await drawer(page).locator('ol button').nth(0).press('Enter');
      await page.keyboard.press('Control+PageDown');
      await page.keyboard.press('Control+PageDown');
      await expect.poll(async () => (await firstShown(page)).split(':')[0]).toBe(starts[2]);
      await settle(page);
      expect((await reads(page)).at(-1)!.place).toBe(await firstShown(page));
      await focusReturned(page);
    });

    for (const [name, leave] of [
      ['막대를 닫자마자', ['Enter', 'Escape']],
      ['패널을 닫자마자', ['Control+t', 'Escape']],
      ['패널을 연 채', ['Control+t']],
    ] as const) {
      test(`${name} 서재로 나갔다가 다시 열어도 읽던 자리다`, async ({ page }) => {
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await open(page, mode);
        await toMiddle(page);
        const first = await firstShown(page);
        for (const key of leave) await page.keyboard.press(key);
        await page.keyboard.press('Control+w');
        await expect(page.getByRole('heading', { name: '서재', exact: true })).toBeVisible();
        await settle(page);
        await expect(page.locator('body[tabindex]')).toHaveCount(0);
        await forget(page);
        await send(page, 'app-event', { type: 'open_requested', book: 3 });
        await expect.poll(() => firstShown(page)).toBe(first);
        await readsFrom(page, first);
        expect(errors).toEqual([]);
      });
    }
  });
}

test.describe('Tab으로 스크롤 영역에 둔 초점은 가져가지 않는다', () => {
  test.use({ viewport: { width: 900, height: 720 } });
  const scroller = (page: Page) => page.locator('.scroller');

  test('F3으로 이미 보이는 결과로 옮기거나 패널을 여닫아도 그대로다', async ({ page }) => {
    await open(page, 'scroll', 'long');
    await settle(page);
    await search(page, '정류장');
    await drawer(page).locator('li button').first().press('Enter');
    await expect(drawer(page)).toHaveCount(0);
    await settle(page);
    // 먼저 누른 적이 있어도 마지막에 Tab으로 받았으면 Tab으로 둔 초점이다.
    await page.mouse.click(450, 300);
    await page.keyboard.press('F3');
    await settle(page);
    await page.keyboard.press('Shift+Tab');
    await expect(scroller(page)).toBeFocused();
    await forget(page);

    const before = (await visible(page)).text;
    await page.keyboard.press('Shift+F3');
    await settle(page);
    expect((await visible(page)).text, '이미 보이는 결과').toBe(before);
    await expect(scroller(page)).toBeFocused();
    await page.keyboard.press('Control+t');
    await expect(drawer(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await settle(page);
    await expect(scroller(page)).toBeFocused();
    expect(await reads(page)).toEqual([]);
  });
});

/** 초점을 가진 것이 사라지거나 화면 밖에 있어 본문으로 돌아오는 길(#216). */
const losses: {
  name: string;
  query: string;
  modes?: readonly Mode[];
  act: (page: Page) => Promise<void>;
}[] = [
  {
    name: '첫 실행 안내를 닫으면',
    query: 'short&guide',
    act: async (page) => {
      const close = page.getByRole('button', { name: '알겠습니다', exact: true });
      await expect(close).toBeFocused();
      await settle(page);
      await forget(page);
      await page.keyboard.press('Enter');
      await expect(close).toHaveCount(0);
    },
  },
  {
    name: '인코딩 띠를 닫으면',
    query: 'short&detected=EUC-KR&at=5000',
    act: async (page) => {
      const close = page.getByRole('button', { name: '닫기', exact: true });
      await settle(page);
      await close.focus();
      await forget(page);
      await page.keyboard.press('Enter');
      await expect(close).toHaveCount(0);
    },
  },
  {
    name: '다음 파일 카드에서 앞 쪽으로 가면',
    query: 'short&open=7&works&at=999999',
    modes: ['page'],
    act: async (page) => {
      await settle(page);
      await page.keyboard.press('PageDown');
      const card = page.getByRole('region', { name: '다음 파일 이어 읽기' });
      await expect(card.getByRole('button')).toBeFocused();
      await settle(page);
      await forget(page);
      await page.keyboard.press('PageUp');
      await expect(card).toHaveCount(0);
    },
  },
  {
    name: '보이지 않는 "이어 읽기"에서 앞 쪽으로 가면',
    query: 'short&open=7&works&at=999999',
    modes: ['page'],
    act: async (page) => {
      const ahead = page.getByRole('button', { name: '이어 읽기', exact: true });
      await expect(ahead).toBeAttached();
      await settle(page);
      await ahead.focus();
      await forget(page);
      const before = await firstShown(page);
      await page.keyboard.press('Shift+Space');
      await expect.poll(() => firstShown(page)).not.toBe(before);
    },
  },
];

for (const { name, query, modes: on = modes, act } of losses) {
  for (const mode of on) {
    test(`${name} 보이는 첫 문단이 초점을 받는다: ${mode}`, async ({ page }) => {
      const settings = encodeURIComponent(JSON.stringify({ 'reader.mode': mode }));
      await page.goto(`/app.html?book=${query}&settings=${settings}`);
      await expect(page.locator('[data-seg]').first()).toBeAttached();
      await page.evaluate(() => document.fonts.ready);
      await act(page);
      await settle(page);
      await readsFrom(page, await firstShown(page));
    });
  }
}

for (const mode of modes) {
  test.describe(`사라진 단추 뒤의 Tab: ${mode}`, () => {
    test.use({ viewport: { width: 1300, height: 720 } });

    /** 초점이 있는 것의 이름. */
    const focused = (page: Page) =>
      page.evaluate(() => {
        const active = document.activeElement!;
        if (active === document.body) return 'body';
        return active.getAttribute('aria-label') ?? active.textContent!.trim();
      });

    // 기대값은 초점을 `main`에 두던 때(#216 전)의 결과다.
    const after = mode === 'scroll' ? '본문' : 'body';
    for (const [key, guide, back] of [
      ['Tab', after, after],
      ['Shift+Tab', '확인하지 않기', '서재'],
    ]) {
      test(`첫 실행 안내를 닫고 ${key}`, async ({ page }) => {
        await open(page, mode, 'short&guide&ask_update');
        await losses[0].act(page);
        await settle(page);
        await page.keyboard.press(key);
        await settle(page);
        expect(await focused(page)).toBe(guide);
      });

      test(`[원래 자리로]를 누르고 ${key}`, async ({ page }) => {
        await open(page, mode, 'short&ask_update');
        await settle(page);
        await page.keyboard.press('Control+t');
        await drawer(page).locator('ol button').nth(2).press('Enter');
        await expect(button(page, '원래 자리로')).toBeVisible();
        await closeAll(page);
        await settle(page);
        await page.keyboard.press('Enter');
        await button(page, '원래 자리로').focus();
        await forget(page);
        await page.keyboard.press('Enter');
        await expect(button(page, '원래 자리로')).toHaveCount(0);
        await settle(page);
        await readsFrom(page, await firstShown(page));
        await page.keyboard.press(key);
        await settle(page);
        expect(await focused(page)).toBe(back);
      });
    }
  });

  test.describe(`옮겨 온 자리가 아니라 보이는 첫 문단부터: ${mode}`, () => {
    test.use({ viewport: { width: 900, height: 720 } });

    test('북마크로 옮긴 뒤 쪽을 넘겼다가 돌아왔으면', async ({ page }) => {
      const { b } = book.segments[1].paragraphs[9];
      await open(page, mode, `short&marks=${b}`);
      await settle(page);
      await page.keyboard.press('Control+Shift+b');
      await drawer(page).getByRole('tabpanel').getByRole('button').first().press('Enter');
      await expect(drawer(page)).toHaveCount(0);
      await settle(page);
      // 스크롤 모드는 북마크한 문단이 맨 위에 온다. 위로 한 화면 올려 화면 아래쪽에 둔다.
      for (const key of mode === 'page' ? ['PageDown', 'PageUp'] : ['PageUp']) {
        const before = await firstShown(page);
        await page.keyboard.press(key);
        await expect.poll(() => firstShown(page)).not.toBe(before);
        await settle(page);
      }
      expect(await shows(page, { seg: book.segments[1].start, para: 9, ch: 0 })).toBe(true);
      const first = await firstShown(page);
      expect(first).not.toBe(`${starts[1]}:9`);
      await forget(page);
      await closings[0].act(page);
      await readsFrom(page, first);
    });

    test('책의 끝으로 갔으면', async ({ page }) => {
      await open(page, mode);
      await settle(page);
      await page.keyboard.press('Control+End');
      await settle(page);
      const first = await firstShown(page);
      const last = book.segments.at(-1)!;
      expect(first).not.toBe(`${last.start}:${last.paragraphs.length - 1}`);
      await forget(page);
      await closings[0].act(page);
      await readsFrom(page, first);
    });

    // 쪽 모드는 창을 줄여도 찾은 글이 있는 쪽을 편다.
    if (mode === 'scroll') {
      test('창을 줄여 찾은 글이 화면 밖으로 나갔으면', async ({ page }) => {
        await open(page, mode, 'long');
        await settle(page);
        await search(page, '정류장');
        await drawer(page).locator('li button').first().press('Enter');
        await expect(drawer(page)).toHaveCount(0);
        await settle(page);
        // 이미 보이는 결과라 화면은 그대로다. 찾은 글은 화면 아래쪽에 있다.
        const before = (await visible(page)).text;
        await page.keyboard.press('F3');
        await settle(page);
        expect((await visible(page)).text).toBe(before);
        const found = (await hit(page))!;
        const inView = () =>
          page.evaluate(() => {
            const view = document.querySelector('.view, .scroller')!.getBoundingClientRect();
            const [range] = [...CSS.highlights.get('found')!] as Range[];
            const { left, top, bottom } = range.getClientRects()[0];
            return left >= view.left && left < view.right && bottom > view.top && top < view.bottom;
          });
        expect(await inView()).toBe(true);
        // 글꼴마다 줄 수가 달라, 찾은 글이 화면 밖으로 나갈 때까지 줄인다.
        for (let height = 400; height >= 160 && (await inView()); height -= 20) {
          await page.setViewportSize({ width: 900, height });
          await settle(page);
        }
        expect(await inView(), '찾은 글이 화면 밖에 있다').toBe(false);
        const first = await firstShown(page);
        expect(first).not.toBe(found.place);
        await forget(page);
        await closings[0].act(page);
        await readsFrom(page, first);
      });
    }
  });
}
