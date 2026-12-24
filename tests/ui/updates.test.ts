import type { Page } from '@playwright/test';
import { expect, test } from './screens';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
/** 앱이 부른 업데이트 관련 명령. */
const calls = async (page: Page) =>
  JSON.parse((await page.locator('html').getAttribute('data-calls')) ?? '[]') as unknown[];
const saved = (enabled: boolean) => ['settings_set', { 'update.enabled': enabled }];
const question = (page: Page) => page.getByText('업데이트 확인을 할까요?');
const available = (page: Page) => page.getByText('새로운 9.9.0 버전이 있습니다.');

async function open(page: Page, query: string) {
  await page.goto(`/app.html?${query}`);
  await expect(page.getByText('버전 9.8.7')).toBeVisible();
}

test('첫 실행 질문은 화면을 막지 않고, 답하기 전에는 아무것도 하지 않는다', async ({ page }) => {
  await open(page, 'ask_update');

  await expect(page.getByRole('status').filter({ has: question(page) })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await calls(page)).toEqual([]);
});

test('첫 단추인 켜기를 고르면 저장한 뒤 한 번 확인하고 새 버전을 알린다', async ({ page }) => {
  await open(page, 'ask_update');
  await page.keyboard.press('Tab');
  await expect(button(page, '확인하기')).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(available(page)).toBeVisible();
  await expect(question(page)).toHaveCount(0);
  expect(await calls(page)).toEqual([saved(true), ['app_update_check_now']]);
});

test('끄기를 고르면 저장만 하고 확인하지 않는다', async ({ page }) => {
  await open(page, 'ask_update');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(button(page, '확인하지 않기')).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(question(page)).toHaveCount(0);
  expect(await calls(page)).toEqual([saved(false)]);
});

test('답을 저장하지 못하면 알리고, 질문이 남아 다시 답할 수 있다', async ({ page }) => {
  await open(page, 'ask_update&settings_set_once=internal');
  await button(page, '확인하기').click();
  await expect(page.getByRole('dialog')).toHaveAccessibleName('예상하지 못한 문제가 생겼습니다.');
  expect(await calls(page)).toEqual([saved(true)]);

  await page.keyboard.press('Escape');
  await button(page, '확인하지 않기').click();
  await expect(question(page)).toHaveCount(0);
  expect(await calls(page)).toEqual([saved(true), saved(false)]);
});

test('답한 뒤의 확인이 실패하면 띠로 알리고 다시 시도할 수 있다', async ({ page }) => {
  await open(page, 'ask_update&update_check=network_unavailable');
  await button(page, '확인하기').click();
  const failed = page.getByText('업데이트를 확인하지 못했습니다.');
  await expect(failed).toBeVisible();

  await button(page, '다시 시도').click();
  await expect(available(page)).toBeVisible();
  await expect(failed).toHaveCount(0);
  expect(await calls(page)).toEqual([
    saved(true),
    ['app_update_check_now'],
    ['app_update_check_now'],
  ]);
});

test('새 버전 알림에서 내려받기 페이지를 열면 이름만 넘기고 알림을 닫는다', async ({ page }) => {
  await open(page, 'update=9.9.0');
  await page.keyboard.press('Tab');
  await expect(button(page, '내려받기 페이지 열기')).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(available(page)).toHaveCount(0);
  expect(await calls(page)).toEqual([['app_open_external', { target: 'releases' }]]);
});

test('새 버전 알림을 닫으면 페이지를 열지 않는다', async ({ page }) => {
  await open(page, 'update=9.9.0');
  await button(page, '닫기').click();
  await expect(available(page)).toHaveCount(0);
  expect(await calls(page)).toEqual([]);
});

test('띠의 단추에 2px 강조색 포커스 표시가 보인다', async ({ page }) => {
  await open(page, 'ask_update&update=9.9.0&theme=light');
  for (const name of ['확인하기', '확인하지 않기', '내려받기 페이지 열기', '닫기']) {
    await page.keyboard.press('Tab');
    await expect(button(page, name)).toBeFocused();
    await expect(page.locator(':focus')).toHaveCSS('outline', '2px solid rgb(154, 74, 46)');
  }
});

