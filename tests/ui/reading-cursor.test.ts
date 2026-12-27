// 책을 열거나 자리를 옮기면 화면 읽기 프로그램이 보이는 쪽부터 읽는지 본다(#212). NVDA의 읽는 곳은 초점을
// 받은 요소로 옮겨 가므로, 어느 문단이 초점을 받았는지로 안다.
import type { Page } from '@playwright/test';
import type { Settings } from '../../src/lib/ipc/types/Settings';
import { lastSaved, openBook, shows } from './reading';
import { expect, test } from './screens';

const settingsOf = (mode: 'page' | 'scroll'): Partial<Settings> => ({ 'reader.mode': mode });

const open = (page: Page, mode: 'page' | 'scroll', more = '') =>
  openBook(page, `short&library=6&open=3&at=0${more}`, settingsOf(mode));

/** 이제부터 초점을 받은 문단을 적는다. 한두 프레임만 받으면 NVDA에 전해지지 않아 적지 않는다. */
const record = (page: Page) =>
  page.evaluate(() => {
    const data = document.documentElement.dataset;
    if (data.focused === undefined)
      addEventListener('focusin', ({ target }) => {
        const paragraph = target as HTMLElement;
        const seg = paragraph.closest<HTMLElement>('[data-seg]')?.dataset.seg;
        if (!seg || !paragraph.dataset.p) return;
        setTimeout(() => {
          if (document.activeElement !== paragraph) return;
          data.focused = `${seg}:${paragraph.dataset.p}`;
        }, 50);
      });
    data.focused = '';
  });

/** 마지막으로 초점을 받은 문단. 조각과 문단 번호다. */
const readingAt = (page: Page) => page.evaluate(() => document.documentElement.dataset.focused);

/** 초점을 거두고 흔적을 남기지 않는다. `main`에 돌려주면 NVDA의 읽는 곳이 책 제목으로 간다. */
async function settled(page: Page) {
  await expect(page.locator('body')).toBeFocused();
  await expect(page.locator('[data-p][tabindex], body[tabindex]')).toHaveCount(0);
}

/** 읽는 곳이 저장한 자리의 문단이고, 그 문단이 보이는지 본다. */
async function readsSaved(page: Page) {
  await expect
    .poll(async () => {
      const at = (await lastSaved(page))!;
      return (await readingAt(page)) === `${at.seg}:${at.para}` && (await shows(page, at));
    })
    .toBe(true);
}

async function toLibrary(page: Page) {
  await page.keyboard.press('Control+w');
  await expect(page.getByRole('heading', { name: '서재', exact: true })).toBeVisible();
}

/** 장의 가운데로 넘기고 저장할 때까지 기다린다. */
async function turnToMiddle(page: Page) {
  for (let i = 0; i < 2; i += 1) await page.keyboard.press('PageDown');
  await expect.poll(async () => (await lastSaved(page))?.para ?? 0).toBeGreaterThan(0);
  await page.waitForTimeout(300);
}

const bar = (page: Page) => page.getByRole('toolbar', { name: '도구 막대' });

for (const mode of ['page', 'scroll'] as const) {
  test.describe(mode, () => {
    test('읽던 책을 다시 열면 보이는 첫 문단부터 읽고, Tab은 막대부터 간다', async ({ page }) => {
      await open(page, mode);
      await turnToMiddle(page);
      await toLibrary(page);
      await record(page);
      await page.getByRole('button', { name: '이어 읽기' }).first().click();
      await readsSaved(page);
      await settled(page);
      await page.mouse.move(400, 300);
      await page.mouse.move(400, 5);
      await expect(bar(page)).toBeVisible();
      await page.keyboard.press('Tab');
      await expect(bar(page).getByRole('button', { name: '서재' })).toBeFocused();
    });

    test('Ctrl+PgDn으로 장을 넘기면 새 장부터 읽는다', async ({ page }) => {
      await open(page, mode);
      await record(page);
      await page.keyboard.press('Control+PageDown');
      await expect.poll(async () => (await lastSaved(page))?.seg ?? 0).toBeGreaterThan(0);
      await readsSaved(page);
      await settled(page);
    });

    test('본문을 덮는 목차에서 고르면 고른 장부터 읽고 초점을 거둔다', async ({ page }) => {
      await open(page, mode);
      await page.keyboard.press('Control+t');
      await record(page);
      await page.locator('aside ol button').nth(2).press('Enter');
      await expect(page.locator('aside')).toHaveCount(0);
      await expect.poll(async () => (await lastSaved(page))?.seg ?? 0).toBeGreaterThan(0);
      await readsSaved(page);
      await settled(page);
    });

    test('막대를 닫으면 보이는 첫 문단부터 읽고 초점을 거둔다', async ({ page }) => {
      await open(page, mode);
      await turnToMiddle(page);
      await page.keyboard.press('Enter');
      await expect(bar(page).getByRole('button', { name: '서재' })).toBeFocused();
      await record(page);
      await page.keyboard.press('Escape');
      await readsSaved(page);
      await settled(page);
    });

    test('다음 검색 결과로 가면 그 결과가 있는 문단부터 읽는다', async ({ page }) => {
      await open(page, mode);
      await page.keyboard.press('Control+f');
      await page.getByRole('textbox', { name: '찾을 말' }).fill('정류장');
      await page.keyboard.press('Enter');
      await expect(page.locator('aside li button').nth(1)).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.locator('aside')).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(bar(page)).toHaveCount(0);
      for (let i = 0; i < 3; i += 1) {
        await record(page);
        await page.keyboard.press('F3');
        const hit = () =>
          page.evaluate(() => {
            const [range] = [...(CSS.highlights.get('found') ?? [])] as Range[];
            const paragraph = range?.startContainer.parentElement!.closest<HTMLElement>('[data-p]');
            const seg = paragraph?.closest<HTMLElement>('[data-seg]')!.dataset.seg;
            return paragraph ? `${seg}:${paragraph.dataset.p}` : 'none';
          });
        await expect.poll(async () => (await readingAt(page)) === (await hit())).toBe(true);
        await expect
          .poll(() => page.evaluate(() => document.activeElement!.localName))
          .not.toBe('p');
      }
    });

    test('옆에 붙은 서랍에 초점이 있으면 가져가지 않는다', async ({ page }) => {
      await page.setViewportSize({ width: 1300, height: 720 });
      await open(page, mode);
      await page.keyboard.press('Control+t');
      const row = page.locator('aside ol button').nth(2);
      await row.focus();
      await record(page);
      await page.keyboard.press('Enter');
      await expect.poll(async () => (await lastSaved(page))?.seg ?? 0).toBeGreaterThan(0);
      await page.waitForTimeout(300);
      expect(await readingAt(page)).toBe('');
      await expect(row).toBeFocused();
    });
  });
}
