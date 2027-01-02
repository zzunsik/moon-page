// 업데이트한 뒤의 새로워진 점과 설정에서 다시 보는 것(#289). 글은 pages/changelog.md의 지어낸 것이다.
// 첫 설치와 업데이트를 구별하는 일은 Rust 시험이, 다시 켰을 때 다시 뜨는지는 연기 시험이 본다.
import type { Page } from '@playwright/test';
import type { AppEvent } from '../../src/lib/ipc/types/AppEvent';
import { expect, libraryShown, settled, steady, test } from './screens';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const notes = (page: Page) => page.getByRole('dialog', { name: '새로워진 점' });
const region = (page: Page) => page.getByRole('region', { name: '새로워진 점' });
const dialogs = (page: Page) => page.locator('dialog[open]');
const versions = (page: Page) => notes(page).getByRole('heading', { level: 3 });
const continueCard = (page: Page) => page.getByRole('button', { name: /^이어 읽기/ });
/** 확인한 것을 적은 횟수. */
const seen = async (page: Page) => {
  const calls = JSON.parse((await page.locator('html').getAttribute('data-calls')) ?? '[]');
  return (calls as unknown[][]).filter(([name]) => name === 'app_release_notes_seen').length;
};
const send = (page: Page, event: AppEvent) =>
  page.evaluate((detail) => dispatchEvent(new CustomEvent('app-event', { detail })), event);
/** 떴어야 할 것이 떴을 만큼 기다린다. */
const frames = (page: Page) =>
  page.evaluate(async () => {
    for (let i = 0; i < 12; i += 1) await new Promise((done) => requestAnimationFrame(done));
  });

const updated = { type: 'updated', version: '9.8.7', since: '9.7.0' } as const;
const failed = { type: 'open_failed', error: { code: 'not_text', retry: false } } as const;
const book = '바람이 불자 등대의 불빛이 흔들렸다.';

async function open(page: Page, query: string) {
  await page.goto(`/app.html?${query}`);
  await libraryShown(page);
  await steady(page);
}

/** 업데이트한 뒤 서재에 새로워진 점이 뜬 모습. */
async function openUpdated(page: Page, query = '') {
  await open(page, `library=6&updated=9.8.7&since=9.7.0${query}`);
  await expect(notes(page)).toBeVisible();
}

