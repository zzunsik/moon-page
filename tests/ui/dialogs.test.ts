// 모든 대화 상자에 같은 것: 초점은 안에서 돌고(#203), 뒤 화면은 움직이지 않는다(#234).
import type { Page } from '@playwright/test';
import { expect, steady, test } from './screens';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
/** 맨 위의 대화 상자. */
const top = (page: Page) => page.locator('dialog[open]').last();
const scrollY = (page: Page) => page.evaluate(() => Math.round(window.scrollY));

const shelf = '/app.html?library=60&works';
const notices = `&info=${encodeURIComponent('{"notices_available":true}')}`;

interface Case {
  path: string;
  ready: string;
  open?: (page: Page) => Promise<void>;
  /** 제목. 맨 위의 대화 상자가 이것이어야 한다. */
  title: string;
  /** Tab으로 멈추는 곳의 수. */
  stops: number;
}

async function openAbout(page: Page) {
  await button(page, '설정').click();
  await button(page, '앱 정보').click();
  await expect(button(page, '라이선스 고지')).toBeVisible();
}

const onShelf: Record<string, Case> = {
  '앱 정보': {
    path: shelf + notices,
    ready: '모든 책',
    open: openAbout,
    title: '앱 정보',
    stops: 4,
  },
  '라이선스 고지': {
    path: shelf + notices,
    ready: '모든 책',
    open: async (page) => {
      await openAbout(page);
      await button(page, '라이선스 고지').click();
      await expect(page.getByRole('region', { name: '라이선스 고지' })).toBeFocused();
    },
    title: '라이선스 고지',
    stops: 2,
  },
  단축키: {
    path: shelf,
    ready: '모든 책',
    open: (page) => page.keyboard.press('F1'),
    title: '단축키',
    stops: 2,
  },
  오류: {
    path: `${shelf}&error=file_locked`,
    ready: '모든 책',
    title: '다른 프로그램이 파일을 쓰고 있습니다.',
    stops: 3,
  },
  '서재에서 빼기': {
    path: shelf,
    ready: '모든 책',
    open: async (page) => {
      await button(page, '달빛 정류장 책 정보').click();
      await button(page, '서재에서 빼기').click();
    },
    title: '이 책을 서재에서 뺄까요?',
    stops: 3,
  },
  '묶음 풀기': {
    path: shelf,
    ready: '모든 책',
    open: async (page) => {
      await button(page, '소금바람 연대기 작품 정보').click();
      await button(page, '묶음 풀기').click();
    },
    title: '작품 묶음을 풀까요?',
    stops: 2,
  },
  묶기: {
    path: shelf,
    ready: '모든 책',
    open: async (page) => {
      await button(page, '달빛 정류장 책 정보').click();
      await button(page, '작품으로 묶기').click();
      await page.getByRole('checkbox', { name: /소금바람 연대기/ }).click();
      await button(page, '묶기').click();
    },
    title: '작품으로 묶기',
    stops: 3,
  },
};

const onReader: Record<string, Case> = {
  '이어 읽을 책 고르기': {
    path: '/app.html?book=short&choose=many',
    ready: '20권 있습니다.',
    title: '어느 책에서 이어 읽을까요?',
    stops: 3,
  },
  '인코딩 고르기': {
    path: '/app.html?book=short&detected=EUC-KR',
    ready: '글자가 깨져 보이나요?',
    open: (page) => button(page, '인코딩 바꾸기').click(),
    title: '어떤 글이 바르게 보이나요?',
    stops: 3,
  },
};

async function openDialog(page: Page, { path, ready, open, title }: Case) {
  await page.goto(path);
  await expect(page.getByText(ready)).toBeVisible();
  await steady(page);
  await open?.(page);
  await expect(top(page).getByRole('heading', { name: title, exact: true })).toBeVisible();
  await steady(page);
}

/** 키나 휠의 스크롤이 시작됐으면 자리가 달라졌을 만큼 기다린다. */
const frames = (page: Page) =>
  page.evaluate(async () => {
    for (let i = 0; i < 12; i += 1) await new Promise((done) => requestAnimationFrame(done));
  });

/** 초점이 있는 곳. 맨 위의 대화 상자 밖이거나 초점 표시가 보이지 않으면 그렇게 적는다. */
const focused = (page: Page) =>
  top(page).evaluate((dialog) => {
    const active = document.activeElement as HTMLElement;
    if (active === dialog || active.closest('dialog') !== dialog) return `밖(${active.tagName})`;
    const all = [...dialog.querySelectorAll('*')];
    const ringed = [active, active.closest('label')].some((each) => {
      if (!each) return false;
      const { outlineStyle, outlineWidth } = getComputedStyle(each);
      return outlineStyle === 'solid' && outlineWidth === '2px';
    });
    return `${all.indexOf(active)}${ringed ? '' : ' 표시 없음'}`;
  });

