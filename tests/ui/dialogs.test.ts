// 대화 상자가 떠 있는 동안 뒤 화면은 움직이지 않는다(#234).
//
// 끝에서 누른 Tab은 여기서 보지 않는다. 시험이 보내는 키로는 초점이 문서 밖에 머물지만, 실제 앱에서는 곧바로
// 대화 상자로 돌아온다(#203). 실제 키보드로 넣는 tests/smoke/dialogs.test.mjs가 본다.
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
}

async function openAbout(page: Page) {
  await button(page, '설정').click();
  await button(page, '앱 정보').click();
  await expect(button(page, '라이선스 고지')).toBeVisible();
}

async function openKeys(page: Page) {
  await page.keyboard.press('F1');
  await button(page, '키 바꾸기').click();
}

const onShelf: Record<string, Case> = {
  '앱 정보': {
    path: shelf + notices,
    ready: '모든 책',
    open: openAbout,
    title: '앱 정보',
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
  },
  '새로워진 점': {
    path: shelf,
    ready: '모든 책',
    open: async (page) => {
      await button(page, '설정').click();
      await button(page, '새로워진 점').click();
      await expect(page.getByRole('region', { name: '새로워진 점' })).toBeFocused();
    },
    title: '새로워진 점',
  },
  단축키: {
    path: shelf,
    ready: '모든 책',
    open: (page) => page.keyboard.press('F1'),
    title: '단축키',
  },
  '동작 하나의 키': {
    path: shelf,
    ready: '모든 책',
    open: async (page) => {
      await openKeys(page);
      await button(page, '다음 쪽 키 바꾸기').click();
    },
    title: '다음 쪽 키 바꾸기',
  },
  '모두 기본값으로': {
    path: shelf,
    ready: '모든 책',
    open: async (page) => {
      await openKeys(page);
      await button(page, '모두 기본값으로').click();
    },
    title: '단축키를 모두 기본값으로 되돌릴까요?',
  },
  오류: {
    path: `${shelf}&error=file_locked`,
    ready: '모든 책',
    title: '다른 프로그램이 파일을 쓰고 있습니다.',
  },
  '서재에서 빼기': {
    path: shelf,
    ready: '모든 책',
    open: async (page) => {
      await button(page, '달빛 정류장 책 정보').click();
      await button(page, '서재에서 빼기').click();
    },
    title: '이 책을 서재에서 뺄까요?',
  },
  '묶음 풀기': {
    path: shelf,
    ready: '모든 책',
    open: async (page) => {
      await button(page, '소금바람 연대기 작품 정보').click();
      await button(page, '묶음 풀기').click();
    },
    title: '작품 묶음을 풀까요?',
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
  },
  '묶음에 넣기': {
    path: shelf,
    ready: '모든 책',
    open: async (page) => {
      await button(page, '달빛 정류장 책 정보').click();
      await button(page, '묶음에 넣기').click();
      await button(page, '묶음에 넣기').click();
    },
    title: '묶음에 넣기',
  },
  '서재의 묶음 풀기': {
    path: `${shelf}&groups=${encodeURIComponent('[["밤에 읽을 책",[4,6]]]')}`,
    ready: '묶음 · 2권',
    open: async (page) => {
      await button(page, '밤에 읽을 책 묶음 정보').click();
      await button(page, '묶음 풀기').click();
    },
    title: '묶음을 풀까요?',
  },
  '하위 폴더가 있는 폴더의 묶음 풀기': {
    path: `${shelf}&folders=${encodeURIComponent('[["소설",[1],[["판타지",[4,6]]]]]')}`,
    ready: '폴더 · 3권',
    open: async (page) => {
      await button(page, '소설 묶음 정보').click();
      await button(page, '묶음 풀기').click();
    },
    title: '묶음을 풀까요?',
  },
};