test.describe('업데이트한 뒤', () => {
  test('확인하지 않은 버전만 새것부터, 날짜와 소제목과 목록까지 보인다', async ({ page }) => {
    await openUpdated(page);

    await expect(versions(page)).toHaveText([
      /^\s*9\.8\.7\s+2026-12-24\s*$/,
      /^\s*9\.8\.0\s+2026-11-30\s*$/,
    ]);
    await expect(notes(page).getByRole('heading', { level: 4 })).toHaveText([
      '읽기',
      '서재',
      '서재',
    ]);
    await expect(notes(page).getByRole('listitem')).toHaveText([
      '안개가 낀 밤에도 마지막 쪽까지 불빛이 닿습니다. 전에는 긴 문단의 끝에서 불이 꺼지기도 했습니다.',
      'Ctrl+L을 누르면 등대지기를 부릅니다.',
      '[파일 열기]로 연 항해 일지도 항구 안내대로 묶습니다.',
      '<b>굵은 글씨</b>처럼 적은 글은 글자 그대로 보입니다.',
      '배를 항구마다 나눠 봅니다.',
      '오래 비운 배는 맨 뒤로 갑니다.',
    ]);
    await expect(notes(page).getByText('등대의 불빛을 고쳤습니다.')).toBeVisible();
    await expect(notes(page).locator('strong')).toHaveText(['마지막 쪽']);
    await expect(notes(page).locator('a, b'), '링크와 HTML을 만들지 않는다').toHaveCount(0);
  });

  test('어디까지 확인했는지 모르면 지금 버전만 보인다', async ({ page }) => {
    await open(page, 'library=6&updated=9.8.7');
    await expect(versions(page)).toHaveText([/^\s*9\.8\.7\s/]);
  });

  test('보일 구간이 없으면 빈 창을 띄우지 않고 확인한 것으로 적지도 않는다', async ({ page }) => {
    await open(page, 'library=6&updated=9.9.0-rc.1');
    await frames(page);
    await expect(dialogs(page)).toHaveCount(0);
    expect(await seen(page)).toBe(0);
    await expect(continueCard(page)).toBeFocused();
    // 알림이 오는 길은 살아 있다.
    await send(page, updated);
    await expect(notes(page)).toBeVisible();
  });

  for (const [how, close] of [
    ['[닫기]', (page: Page) => button(page, '닫기').click()],
    ['Esc', (page: Page) => page.keyboard.press('Escape')],
  ] as const) {
    test(`${how}로 닫으면 확인한 것으로 한 번 적고 초점은 서재로 간다`, async ({ page }) => {
      await openUpdated(page);
      await expect(region(page)).toBeFocused();
      expect(await seen(page), '닫기 전').toBe(0);

      await close(page);

      await expect(dialogs(page)).toHaveCount(0);
      await expect.poll(() => seen(page)).toBe(1);
      await expect(continueCard(page)).toBeFocused();
      await frames(page);
      await expect(dialogs(page), '다시 뜨지 않는다').toHaveCount(0);
      expect(await seen(page)).toBe(1);
    });
  }

  test('확인한 것을 적지 못해도 닫히고 앱을 그대로 쓴다', async ({ page }) => {
    await openUpdated(page, '&app_release_notes_seen=db_busy');
    await page.keyboard.press('Escape');
    await expect.poll(() => seen(page)).toBe(1);
    await frames(page);
    await expect(dialogs(page), '오류도 알리지 않는다').toHaveCount(0);
    await expect(continueCard(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByText(book)).toBeVisible();
  });
});

test.describe('미루기', () => {
  test('책을 바로 열며 시작하면 읽는 동안 뜨지 않고 서재로 나오면 뜬다', async ({ page }) => {
    // 잠깐 떴다가 사라진 것도 잡는다.
    await page.addInitScript(() => {
      new MutationObserver(() => {
        if (document.querySelector('dialog')) document.documentElement.dataset.flashed = '';
      }).observe(document, { childList: true, subtree: true });
    });
    const event = encodeURIComponent('{"type":"open_requested","book":3}');
    await page.goto(`/app.html?library=6&event=${event}&updated=9.8.7&since=9.7.0`);
    await expect(page.getByText(book)).toBeVisible();
    await steady(page);
    await frames(page);
    await expect(page.locator('html'), '읽는 동안').not.toHaveAttribute('data-flashed');
    expect(await seen(page)).toBe(0);

    await page.keyboard.press('Control+w');
    await expect(notes(page)).toBeVisible();
    await expect(region(page)).toBeFocused();
    await libraryShown(page);
    await steady(page);
    await page.keyboard.press('Escape');
    await expect(dialogs(page)).toHaveCount(0);
    await expect.poll(() => seen(page)).toBe(1);
    // 대화 상자가 뜨지 않았을 때와 같은 자리다.
    await expect(continueCard(page)).toBeFocused();
  });

  test('단축키 목록이 떠 있으면 그것을 닫은 뒤에 뜬다', async ({ page }) => {
    await open(page, 'library=6');
    await button(page, '설정').focus();
    await page.keyboard.press('F1');
    await expect(page.getByRole('dialog', { name: '단축키' })).toBeVisible();
    await send(page, updated);
    await frames(page);
    await expect(page.locator('dialog')).toHaveCount(1);
    await expect(page.getByRole('dialog', { name: '단축키' })).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(notes(page)).toBeVisible();
    await expect(dialogs(page)).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(dialogs(page)).toHaveCount(0);
    await expect(button(page, '설정'), '처음 있던 곳으로 돌아온다').toBeFocused();
  });

  test('시작할 때 난 오류를 먼저 보이고 닫으면 뜬다', async ({ page }) => {
    const event = encodeURIComponent(JSON.stringify(failed));
    await open(page, `library=6&event=${event}&updated=9.8.7&since=9.7.0`);
    await frames(page);
    await expect(dialogs(page)).toHaveCount(1);
    await expect(notes(page)).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(notes(page)).toBeVisible();
    await expect(dialogs(page)).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(dialogs(page)).toHaveCount(0);
    await expect(continueCard(page)).toBeFocused();
  });

  test('작은 창에서 서재를 덮은 설정을 닫은 뒤에 뜬다', async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 600 });
    await open(page, 'library=6');
    await button(page, '설정').click();
    await expect(page.getByRole('heading', { name: '보기 설정' })).toBeVisible();
    await settled(page);
    await send(page, updated);
    await frames(page);
    await expect(notes(page)).toHaveCount(0);

    await page.keyboard.press('Escape');
    await expect(notes(page)).toBeVisible();
    await expect(dialogs(page)).toHaveCount(1);
  });

  test('서재를 덮은 설정을 닫아 뜬 창을 닫으면 초점이 설정을 연 단추에 있다', async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 600 });
    await open(page, 'library=6');
    await button(page, '설정').click();
    await expect(page.getByRole('heading', { name: '보기 설정' })).toBeVisible();
    await settled(page);
    await send(page, updated);
    await page.keyboard.press('Escape');
    await expect(notes(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialogs(page)).toHaveCount(0);
    await expect(button(page, '설정')).toBeFocused();
  });
});

