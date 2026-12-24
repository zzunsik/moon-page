import type { CDPSession, Page } from '@playwright/test';
import { expect, openScreen, screens, test } from './screens';

const [, components] = screens;

const focusedName = (page: Page) =>
  page.evaluate(() => {
    const element = document.activeElement as HTMLButtonElement | HTMLInputElement;
    return element.labels?.[0]?.textContent?.trim() || element.textContent!.trim();
  });

test('Tab 순서가 화면 순서와 같고 도구 막대에는 한 번만 멈춘다', async ({ page }) => {
  await openScreen(page, components);

  const order: string[] = [];
  for (let i = 0; i < 11; i++) {
    await page.keyboard.press('Tab');
    order.push(await focusedName(page));
  }

  expect(order).toEqual([
    '서재',
    '이어 읽기',
    '파일 열기',
    '닫기',
    '−',
    '+',
    '양쪽',
    '줄 간격',
    '최대 줄 길이',
    'OS 따르기',
    '첫 줄 들여쓰기',
  ]);
});

test('도구 막대 안에서는 화살표로 옮기고, 다시 들어오면 마지막 단추로 온다', async ({ page }) => {
  await openScreen(page, components);
  const button = (name: string) => page.getByRole('button', { name, exact: true });

  await page.keyboard.press('Tab');
  await page.keyboard.press('ArrowLeft');
  await expect(button('설정')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(button('목차')).toBeFocused();

  await page.keyboard.press('Tab');
  await expect(button('이어 읽기')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(button('목차')).toBeFocused();
});

/**
 * 포커스가 있는 요소에 보이는 outline과 offset. 슬라이더는 손잡이에 그린 것을 본다.
 * 손잡이는 브라우저가 input 안에 만든 요소(id="thumb")라 페이지 스크립트로는 읽지 못해 CDP로 찾는다.
 */
async function focusRing(page: Page, cdp: CDPSession) {
  const focused = page.locator(':focus');
  if ((await focused.getAttribute('type')) !== 'range') {
    return focused.evaluate((element) => {
      const { outline, outlineOffset } = getComputedStyle(element);
      return `${outline}, ${outlineOffset}`;
    });
  }

  const { result: input } = await cdp.send('Runtime.evaluate', {
    expression: 'document.activeElement',
  });
  const { node } = await cdp.send('DOM.describeNode', {
    objectId: input.objectId,
    depth: -1,
    pierce: true,
  });
  const nodes = [node];
  for (const each of nodes) nodes.push(...(each.shadowRoots ?? []), ...(each.children ?? []));
  const thumb = nodes.find((each) => each.attributes?.includes('thumb'));
  expect(thumb, '슬라이더 손잡이').toBeDefined();

  const { object } = await cdp.send('DOM.resolveNode', { backendNodeId: thumb!.backendNodeId });
  const { result } = await cdp.send('Runtime.callFunctionOn', {
    objectId: object.objectId,
    functionDeclaration: `function () {
      const { outline, outlineOffset } = getComputedStyle(this);
      return outline + ', ' + outlineOffset;
    }`,
  });
  return result.value as string;
}

test('Tab으로 멈추는 모든 부품에 2px 강조색 포커스 표시가 보인다', async ({ page }) => {
  await openScreen(page, components, { theme: 'light' });

  const cdp = await page.context().newCDPSession(page);

  const rings: Record<string, string> = {};
  for (let i = 0; i < 11; i++) {
    await page.keyboard.press('Tab');
    rings[await focusedName(page)] = await focusRing(page, cdp);
  }

  const visible = '2px solid rgb(154, 74, 46), 2px';
  expect(rings).toEqual({
    서재: visible,
    '이어 읽기': visible,
    '파일 열기': visible,
    닫기: visible,
    '−': visible,
    '+': visible,
    양쪽: visible,
    '줄 간격': visible,
    '최대 줄 길이': visible,
    'OS 따르기': visible,
    '첫 줄 들여쓰기': visible,
  });
});

test('마우스로 누른 단추에는 포커스 표시를 하지 않는다', async ({ page }) => {
  await openScreen(page, components);
  await page.getByRole('button', { name: '파일 열기' }).click();
  await expect(page.locator(':focus')).toHaveCSS('outline-style', 'none');
});

test('슬라이더를 화살표와 Home·End로 바꾼다', async ({ page }) => {
  await openScreen(page, components);
  const slider = page.getByRole('slider', { name: '최대 줄 길이' });

  await slider.focus();
  await page.keyboard.press('ArrowRight');
  await expect(slider).toHaveAttribute('aria-valuetext', '39자');
  await expect(page.getByText('39자')).toBeVisible();
  await page.keyboard.press('End');
  await expect(slider).toHaveAttribute('aria-valuetext', '50자');
  await page.keyboard.press('Home');
  await expect(slider).toHaveAttribute('aria-valuetext', '30자');
});

test('스위치를 Space로 켜고 끈다', async ({ page }) => {
  await openScreen(page, components);
  const toggle = page.getByRole('switch', { name: 'OS 따르기' });

  await toggle.focus();
  await page.keyboard.press('Space');
  await expect(toggle).toBeChecked();
  await page.keyboard.press('Space');
  await expect(toggle).not.toBeChecked();
});

test('분할 단추를 화살표로 고른다', async ({ page }) => {
  await openScreen(page, components);
  await page.getByRole('radio', { name: '양쪽' }).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('radio', { name: '왼쪽' })).toBeChecked();
});

test('단계 단추는 끝 값에서 눌러도 넘지 않고 초점을 잃지 않는다', async ({ page }) => {
  await openScreen(page, components);
  const group = page.getByRole('group', { name: '글자 크기' });
  const larger = group.getByRole('button', { name: '글자 크게' });
  await larger.focus();
  await page.keyboard.press('Enter');
  await expect(group.getByRole('status')).toHaveText('32');
  await expect(larger).toBeFocused();
  await group.getByRole('button', { name: '글자 작게' }).press('Space');
  await expect(group.getByRole('status')).toHaveText('31');
});