const onReader: Record<string, Case> = {
  '이어 읽을 책 고르기': {
    path: '/app.html?book=short&choose=many&library=60',
    ready: '20권 있습니다.',
    title: '어느 책에서 이어 읽을까요?',
  },
  '인코딩 고르기': {
    path: '/app.html?book=short&detected=EUC-KR&library=60',
    ready: '글자가 깨져 보이나요?',
    open: (page) => button(page, '인코딩 바꾸기').click(),
    title: '어떤 글이 바르게 보이나요?',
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
    ['새로워진 점', onShelf['새로워진 점'], 'dialog[open] .body'],
    ['이어 읽을 책 고르기', onReader['이어 읽을 책 고르기'], 'dialog[open] .rows'],
    ['인코딩 고르기', onReader['인코딩 고르기'], 'dialog[open] .rows'],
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

test.describe('닫히면 뒤 화면을 놓아준다', () => {
  test.use({ viewport: { width: 1280, height: 720 } });

  const expectReleased = async (page: Page) => {
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    const before = await scrollY(page);
    await page.mouse.move(20, 400);
    await page.mouse.wheel(0, 100);
    await expect.poll(() => scrollY(page)).toBeGreaterThan(before);
  };

  test('빠르게 되풀이해 열고 닫아도 그렇다', async ({ page }) => {
    await page.goto(shelf);
    await expect(page.getByText('모든 책')).toBeVisible();
    for (let i = 0; i < 10; i += 1) {
      await page.keyboard.press('F1');
      await page.keyboard.press('Escape');
    }
    await expectReleased(page);
  });

  for (const again of ['sync', 'microtask']) {
    test(`주 단추가 다른 대화 상자로 이어져도 그렇다: ${again}`, async ({ page }) => {
      await openDialog(page, {
        ...onShelf['오류'],
        path: `${shelf}&error=file_locked&again=${again}`,
      });
      await button(page, '다시 시도').click();
      await frames(page);
      await expect(top(page)).toBeVisible();
      await page.evaluate(() => scrollTo(0, 400));
      await page.mouse.move(20, 400);
      await page.mouse.wheel(0, 100);
      await frames(page);
      expect(await scrollY(page), '이어서 뜬 것에서도 막는다').toBe(400);
      await page.keyboard.press('Escape');
      await expectReleased(page);
    });
  }

  test('떠 있는 동안 책이 열려 화면째 바뀌어도 그렇다', async ({ page }) => {
    await openDialog(page, onShelf['단축키']);
    await page.evaluate(() =>
      dispatchEvent(new CustomEvent('app-event', { detail: { type: 'open_requested', book: 7 } })),
    );
    await expect(page.getByText('바람이 불자 등대의 불빛이 흔들렸다.')).toBeVisible();
    await page.keyboard.press('Control+w');
    await expect(page.getByText('모든 책')).toBeVisible();
    await steady(page);
    await expectReleased(page);
  });

  // 화면째 바뀌면 close 이벤트가 오지 않는다. 대화 상자마다 스스로 놓아야 한다.
  for (const [name, each] of Object.entries({ ...onShelf, ...onReader })) {
    test(`닫히지 않은 채 화면째 바뀌어도 그렇다: ${name}`, async ({ page }) => {
      await openDialog(page, each);
      const before = await top(page).elementHandle();
      await page.evaluate(() =>
        dispatchEvent(
          new CustomEvent('app-event', { detail: { type: 'open_requested', book: 7 } }),
        ),
      );
      await expect.poll(() => before!.evaluate((dialog) => dialog.isConnected)).toBe(false);
      // 목은 새로 연 책에서도 어느 책에서 이어 읽을지 묻는다.
      if (name === '이어 읽을 책 고르기') {
        await expect(top(page)).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.locator('dialog[open]')).toHaveCount(0);
      }
      await page.keyboard.press('Control+w');
      await expect(page.getByText('모든 책')).toBeVisible();
      await steady(page);
      // 돌아온 서재는 읽던 책이 보이는 자리다. 끝이면 더 내려가지 않는다.
      await page.evaluate(() => scrollTo(0, 0));
      await expectReleased(page);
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