test.describe('떠 있는 동안', () => {
  test('책이 열리면 확인한 것으로 적지 않고 비켰다가 서재로 나오면 다시 뜬다', async ({ page }) => {
    await openUpdated(page);
    await send(page, { type: 'open_requested', book: 3 });
    await expect(page.getByText(book)).toBeVisible();
    await expect(page.locator('dialog')).toHaveCount(0);
    expect(await seen(page)).toBe(0);
    // 본문의 키가 듣는다.
    await page.keyboard.press('Control+w');

    await expect(notes(page)).toBeVisible();
    await libraryShown(page);
    await steady(page);
    await page.keyboard.press('Escape');
    await expect(dialogs(page)).toHaveCount(0);
    await expect.poll(() => seen(page)).toBe(1);
    await expect(continueCard(page)).toBeFocused();
  });

  test('오류가 나면 오류만 보이고, Esc 한 번에 하나씩 닫힌다', async ({ page }) => {
    await openUpdated(page);
    await send(page, failed);
    await expect(button(page, '문제 보고서 복사')).toBeVisible();
    await expect(dialogs(page)).toHaveCount(1);
    await expect(notes(page)).toHaveCount(0);

    await page.keyboard.press('Escape');
    await expect(notes(page)).toBeVisible();
    await expect(region(page)).toBeFocused();
    await expect(dialogs(page)).toHaveCount(1);
    expect(await seen(page), '오류만 닫았다').toBe(0);

    await page.keyboard.press('Escape');
    await expect(dialogs(page)).toHaveCount(0);
    await expect.poll(() => seen(page)).toBe(1);
  });

  // 처음 뜬 창을 바로 닫았을 때와 같은 자리여야 한다. 초점이 없으면 키보드와 화면 읽기 프로그램이 처음부터 시작한다.
  test('오류 때문에 비켰다가 다시 뜬 창을 닫아도 초점이 서재에 있다', async ({ page }) => {
    await openUpdated(page);
    await send(page, failed);
    await expect(button(page, '문제 보고서 복사')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(notes(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialogs(page)).toHaveCount(0);
    await expect(continueCard(page)).toBeFocused();
  });
});

test.describe('설정에서', () => {
  async function openFromSettings(page: Page, query = 'library=6') {
    await open(page, query);
    await button(page, '설정').click();
    await button(page, '새로워진 점').focus();
    await page.keyboard.press('Enter');
    await expect(notes(page)).toBeVisible();
  }

  for (const [how, close] of [
    ['[닫기]', (page: Page) => notes(page).getByRole('button', { name: '닫기' }).click()],
    ['Esc', (page: Page) => page.keyboard.press('Escape')],
  ] as const) {
    test(`모든 버전을 보이고, ${how}로 닫으면 연 단추로 돌아오고 적지 않는다`, async ({ page }) => {
      await openFromSettings(page);
      await expect(versions(page)).toHaveText([/9\.8\.7/, /9\.8\.0/, /9\.7\.0/]);
      await expect(region(page)).toBeFocused();

      await close(page);

      await expect(dialogs(page)).toHaveCount(0);
      await expect(button(page, '새로워진 점')).toBeFocused();
      await expect(page.getByRole('heading', { name: '보기 설정' })).toBeVisible();
      await frames(page);
      expect(await seen(page)).toBe(0);
    });
  }

  test('연 Enter를 누르고 있어도 닫히지 않는다', async ({ page }) => {
    await open(page, 'library=6');
    await button(page, '설정').click();
    await button(page, '새로워진 점').focus();
    for (let i = 0; i < 6; i += 1) await page.keyboard.down('Enter');
    await expect(notes(page)).toBeVisible();
    await page.keyboard.up('Enter');
    await expect(notes(page)).toBeVisible();
  });

  test('책을 읽다가 열어도 본문의 키가 듣지 않는다', async ({ page }) => {
    await page.goto('/app.html?book=short&at=5000');
    await expect(page.getByText('39%')).toBeVisible();
    await page.keyboard.press('Enter');
    await button(page, '설정').click();
    await button(page, '새로워진 점').click();
    await expect(notes(page)).toBeVisible();
    await page.keyboard.press('PageDown');
    await page.keyboard.press('End');
    await page.keyboard.press('Escape');
    await expect(notes(page)).toHaveCount(0);
    await expect(page.getByRole('heading', { name: '보기 설정' })).toBeVisible();
    await expect(page.getByText('39%')).toBeVisible();
  });
});

// 400×300은 가장 작은 창(800×600)에서 Windows의 "텍스트 크기"가 200%일 때의 안쪽 크기다.
for (const [name, width, height, percent] of [
  ['가장 작은 창', 800, 600, 100],
  ['가장 작은 창, 글자 200%', 800, 600, 200],
  ['가장 작은 창, 텍스트 크기 200%', 400, 300, 100],
] as const) {
  test(`글만 스크롤되고 제목과 [닫기]는 늘 보인다: ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openUpdated(page);
    await page.evaluate((size) => {
      document.documentElement.style.fontSize = `${size}%`;
    }, percent);
    await steady(page);

    const body = region(page);
    const left = () =>
      body.evaluate((each) => Math.round(each.scrollHeight - each.clientHeight - each.scrollTop));
    expect(await left(), '스크롤할 것이 있다').toBeGreaterThan(0);
    await expect(body).toBeFocused();
    await page.keyboard.press('End');
    await expect.poll(left).toBeLessThanOrEqual(1);
    await expect(notes(page).getByText('오래 비운 배는 맨 뒤로 갑니다.')).toBeInViewport({
      ratio: 1,
    });
    await expect(notes(page).getByRole('heading', { level: 2 })).toBeInViewport({ ratio: 1 });
    await expect(button(page, '닫기')).toBeInViewport({ ratio: 1 });
    const wide = await body.evaluate((each) => each.scrollWidth - each.clientWidth);
    expect(wide, '가로로 넘친 px').toBe(0);
  });
}
