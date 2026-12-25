import type { Locator, Page } from '@playwright/test';
import { mockNotices } from '../../src/lib/ipc/mock/app';
import { changedPixels } from './pixels';
import { expect, settled, test } from './screens';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const calls = async (page: Page) =>
  JSON.parse((await page.locator('html').getAttribute('data-calls')) ?? '[]') as unknown[];
/** 목이 기다리던 답을 주게 한다. */
const send = (page: Page, name: 'info-go' | 'notices-go') =>
  page.evaluate((name) => dispatchEvent(new Event(name)), name);
const about = (page: Page) => page.getByRole('dialog', { name: '앱 정보' });
const notices = (page: Page) => page.getByRole('dialog', { name: '라이선스 고지' });
const region = (page: Page) => page.getByRole('region', { name: '라이선스 고지' });
const withNotices = { info: '{"notices_available":true}' };

async function openSheet(page: Page, query: Record<string, string> = {}) {
  await page.goto(`/app.html?${new URLSearchParams(query)}`);
  await expect(page.getByText('버전 9.8.7')).toBeVisible();
  await button(page, '설정').click();
  await expect(page.getByRole('heading', { name: '앱', exact: true })).toBeVisible();
}

async function openAbout(page: Page, query: Record<string, string> = {}) {
  await openSheet(page, query);
  await button(page, '앱 정보').click();
  await expect(about(page)).toBeVisible();
}

async function openNotices(page: Page, query: Record<string, string> = {}) {
  await openAbout(page, { ...withNotices, ...query });
  await button(page, '라이선스 고지').click();
  await expect(notices(page)).toBeVisible();
}

const scrolled = (page: Page) => region(page).evaluate((element) => element.scrollTop);

/**
 * 키로 스크롤하고 움직임이 끝나기를 기다린다. 움직임이 끝나는 순간에 온 다음 키는 Chromium이 버려,
 * 바쁜 컴퓨터에서는 끝까지 가지 않는다(#76).
 */
async function scrollBy(page: Page, key: string) {
  await region(page).evaluate((element) => {
    delete element.dataset.ended;
    const ended = () => (element.dataset.ended = 'true');
    element.addEventListener('scrollend', ended, { once: true });
  });
  await page.keyboard.press(key);
  await expect(region(page)).toHaveAttribute('data-ended', 'true');
}

