// 누르고 있는 Enter와 Space가 저절로 초점을 받은 단추를 누르지 않는다(#41, docs/DESIGN.md 10장).
import type { Page } from '@playwright/test';
import { expect, test } from './screens';

test.use({ viewport: { width: 1280, height: 720 } });

const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });
const calls = async (page: Page) =>
  JSON.parse((await page.locator('html').getAttribute('data-calls')) ?? '[]') as [
    string,
    unknown,
  ][];
const count = async (page: Page, name: string) =>
  (await calls(page)).filter(([each]) => each === name).length;
const send = (page: Page, name: string) =>
  page.evaluate((name) => dispatchEvent(new CustomEvent(name)), name);

interface Case {
  path: string;
  /** 누를 단추까지 간다. 초점은 거기에 있다. */
  reach?: (page: Page) => Promise<void>;
  /** 누르고 있는 동안 초점이 저절로 옮겨 가는 곳. */
  lands: (page: Page) => ReturnType<typeof button>;
  /** 누르고 있는 동안 일어난 일을 센다. 처음 누른 것 말고는 바뀌지 않아야 한다. */
  done: (page: Page) => Promise<unknown>;
  /** 새로 눌렀을 때 일어나는 일. */
  then: (page: Page) => Promise<void>;
}

const focus = (name: string | RegExp) => async (page: Page) => {
  await button(page, name).first().focus();
};
const inLibrary = (page: Page) => page.getByRole('heading', { name: '서재', exact: true });
const reading = async (page: Page) => {
  await expect(page.locator('[data-seg]').first()).toBeAttached();
};
const bar = (page: Page) => page.getByRole('toolbar', { name: '도구 막대' });
const dialogs = (page: Page) => page.locator('dialog[open]').count();
const panels = (page: Page) => page.locator('aside').count();

const cases: Record<string, Case> = {
  '본문에서 도구 막대': {
    path: '/app.html?library=6&book=short&open=2',
    reach: reading,
    lands: bar,
    done: async (page) => [await bar(page).count(), await inLibrary(page).count()],
    then: async (page) => {
      await expect(bar(page)).toHaveCount(0);
      await expect(inLibrary(page)).toHaveCount(0);
    },
  },
  '[서재]에서 이어 읽기': {
    path: '/app.html?library=6&book=short&open=2',
    reach: async (page) => {
      await reading(page);
      await page.keyboard.press('Enter');
      await expect(bar(page)).toBeFocused();
      await page.keyboard.press('ArrowRight');
      await expect(button(page, '서재')).toBeFocused();
    },
    lands: (page) => button(page, '이어 읽기'),
    done: (page) => count(page, 'reader_open'),
    then: (page) => expect.poll(() => count(page, 'reader_open')).toBe(2),
  },
  '[이어 읽기]에서 첫 실행 안내': {
    path: '/app.html?library=6&guide',
    reach: (page) => expect(button(page, '이어 읽기')).toBeFocused(),
    lands: (page) => button(page, '알겠습니다'),
    done: (page) => button(page, '알겠습니다').count(),
    then: (page) => expect(button(page, '알겠습니다')).toHaveCount(0),
  },
  '[이어 읽기]에서 책 고르기': {
    path: '/app.html?library=6&choose',
    reach: (page) => expect(button(page, '이어 읽기')).toBeFocused(),
    lands: (page) => page.locator('dialog[open] :focus'),
    done: (page) => count(page, 'reader_choose'),
    then: (page) => expect.poll(() => count(page, 'reader_choose')).toBe(1),
  },
  '서재의 [설정]에서 시트의 닫기': {
    path: '/app.html?library=6',
    reach: focus('설정'),
    lands: (page) => button(page, '닫기'),
    done: panels,
    then: (page) => expect(page.getByRole('complementary')).toHaveAccessibleName('고른 책'),
  },
  '막대의 [목차]에서 서랍': {
    path: '/app.html?book=short',
    reach: async (page) => {
      await reading(page);
      await page.keyboard.press('Enter');
      await focus('목차')(page);
    },
    lands: (page) => page.locator('aside ol :focus'),
    done: panels,
    then: (page) => expect(page.locator('html')).toHaveAttribute('data-reads', /"save"/),
  },
  '[서재에서 빼기]에서 대화 상자': {
    path: '/app.html?library=6',
    reach: async (page) => {
      await button(page, '달빛 정류장 책 정보').press('Enter');
      await focus('서재에서 빼기')(page);
    },
    lands: (page) => page.locator('dialog[open] :focus'),
    done: async (page) => [await count(page, 'library_remove'), await dialogs(page)],
    then: (page) => expect(page.locator('dialog[open]')).toHaveCount(0),
  },
  '[묶음 풀기]에서 대화 상자': {
    path: '/app.html?library=6&works',
    reach: async (page) => {
      await button(page, '소금바람 연대기 작품 정보').press('Enter');
      await focus('묶음 풀기')(page);
    },
    lands: (page) => page.locator('dialog[open] :focus'),
    done: async (page) => [await count(page, 'work_dissolve'), await dialogs(page)],
    then: (page) => expect(page.locator('dialog[open]')).toHaveCount(0),
  },
  '[묶기]에서 제목 칸': {
    path: '/app.html?library=6',
    reach: async (page) => {
      await button(page, '달빛 정류장 책 정보').press('Enter');
      await button(page, '작품으로 묶기').press('Enter');
      const boxes = page.getByRole('checkbox');
      await boxes.nth(1).press('Space');
      await focus('묶기')(page);
    },
    lands: (page) => page.getByRole('textbox', { name: '작품 제목' }),
    done: (page) => count(page, 'work_create'),
    then: (page) => expect.poll(() => count(page, 'work_create')).toBe(1),
  },
};