test.describe('설정 시트의 업데이트 확인', () => {
  const toggle = (page: Page) => page.getByRole('switch', { name: '업데이트 확인' });
  const openSheet = (page: Page) => button(page, '설정').click();
  const closeSheet = async (page: Page) => {
    await page.keyboard.press('Escape');
    await expect(toggle(page)).toHaveCount(0);
  };

  test('끄면 저장만 하고, 다시 열어도 꺼져 있다', async ({ page }) => {
    await open(page, '');
    await openSheet(page);
    await expect(toggle(page)).toBeChecked();

    await toggle(page).focus();
    await page.keyboard.press('Space');
    await expect(toggle(page)).not.toBeChecked();
    expect(await calls(page)).toEqual([saved(false)]);

    await closeSheet(page);
    await openSheet(page);
    await expect(toggle(page)).not.toBeChecked();
  });

  test('이미 답한 뒤에는 켜고 끄기를 되풀이해도 확인하지 않는다', async ({ page }) => {
    await open(page, `settings=${JSON.stringify({ 'update.enabled': false })}`);
    await openSheet(page);
    for (let i = 0; i < 3; i++) await toggle(page).click();

    await expect(toggle(page)).toBeChecked();
    await expect.poll(() => calls(page)).toEqual([saved(true), saved(false), saved(true)]);
  });

  for (const [answer, on] of [
    ['확인하기', true],
    ['확인하지 않기', false],
  ] as const) {
    test(`질문에 답한 값이 보인다: ${answer}`, async ({ page }) => {
      await open(page, 'ask_update');
      await openSheet(page);
      await expect(toggle(page), '답하기 전에는 확인하지 않는다').not.toBeChecked();

      await button(page, answer).click();
      await expect(question(page)).toHaveCount(0);
      await expect(toggle(page)).toBeChecked({ checked: on });
      await closeSheet(page);
      await openSheet(page);
      await expect(toggle(page)).toBeChecked({ checked: on });
    });
  }

  test('질문이 떠 있을 때 켜면 질문이 사라지고 한 번 확인한다', async ({ page }) => {
    await open(page, 'ask_update');
    await openSheet(page);
    await toggle(page).click();

    await expect(question(page)).toHaveCount(0);
    await expect(available(page)).toBeVisible();
    await expect(toggle(page)).toBeChecked();
    expect(await calls(page)).toEqual([saved(true), ['app_update_check_now']]);
  });

  test('저장하지 못하면 알리고 스위치와 질문이 그대로다', async ({ page }) => {
    await open(page, 'ask_update&settings_set_once=internal');
    await openSheet(page);
    await toggle(page).click();
    await expect(page.getByRole('dialog')).toHaveAccessibleName('예상하지 못한 문제가 생겼습니다.');
    await page.keyboard.press('Escape');

    await expect(toggle(page)).not.toBeChecked();
    await expect(question(page)).toBeVisible();
    expect(await calls(page)).toEqual([saved(true)]);
  });

  test('시트가 덮는 동안 질문 띠로 초점이 가지 않는다', async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 600 });
    await open(page, 'ask_update');
    await openSheet(page);
    await expect(question(page)).toBeVisible();
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab');
      await expect(page.locator('.band :focus')).toHaveCount(0);
    }

    await closeSheet(page);
    await button(page, '확인하지 않기').focus();
    await expect(button(page, '확인하지 않기')).toBeFocused();
  });

  test('시트가 덮는 동안에도 띠의 알림 영역은 접근성 트리에 남는다', async ({ page }) => {
    const cdp = await page.context().newCDPSession(page);
    /** 접근성 트리에서 본 역할. 빠졌으면 `null`이다. Playwright의 getByRole은 inert를 보지 않는다. */
    const roleOf = async (selector: string) => {
      const { root } = await cdp.send('DOM.getDocument');
      const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
      const { nodes } = await cdp.send('Accessibility.getPartialAXTree', {
        nodeId,
        fetchRelatives: false,
      });
      return nodes[0].ignored ? null : (nodes[0].role!.value as string);
    };
    await page.setViewportSize({ width: 800, height: 600 });
    await open(page, 'ask_update');
    expect(await roleOf('.bands')).toBe('status');
    expect(await roleOf('.bands button')).toBe('button');

    await openSheet(page);
    await expect(toggle(page)).toBeVisible();
    // 영역까지 빠지면 시트를 닫을 때 새로 생긴 것이라, 덮인 동안 뜬 띠를 읽지 않는다.
    expect(await roleOf('.bands')).toBe('status');
    expect(await roleOf('.bands button')).toBeNull();
  });

  for (const [result, query] of [
    ['새 버전', ''],
    ['실패', '&update_check=network_unavailable'],
  ] as const) {
    test(`확인이 끝나기 전에 끄면 결과를 알리지 않는다: ${result}`, async ({ page }) => {
      await open(page, `ask_update&update_ms=400${query}`);
      await openSheet(page);
      await toggle(page).click();
      await expect.poll(() => calls(page)).toContainEqual(['app_update_check_now']);
      await toggle(page).click();
      await expect(toggle(page)).not.toBeChecked();
      await page.waitForTimeout(700);
      await expect(page.locator('.band')).toHaveCount(0);
    });
  }

  for (const [when, query] of [
    ['답한 뒤', `settings=${JSON.stringify({ 'update.enabled': false })}`],
    ['질문이 떠 있을 때', 'ask_update'],
  ] as const) {
    test(`저장이 늦어도 누른 값이 보이고 옛 값으로 돌아가지 않는다: ${when}`, async ({ page }) => {
      await open(page, `${query}&settings_ms=200`);
      await openSheet(page);
      const seen = await toggle(page).evaluate(async (input: HTMLInputElement) => {
        const frames: boolean[][] = [];
        for (let i = 0; i < 5; i += 1) {
          input.click();
          const shown: boolean[] = [];
          for (const start = performance.now(); performance.now() - start < 110;) {
            await new Promise(requestAnimationFrame);
            shown.push(input.checked);
          }
          frames.push([...new Set(shown)]);
        }
        return frames;
      });
      expect(seen).toEqual([[true], [false], [true], [false], [true]]);
      await expect
        .poll(async () =>
          ((await calls(page)) as [string][]).filter(([name]) => name === 'settings_set'),
        )
        .toEqual([true, false, true, false, true].map(saved));
      await expect(toggle(page)).toBeChecked();
      // 질문의 답은 마지막에 고른 것이라, 확인은 많아야 한 번이다.
      await page.waitForTimeout(100);
      const checks = (await calls(page)).filter((call) => (call as string[]).length === 1);
      expect(checks).toHaveLength(query === 'ask_update' ? 1 : 0);
    });
  }

  test('저장이 끝나기 전에 시트를 닫았다 열어도 누른 값이 보인다', async ({ page }) => {
    await open(page, 'ask_update&settings_ms=1500');
    await openSheet(page);
    await toggle(page).click();
    await page.keyboard.press('Escape');
    await expect(toggle(page)).toHaveCount(0);
    await openSheet(page);
    await expect(toggle(page)).toBeChecked({ timeout: 500 });
    expect(await calls(page), '아직 저장하는 중이다').toEqual([saved(true)]);
    await expect.poll(() => calls(page)).toContainEqual(['app_update_check_now']);
    await expect(toggle(page)).toBeChecked();
  });
});