test.describe('앱 정보', () => {
  test('버전을 보이고, 고지가 없는 빌드에서는 없다고 알린다', async ({ page }) => {
    await openAbout(page);
    await expect(about(page).getByRole('definition')).toHaveText(['9.8.7', '120.0.0.0']);
    await expect(
      about(page).getByText('라이선스 고지는 설치 파일로 설치한 앱에만 들어 있습니다.'),
    ).toBeVisible();
    await expect(button(page, '라이선스 고지')).toHaveCount(0);
  });

  test('WebView2 버전을 읽지 못했으면 알 수 없다고 보인다', async ({ page }) => {
    await openAbout(page, { info: '{"webview_version":null}' });
    await expect(about(page).getByRole('definition')).toHaveText(['9.8.7', '알 수 없음']);
  });

  test('정보를 받지 못해도 저장소와 문제 보고서는 쓸 수 있다', async ({ page }) => {
    await openAbout(page, { app_info_again: 'internal' });
    await expect(about(page).getByText('버전을 불러오지 못했습니다.')).toBeVisible();
    await button(page, '저장소 열기').click();
    expect(await calls(page)).toEqual([['app_open_external', { target: 'repository' }]]);
    await button(page, '문제 보고서 복사').click();
    await expect(about(page).getByText('복사했습니다.')).toBeVisible();
  });

  test('늦게 온 정보도 보이고, 기다리다 닫아도 된다', async ({ page }) => {
    await openAbout(page, { info_waits: '' });
    await expect(about(page).getByText('버전 확인 중')).toBeVisible();
    await send(page, 'info-go');
    await expect(about(page).getByRole('definition')).toHaveText(['9.8.7', '120.0.0.0']);
    await page.keyboard.press('Escape');
    await button(page, '앱 정보').click();
    await expect(about(page).getByText('버전 확인 중')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(about(page)).toHaveCount(0);
    // 닫은 뒤에 온 정보가 오류를 내지 않는지 본다.
    await send(page, 'info-go');
    await page.waitForTimeout(100);
  });

  test('키보드로 열고 Esc로 닫으면 연 단추로 돌아오고 시트는 남는다', async ({ page }) => {
    await openSheet(page);
    await button(page, '앱 정보').focus();
    await page.keyboard.press('Enter');
    await expect(button(page, '닫기').last()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(about(page)).toHaveCount(0);
    await expect(button(page, '앱 정보')).toBeFocused();
    await expect(page.getByRole('heading', { name: '보기 설정' })).toBeVisible();
  });

  test('연 Enter를 누르고 있어도 닫히지 않는다', async ({ page }) => {
    await openSheet(page);
    await button(page, '앱 정보').focus();
    await page.keyboard.down('Enter');
    await expect(about(page)).toBeVisible();
    for (let i = 0; i < 5; i += 1) await page.keyboard.down('Enter');
    await expect(about(page)).toBeVisible();
    await page.keyboard.up('Enter');
  });

  test('저장소를 열지 못하면 알리고, 닫으면 앱 정보로 돌아온다', async ({ page }) => {
    await openAbout(page, { app_open_external: 'internal' });
    await button(page, '저장소 열기').click();
    const failed = page.getByRole('dialog', { name: '예상하지 못한 문제가 생겼습니다.' });
    await expect(failed).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(failed).toHaveCount(0);
    await expect(about(page)).toBeVisible();
    await expect(button(page, '저장소 열기')).toBeFocused();
  });

  test('책을 읽다가 열어도 본문의 키가 듣지 않는다', async ({ page }) => {
    await page.goto('/app.html?book=lighthouse');
    await expect(page.getByText('0%')).toBeVisible();
    await page.keyboard.press('Enter');
    await button(page, '설정').click();
    await button(page, '앱 정보').click();
    await expect(about(page)).toBeVisible();
    await page.keyboard.press('PageDown');
    await page.keyboard.press('Escape');
    await expect(about(page)).toHaveCount(0);
    await expect(page.getByRole('heading', { name: '보기 설정' })).toBeVisible();
    await expect(page.getByText('0%')).toBeVisible();
  });
});

test.describe('라이선스 고지', () => {
  test('글자 그대로 모두 보이고 HTML로 해석하지 않는다', async ({ page }) => {
    await openNotices(page);
    await expect(region(page)).toContainText('고지의 끝 <img src="x" alt="달">');
    // 끝의 줄바꿈은 틀의 빈칸과 구분되지 않는다.
    expect(await region(page).evaluate((element) => element.textContent.trim())).toBe(
      mockNotices.trim(),
    );
    expect(mockNotices.length).toBeGreaterThan(350_000);
    await expect(region(page).locator('b, img')).toHaveCount(0);
  });

  test('열면 바로 방향키로 읽고, 끝까지 가고, Esc로 하나씩 나온다', async ({ page }) => {
    await openNotices(page);
    await expect(region(page)).toBeFocused();
    await expect(region(page)).toContainText('등대 묶음 1 ');
    await scrollBy(page, 'PageDown');
    expect(await scrolled(page)).toBeGreaterThan(100);
    await scrollBy(page, 'End');
    await expect
      .poll(() =>
        region(page).evaluate((e) => Math.round(e.scrollHeight - e.scrollTop - e.clientHeight)),
      )
      .toBe(0);
    await scrollBy(page, 'Home');
    await expect.poll(() => scrolled(page)).toBe(0);

    await page.keyboard.press('Tab');
    await expect(notices(page).getByRole('button', { name: '닫기' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(notices(page)).toHaveCount(0);
    await expect(button(page, '라이선스 고지')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(about(page)).toHaveCount(0);
    await expect(button(page, '앱 정보')).toBeFocused();
  });

  test('초점이 있는 글에 2px 강조색 표시가 보인다', async ({ page }) => {
    await openNotices(page, { settings: '{"theme.name":"light","theme.follow_os":false}' });
    // 글이 오기 전에는 글 영역이 Tab으로 멈추지 않아, Shift+Tab이 초점을 문서 밖으로 보낸다(#200).
    await expect(region(page)).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(notices(page).getByRole('button', { name: '닫기' })).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(region(page)).toBeFocused();
    await expect(region(page)).toHaveCSS('outline', '2px solid rgb(154, 74, 46)');
  });

  test('읽지 못하면 알리고, 다시 시도하면 글에 초점이 간다', async ({ page }) => {
    await openNotices(page, { app_notices: 'internal', notices_waits: '' });
    await expect(page.getByText('라이선스 고지를 불러오는 중입니다.')).toBeVisible();
    await send(page, 'notices-go');
    await expect(page.getByText('라이선스 고지를 불러오지 못했습니다.')).toBeVisible();
    await button(page, '다시 시도').click();
    await expect(page.getByText('라이선스 고지를 불러오는 중입니다.')).toBeVisible();
    await send(page, 'notices-go');
    await expect(region(page)).toContainText('등대 묶음 1 ');
    await expect(region(page)).toBeFocused();
    await expect(button(page, '다시 시도')).toHaveCount(0);
    expect(await calls(page)).toEqual([['app_notices'], ['app_notices']]);
  });

  test('불러오는 중에 닫았다가 다시 열 수 있다', async ({ page }) => {
    await openNotices(page, { notices_waits: '' });
    await expect(page.getByText('라이선스 고지를 불러오는 중입니다.')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(notices(page)).toHaveCount(0);
    await button(page, '라이선스 고지').click();
    await expect(page.getByText('라이선스 고지를 불러오는 중입니다.')).toBeVisible();
    await send(page, 'notices-go');
    await expect(region(page)).toContainText('등대 묶음 1 ');
  });

  test('글자를 키워도 여는 데 걸리는 시간이 길지 않다', async ({ page }) => {
    await openNotices(page);
    await expect(region(page)).toContainText('고지의 끝');
    const elapsed = await page.evaluate(async () => {
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      await frame();
      const start = performance.now();
      document.documentElement.style.fontSize = '200%';
      await frame();
      await frame();
      return performance.now() - start;
    });
    // 멈춘 것처럼 보이는 1초를 넘지 않는지만 본다.
    expect(elapsed).toBeLessThan(1_000);
    const overflow = await notices(page).evaluate((each) => each.scrollWidth - each.clientWidth);
    expect(overflow).toBe(0);
    await expect(notices(page).getByRole('button', { name: '닫기' })).toBeInViewport();
  });
});

// 빈 글 영역에 초점이 먼저 가면 NVDA가 글을 건너뛰고 [닫기]부터 읽는다(#192). 늦고 빠름이 아니라 글과
// 초점이 온 차례를 본다. 고지는 시험이 `arrive`를 부를 때까지 오지 않는다.
test.describe('라이선스 고지의 초점', () => {
  const [firstLine = ''] = mockNotices.split('\n');
  const loading = (page: Page) =>
    notices(page).getByRole('status').getByText('라이선스 고지를 불러오는 중입니다.');
  const failed = (page: Page) =>
    notices(page).getByRole('status').getByText('라이선스 고지를 불러오지 못했습니다.');
  const close = (page: Page) => notices(page).getByRole('button', { name: '닫기' });
  const opener = (page: Page) => button(page, '라이선스 고지');
  const arrive = (page: Page) => send(page, 'notices-go');

  /** 글 영역이 초점을 받을 때마다 그때 글이 들어 있었는지 적는다. */
  const watchRegion = (page: Page) =>
    page.evaluate((firstLine) => {
      const { dataset } = document.documentElement;
      dataset.regionFocus = '';
      document.addEventListener('focusin', ({ target }) => {
        const element = target as HTMLElement;
        if (element.getAttribute('role') !== 'region') return;
        const filled = element.textContent.trim().startsWith(firstLine);
        dataset.regionFocus += filled ? '[글 있음]' : '[비어 있음]';
      });
    }, firstLine);
  const regionFocus = (page: Page) => page.locator('html').getAttribute('data-region-focus');

  /** 고지를 열고 글을 기다리는 데까지 간다. */
  async function openWaiting(page: Page, query: Record<string, string> = {}) {
    await openAbout(page, { ...withNotices, notices_waits: '', ...query });
    await watchRegion(page);
    await opener(page).focus();
    await page.keyboard.press('Enter');
    await expect(loading(page)).toBeVisible();
  }

  async function openFailed(page: Page) {
    await openWaiting(page, { app_notices: 'internal' });
    await arrive(page);
    await expect(failed(page)).toBeVisible();
  }

  async function retry(page: Page) {
    await button(page, '다시 시도').focus();
    await page.keyboard.press('Enter');
    await expect(loading(page)).toBeVisible();
  }

  const expectFocusInside = (page: Page) =>
    expect
      .poll(() => notices(page).evaluate((each) => each.contains(document.activeElement)))
      .toBe(true);

  /** 글이 온 뒤에 늦게 일어나는 초점 옮기기까지 기다린다. */
  const settle = (page: Page) =>
    page.evaluate(async () => {
      for (let i = 0; i < 3; i += 1) await new Promise((done) => requestAnimationFrame(done));
      await new Promise((done) => setTimeout(done, 50));
    });

  test('글이 든 뒤에 초점이 글 영역으로 간다', async ({ page }) => {
    await openWaiting(page);
    await arrive(page);
    await expect(region(page)).toContainText(firstLine);
    await expect(region(page)).toBeFocused();
    await expect(loading(page)).toHaveCount(0);
    expect(await regionFocus(page)).toBe('[글 있음]');
    expect(await scrolled(page)).toBe(0);
  });

  test('글이 오기 전에는 초점이 대화 상자 안에 있고, Esc로 닫힌다', async ({ page }) => {
    await openWaiting(page);
    await expectFocusInside(page);
    await page.keyboard.press('Escape');
    await expect(notices(page)).toHaveCount(0);
    await expect(about(page)).toBeVisible();
  });

  test('글이 오기 전에 연 Enter를 누르고 있어도 닫히지 않는다', async ({ page }) => {
    await openAbout(page, { ...withNotices, notices_waits: '' });
    await opener(page).focus();
    await page.keyboard.down('Enter');
    await expect(loading(page)).toBeVisible();
    for (let i = 0; i < 5; i += 1) await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
    await settle(page);
    await expect(loading(page)).toBeVisible();
    await expectFocusInside(page);
  });

  for (const [when, wait] of [
    ['처음 열 때', openWaiting],
    [
      '다시 시도할 때',
      async (page: Page) => {
        await openFailed(page);
        await retry(page);
      },
    ],
  ] as const) {
    test(`글이 오기 전에 옮긴 초점은 글이 와도 그대로다: ${when}`, async ({ page }) => {
      await wait(page);
      // 처음 초점이 어디든 Tab으로 [닫기]까지 옮긴다.
      await expect(async () => {
        await page.keyboard.press('Tab');
        await expect(close(page)).toBeFocused({ timeout: 200 });
      }).toPass({ intervals: [0] });
      await page.evaluate(() => (document.documentElement.dataset.regionFocus = ''));
      await arrive(page);
      await expect(region(page)).toContainText(firstLine);
      await settle(page);
      await expect(close(page)).toBeFocused();
      expect(await regionFocus(page)).toBe('');
    });
  }

  test('다시 시도하는 동안 초점이 사라지지 않고, 글이 든 뒤에 글 영역으로 간다', async ({
    page,
  }) => {
    await openFailed(page);
    await expectFocusInside(page);
    await retry(page);
    await expect(button(page, '다시 시도')).toHaveCount(0);
    await expectFocusInside(page);
    await arrive(page);
    await expect(region(page)).toContainText(firstLine);
    await expect(region(page)).toBeFocused();
    expect(await regionFocus(page)).toBe('[글 있음]');
  });

  test('기다리는 동안과 실패한 뒤에 대화 상자의 설명이 그 글이다', async ({ page }) => {
    const [waiting, unread] = [
      '라이선스 고지를 불러오는 중입니다.',
      '라이선스 고지를 불러오지 못했습니다.',
    ];
    await openWaiting(page, { app_notices: 'internal' });
    await expect(notices(page)).toHaveAccessibleDescription(waiting);
    await arrive(page);
    await expect(notices(page)).toHaveAccessibleDescription(unread);
    await retry(page);
    await expect(notices(page)).toHaveAccessibleDescription(waiting);
    await arrive(page);
    await expect(region(page)).toContainText(firstLine);
    await expect(notices(page)).not.toHaveAccessibleDescription(/불러오/);
  });

  /** 초점이 있는 요소의 둘레와, 초점 표시를 지웠을 때 3:1 넘게 달라지는 픽셀의 수. */
  async function focusRing(page: Page) {
    await settled(page);
    const shoot = async () =>
      (await page.screenshot({ animations: 'disabled' })).toString('base64');
    const shown = await shoot();
    const around = await page.evaluate(() => {
      const hidden = new CSSStyleSheet();
      hidden.replaceSync('*, ::before, ::after { outline: none !important; }');
      document.adoptedStyleSheets = [hidden];
      const { offsetWidth, offsetHeight } = document.activeElement as HTMLElement;
      return 2 * (offsetWidth + offsetHeight);
    });
    const hidden = await shoot();
    await page.evaluate(() => (document.adoptedStyleSheets = []));
    return { around, changed: await page.evaluate(changedPixels, [hidden, shown]) };
  }

  for (const [name, theme, forcedColors] of [
    ['밝은 테마', 'light', 'none'],
    ['어두운 테마', 'dark', 'none'],
    ['세피아 테마', 'sepia', 'none'],
    ['밝은 대비 테마', 'light', 'active'],
    ['어두운 대비 테마', 'dark', 'active'],
  ] as const) {
    test(`기다리는 동안과 실패한 뒤에도 초점 표시가 보인다: ${name}`, async ({ page }) => {
      await page.emulateMedia({ forcedColors, colorScheme: theme === 'dark' ? 'dark' : 'light' });
      const unseen: string[] = [];
      /** 둘레를 도는 1px 선만큼은 보여야 한다(contrast.test.ts와 같은 기준). */
      const look = async (when: string) => {
        await expectFocusInside(page);
        const { around, changed } = await focusRing(page);
        if (changed < around) unseen.push(`${when} ${changed}/${around}`);
      };
      await openWaiting(page, { app_notices: 'internal', theme });
      await look('불러오는 동안');
      await arrive(page);
      await expect(failed(page)).toBeVisible();
      await look('실패한 뒤');
      await retry(page);
      await look('다시 시도하는 동안');
      expect(unseen).toEqual([]);
    });
  }

  const states = {
    '글이 오기 전': openWaiting,
    '글이 온 뒤': async (page: Page) => {
      await openWaiting(page);
      await arrive(page);
      await expect(region(page)).toContainText(firstLine);
    },
    '읽지 못한 뒤': openFailed,
  };
  for (const [state, reach] of Object.entries(states)) {
    for (const way of ['Esc', '닫기 단추', '닫기 단추의 Space']) {
      test(`닫으면 연 단추로 초점이 돌아온다: ${state}, ${way}`, async ({ page }) => {
        await reach(page);
        if (way !== 'Esc') await close(page).focus();
        const key = { Esc: 'Escape', '닫기 단추': 'Enter' }[way] ?? 'Space';
        await page.keyboard.press(key);
        await expect(notices(page)).toHaveCount(0);
        await expect(opener(page)).toBeFocused();
        // 닫은 뒤에 온 글도 초점을 가져가지 않는다.
        await arrive(page);
        await settle(page);
        await expect(opener(page)).toBeFocused();
      });
    }
  }
});

// 창 공통의 키 처리(#41, docs/DESIGN.md 10장)를 새 대화 상자도 따르는지 본다.
test.describe('대화 상자와 단축키', () => {
  for (const [name, open, dialog] of [
    ['앱 정보', openAbout, about],
    ['라이선스 고지', openNotices, notices],
  ] as const) {
    test(`떠 있는 동안 F1과 Ctrl+O는 듣지 않고 F11은 듣는다: ${name}`, async ({ page }) => {
      await open(page);
      for (const key of ['F1', 'Control+o', 'F11']) await page.keyboard.press(key);
      const heard = async () =>
        (await calls(page)).filter((call) => !(call as string[]).includes('app_notices'));
      await expect.poll(heard).toEqual([['window_set_fullscreen', true]]);
      await expect(page.getByRole('dialog', { name: '단축키', exact: true })).toHaveCount(0);
      await expect(dialog(page)).toBeVisible();
    });
  }

  for (const key of ['Enter', 'Space']) {
    test(`길게 눌러도 한 번만 열리고 한 번만 닫힌다: ${key}`, async ({ page }) => {
      /** 단추를 길게 누른다. 초점이 `lands`로 옮겨 가 거기에 머물러야 한다. */
      const hold = async (from: Locator, lands: Locator) => {
        await from.focus();
        await page.keyboard.down(key);
        // Enter는 누를 때, Space는 뗄 때 단추가 눌린다.
        if (key === 'Enter') await expect(lands).toBeFocused();
        for (let i = 0; i < 5; i += 1) await page.keyboard.down(key);
        await page.keyboard.up(key);
        // 늦게 일어나는 것까지 본다.
        await page.waitForTimeout(250);
        await expect(lands).toBeFocused();
      };
      const close = (dialog: Locator) => dialog.getByRole('button', { name: '닫기' });

      await openSheet(page, withNotices);
      await hold(button(page, '앱 정보'), close(about(page)));
      await hold(button(page, '라이선스 고지'), region(page));
      await hold(close(notices(page)), button(page, '라이선스 고지'));
      await expect(notices(page)).toHaveCount(0);
      await hold(close(about(page)), button(page, '앱 정보'));
      await expect(about(page)).toHaveCount(0);
    });
  }
});

test.describe('데이터 폴더 열기', () => {
  test('누르면 연다', async ({ page }) => {
    await openSheet(page);
    await expect(button(page, '데이터 폴더 열기')).toHaveAccessibleDescription(
      '데이터를 복사해 두려면 앱을 닫고 이 폴더를 통째로 복사하세요.',
    );
    await button(page, '데이터 폴더 열기').click();
    expect(await calls(page)).toEqual([['app_open_data_folder']]);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('폴더가 없으면 알리고 닫는다', async ({ page }) => {
    await openSheet(page, { app_open_data_folder: 'data_folder_missing' });
    await button(page, '데이터 폴더 열기').click();
    const failed = page.getByRole('dialog', { name: '데이터 폴더를 찾지 못했습니다.' });
    await expect(failed).toHaveAccessibleDescription('앱을 다시 시작하세요.');
    await expect(failed.getByRole('button', { name: '닫기' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(failed).toHaveCount(0);
    await expect(button(page, '데이터 폴더 열기')).toBeFocused();
  });

  test('열지 못하면 다시 시도할 수 있다', async ({ page }) => {
    await openSheet(page, { app_open_data_folder: 'data_folder_failed' });
    await button(page, '데이터 폴더 열기').click();
    const failed = page.getByRole('dialog', { name: '데이터 폴더를 열지 못했습니다.' });
    await expect(failed.getByRole('button', { name: '다시 시도' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(failed).toHaveCount(0);
    expect(await calls(page)).toEqual([['app_open_data_folder'], ['app_open_data_folder']]);
  });

  test('저장된 데이터가 손상됐으면 그 알림과 설정 시트에서 연다', async ({ page }) => {
    await page.goto('/app.html?settings_get=db_corrupt');
    const corrupt = page.getByRole('dialog', { name: '저장된 데이터가 손상되었습니다.' });
    await expect(corrupt.getByRole('button', { name: '데이터 폴더 열기' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(corrupt).toHaveCount(0);
    expect(await calls(page)).toEqual([['app_open_data_folder']]);

    await button(page, '설정').click();
    await expect(page.getByText('설정을 불러오지 못했습니다.')).toBeVisible();
    await button(page, '데이터 폴더 열기').click();
    await expect.poll(async () => (await calls(page)).length).toBe(2);
    await expect(page.getByRole('switch', { name: '업데이트 확인' })).toHaveCount(0);
  });
});