for (const [name, { path, reach, lands, done, then }] of Object.entries(cases)) {
  test(`Enter를 누르고 있어도 새로 초점을 받은 것은 눌리지 않는다: ${name}`, async ({ page }) => {
    await page.goto(path);
    await expect(page.locator('main')).toBeVisible();
    await reach?.(page);
    await page.keyboard.down('Enter');
    await expect(lands(page)).toBeFocused();
    const before = await done(page);
    for (let i = 0; i < 5; i += 1) await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
    // 늦게 일어나는 것까지 본다.
    await page.waitForTimeout(250);
    expect(await done(page)).toEqual(before);
    await expect(lands(page)).toBeFocused();

    await page.keyboard.press('Enter');
    await then(page);
  });
}

for (const key of ['Enter', 'Space']) {
  test(`누르고 있는 동안 뜬 오류 대화 상자는 닫히지 않는다: ${key}`, async ({ page }) => {
    await page.goto('/app.html?book=short&error=file_locked&later');
    await reading(page);
    await page.keyboard.down(key);
    await send(page, 'show-error');
    await expect(page.locator('dialog[open]')).toBeVisible();
    for (let i = 0; i < 5; i += 1) await page.keyboard.down(key);
    await page.keyboard.up(key);
    await page.waitForTimeout(250);
    await expect(page.locator('html')).not.toHaveAttribute('data-ran');
    await expect(page.locator('dialog[open]')).toBeVisible();
    await page.keyboard.press(key);
    await expect(page.locator('html')).toHaveAttribute('data-ran', /./);
  });
}

test('화면 읽기 프로그램처럼 click만 와도 누른 것이다', async ({ page }) => {
  await page.goto('/app.html?library=6&book=short&open=2');
  await reading(page);
  await page.keyboard.down('Enter');
  await expect(bar(page)).toBeFocused();
  await page.keyboard.down('Enter');
  await button(page, '서재').evaluate((element: HTMLElement) => element.click());
  await expect(inLibrary(page)).toBeVisible();
  await page.keyboard.up('Enter');
});

test('같은 단추를 누르고 있어도 켜고 끄기를 되풀이하지 않는다', async ({ page }) => {
  await page.goto('/app.html?book=short');
  await reading(page);
  await page.keyboard.press('Enter');
  await button(page, '전체 화면').focus();
  for (let i = 0; i < 4; i += 1) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect.poll(() => count(page, 'window_set_fullscreen')).toBe(1);
  await page.waitForTimeout(200);
  expect(await count(page, 'window_set_fullscreen')).toBe(1);
});

test('찾기는 Enter를 누르고 있어도 한 번만 한다', async ({ page }) => {
  await page.goto('/app.html?book=short');
  await reading(page);
  await page.keyboard.press('Control+f');
  await page.getByRole('textbox', { name: '찾을 말' }).fill('지도');
  for (let i = 0; i < 4; i += 1) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(page.getByText('개를 찾았습니다.')).toBeVisible();
  expect(await count(page, 'search_start')).toBe(1);
});

test('글자 크기와 결과 옮기기 단추는 누르고 있으면 이어서 바뀐다', async ({ page }) => {
  await page.goto('/app.html?book=short');
  await reading(page);
  await page.keyboard.press('Control+,');
  await button(page, '글자 크게').focus();
  for (let i = 0; i < 4; i += 1) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(page.getByRole('group', { name: '글자 크기' }).getByRole('status')).toHaveText('23');

  await page.keyboard.press('Control+f');
  await page.getByRole('textbox', { name: '찾을 말' }).fill('지도');
  await page.keyboard.press('Enter');
  await expect(page.getByText('개를 찾았습니다.')).toBeVisible();
  await button(page, '다음 결과').focus();
  for (let i = 0; i < 3; i += 1) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await page.waitForTimeout(200);
  const rows = page.locator('aside [aria-current="true"]');
  await expect(rows).toHaveCount(1);
  await expect(page.locator('aside li:has([aria-current="true"])')).toHaveAttribute(
    'aria-posinset',
    '3',
  );
});