async function walk(page: Page, key: string, count: number) {
  const seen: string[] = [];
  for (let i = 0; i < count; i += 1) {
    await page.keyboard.press(key);
    seen.push(await focused(page));
  }
  return seen;
}

/** `Tab`과 `Shift+Tab`으로 두 바퀴 돈다. */
async function expectRing(page: Page, stops: number) {
  const forward = await walk(page, 'Tab', stops * 2);
  const ring = forward.slice(0, stops);
  expect(ring.join(), '초점이 밖으로 나가거나 표시가 없다').toMatch(/^\d+(,\d+)*$/);
  expect(new Set(ring).size, '멈추는 곳의 수').toBe(stops);
  expect(forward).toEqual([...ring, ...ring]);
  const back = [...ring.slice(0, -1).reverse(), ring.at(-1)];
  expect(await walk(page, 'Shift+Tab', stops * 2)).toEqual([...back, ...back]);
}

test.describe('초점이 안에서 돈다', () => {
  for (const [name, each] of Object.entries({ ...onShelf, ...onReader })) {
    test(name, async ({ page }) => {
      await openDialog(page, each);
      await expectRing(page, each.stops);
    });

    test(`${name}: 글을 누른 뒤에도 밖으로 나가지 않는다`, async ({ page }) => {
      await openDialog(page, each);
      for (const key of ['Tab', 'Shift+Tab']) {
        await top(page).getByRole('heading', { name: each.title, exact: true }).click();
        expect(await focused(page), '글을 누르면 부품에서 초점이 빠진다').toBe('밖(DIALOG)');
        expect(await walk(page, key, 1), key).toEqual([expect.stringMatching(/^\d+$/)]);
      }
    });
  }

  test('위에 뜬 것 안에서 돌고, 닫으면 아래 것 안에서 돈다', async ({ page }) => {
    await openDialog(page, onShelf['라이선스 고지']);
    await expectRing(page, 2);
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog[open]')).toHaveCount(1);
    await expectRing(page, 4);
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    // 대화 상자가 없으면 Tab은 문서의 다음 부품으로 간다.
    await expect(button(page, '앱 정보')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(button(page, '앱 정보')).not.toBeFocused();
    await page.keyboard.press('Tab');
    await expect(button(page, '앱 정보')).toBeFocused();
  });

  test('앱 정보 위에 뜬 오류에서도 돈다', async ({ page }) => {
    await openDialog(page, {
      ...onShelf['앱 정보'],
      path: `${shelf}${notices}&app_open_external=internal`,
    });
    await button(page, '저장소 열기').click();
    await expect(page.locator('dialog[open]')).toHaveCount(2);
    const error = page.getByRole('dialog', { name: '예상하지 못한 문제가 생겼습니다.' });
    for (const key of ['Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab']) {
      await page.keyboard.press(key);
      expect(await error.evaluate((each) => each.contains(document.activeElement)), key).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(error).toHaveCount(0);
    await expect(button(page, '저장소 열기')).toBeFocused();
    await expectRing(page, 4);
  });

  test('고지를 기다리는 동안에도 밖으로 나가지 않는다', async ({ page }) => {
    await openDialog(page, {
      ...onShelf['라이선스 고지'],
      path: `${shelf}${notices}&notices_waits`,
      open: async (page) => {
        await openAbout(page);
        await button(page, '라이선스 고지').click();
      },
    });
    const close = top(page).getByRole('button', { name: '닫기' });
    for (const key of ['Shift+Tab', 'Shift+Tab', 'Tab', 'Tab']) {
      await page.keyboard.press(key);
      await expect(close, key).toBeFocused();
    }
  });
});

test.describe('뒤 화면이 움직이지 않는다', () => {
  test.use({ viewport: { width: 1280, height: 720 } });

  const expectStill = async (page: Page, what: string) => {
    await frames(page);
    expect(await scrollY(page), what).toBe(400);
  };

  for (const [name, each] of Object.entries(onShelf)) {
    test(name, async ({ page }) => {
      await openDialog(page, each);
      await page.evaluate(() => scrollTo(0, 400));
      for (const key of ['PageDown', 'PageUp', 'End', 'Home', 'ArrowDown', 'ArrowUp']) {
        await page.keyboard.press(key);
        await expectStill(page, key);
      }
      // 단추에 초점이 있으면 Space는 단추를 누른다. 글을 누르면 스크롤하는 키가 된다.
      await top(page).getByRole('heading', { name: each.title, exact: true }).click();
      for (const key of ['Space', 'Shift+Space', 'PageDown', 'PageUp', 'End', 'Home']) {
        await page.keyboard.press(key);
        await expectStill(page, `글을 누른 뒤 ${key}`);
      }
      await page.mouse.move(20, 400);
      await page.mouse.wheel(0, 100);
      await expectStill(page, '휠');

      while (await page.locator('dialog[open]').count()) {
        const left = (await page.locator('dialog[open]').count()) - 1;
        await page.keyboard.press('Escape');
        await expect(page.locator('dialog[open]')).toHaveCount(left);
      }
      await expectStill(page, '닫은 뒤');
      await page.mouse.wheel(0, 100);
      await expect.poll(() => scrollY(page), '닫으면 다시 스크롤된다').toBeGreaterThan(400);
    });
  }

  test('위에 뜬 것만 닫으면 뒤의 서재는 아직 움직이지 않는다', async ({ page }) => {
    await openDialog(page, onShelf['라이선스 고지']);
    await page.evaluate(() => scrollTo(0, 400));
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog[open]')).toHaveCount(1);
    await page.keyboard.press('PageDown');
    await expectStill(page, 'PageDown');
  });
});

test.describe('내용이 긴 대화 상자는 안이 스크롤된다', () => {
  test.use({ viewport: { width: 800, height: 400 } });

  for (const [name, each, scroller] of [
    ['단축키', onShelf['단축키'], 'dialog[open]'],
    ['이어 읽을 책 고르기', onReader['이어 읽을 책 고르기'], 'dialog[open] .rows'],
  ] as const) {
    test(name, async ({ page }) => {
      await openDialog(page, each);
      await page.evaluate(() => scrollTo(0, 100));
      const behind = await scrollY(page);
      const box = page.locator(scroller);
      const at = () => box.evaluate((each) => Math.round(each.scrollTop));
      const end = await box.evaluate((each) => each.scrollHeight - each.clientHeight);
      expect(end).toBeGreaterThan(200);
      // 앞 키의 스크롤이 끝나는 순간에 온 키는 Chromium이 버린다(#76).
      const press = async (key: string) => {
        const before = await at();
        await page.keyboard.press(key);
        await expect.poll(at, key).not.toBe(before);
        let last = -1;
        while (last !== (last = await at())) await frames(page);
        return last;
      };
      const first = await press('PageDown');
      expect(first).toBeGreaterThan(100);
      expect(await press('PageUp')).toBeLessThan(first);
      expect(Math.abs((await press('End')) - end)).toBeLessThanOrEqual(1);
      await page.keyboard.press('PageDown');
      await frames(page);
      expect(await scrollY(page), '끝에서 더 눌러도 뒤는 그대로다').toBe(behind);
      expect(await press('Home')).toBe(0);
    });
  }
});

/** 자리를 차지하는 스크롤 막대를 그리는 브라우저. 시험하는 브라우저는 보통 막대를 숨기고, macOS의 막대는 자리가 없다. */
const withScrollbars = test.extend({
  page: async ({ playwright, baseURL, channel }, use) => {
    const browser = await playwright.chromium.launch({
      channel,
      ignoreDefaultArgs: ['--hide-scrollbars'],
    });
    try {
      const page = await browser.newPage({ baseURL, viewport: { width: 1280, height: 720 } });
      await page.addInitScript(() => {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync('::-webkit-scrollbar { width: 15px; }');
        document.adoptedStyleSheets.push(sheet);
      });
      await use(page);
    } finally {
      await browser.close();
    }
  },
});

for (const [name, path, room] of [
  ['스크롤되는 서재', shelf, 15],
  ['스크롤되지 않는 서재', '/app.html?library=1', 0],
] as const) {
  withScrollbars(`${name}는 대화 상자가 떠도 옆으로 밀리지 않는다`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByText('모든 책')).toBeVisible();
    await steady(page);
    const width = () => page.evaluate(() => document.querySelector('#app')!.clientWidth);
    expect(await width(), '스크롤 막대의 자리').toBe(1280 - room);
    await page.keyboard.press('F1');
    await expect(top(page)).toBeVisible();
    await frames(page);
    expect(await width(), '뜬 동안').toBe(1280 - room);
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await frames(page);
    expect(await width(), '닫은 뒤').toBe(1280 - room);
  });
}
