import type { Page } from '@playwright/test';
import { resizeWindow, scaledTest } from './scaled';
import { expect, test } from './screens';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const calls = async (page: Page) =>
  JSON.parse((await page.locator('html').getAttribute('data-calls')) ?? '[]') as unknown[];
const titles = (page: Page) => page.locator('li .open > .title').allTextContents();

async function openInfo(page: Page, title = '달빛 정류장') {
  await button(page, `${title} 책 정보`).click();
  await expect(page.getByRole('heading', { name: '책 정보' })).toBeVisible();
}

test('책이 없으면 빈 서재를 안내한다', async ({ page }) => {
  await page.goto('/app.html');

  await expect(page.getByRole('heading', { name: '아직 서재에 책이 없습니다' })).toBeVisible();
  await expect(page.getByText('모든 책')).toBeHidden();
  await expect(page.getByLabel('정렬')).toBeHidden();
  await expect(page.getByText('TXT 파일을 여기로 끌어다 놓으세요.')).toBeVisible();
  await button(page, '파일 열기').click();
  await expect.poll(() => calls(page)).toEqual([['library_pick_files']]);
});

test('책이 있으면 머리의 단추로 파일을 연다', async ({ page }) => {
  await page.goto('/app.html?library=6');
  await button(page, '파일 열기').click();
  await expect.poll(() => calls(page)).toEqual([['library_pick_files']]);
});

test('여러 파일을 넣으면 서재에 바로 보인다', async ({ page }) => {
  await page.goto('/app.html');
  await expect(page.getByRole('heading', { name: '아직 서재에 책이 없습니다' })).toBeVisible();

  await page.evaluate(() => {
    const detail = { type: 'files_added', added: 2, existing: 0, failed: 0 };
    window.dispatchEvent(new CustomEvent('app-event', { detail }));
  });

  await expect(page.getByRole('listitem')).toHaveCount(2);
});

test('책을 읽고 서재로 돌아오면 그 책을 이어 읽게 한다', async ({ page }) => {
  await page.goto('/app.html?library=6');
  await button(page, '별을 세는 밤 새 책').dblclick();
  await expect(page.getByText('바람이 불자 등대의 불빛이 흔들렸다.')).toBeVisible();

  await page.keyboard.press('Enter');
  await button(page, '서재').click();

  await expect(page.getByRole('region', { name: '이어 읽기 별을 세는 밤' })).toBeVisible();
  await expect(button(page, '이어 읽기')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByText('바람이 불자 등대의 불빛이 흔들렸다.')).toBeVisible();
  expect(await calls(page)).toEqual([
    ['reader_open', 4],
    ['reader_close', { session: 1 }],
    ['reader_open', 4],
  ]);
});

test('책 1,000권에 화살표로 모두 닿는다', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/app.html?library=1000&settings={"library.sort":"added"}');
  await expect(page.getByText('1,000권')).toBeVisible();
  await expect(button(page, '이어 읽기')).toBeFocused();
  // 초점이 있는 칸의 번호와 제목, 그 단추가 창 안에 다 보이는지를 다음 키를 누를 때 적는다.
  await page.evaluate(() => {
    const log: [number, string, boolean][] = [];
    Object.assign(globalThis, { focusLog: log });
    addEventListener(
      'keydown',
      () => {
        const element = document.activeElement!;
        if (!element.matches('li .open')) return;
        const { top, bottom } = element.getBoundingClientRect();
        const at = Number(element.closest('li')!.getAttribute('aria-posinset'));
        const title = element.querySelector('.title:not(.cover *)')!.textContent;
        log.push([at, title, Math.round(top) >= 0 && Math.round(bottom) <= innerHeight]);
      },
      true,
    );
  });
  const log = () =>
    page.evaluate(() => (globalThis as unknown as { focusLog: unknown[] }).focusLog);

  await page.keyboard.press('Tab');
  // 격자가 옮기기 전에 적히도록 창의 캡처 단계에서 듣는다. 마지막 책에서 한 번 더 눌러 그 책도 적는다.
  for (let i = 0; i < 1000; i++) await page.keyboard.down('ArrowRight');
  await page.keyboard.up('ArrowRight');

  await expect.poll(async () => (await log()).length).toBe(1000);
  const shelf = ['겨울 바다의 편지', '유리 정원', '별을 세는 밤'];
  const last = ['달빛 정류장', '바람이 머무는 언덕'];
  const titles = [
    ...Array.from({ length: 994 }, (_, i) => `지어낸 이야기 ${994 - i}`),
    ...[...shelf, '아주 오래된 등대와 그 등대를 지키던 사람들의 긴 이야기', ...last],
  ];
  expect(await log()).toEqual(titles.map((title, i) => [i + 1, title, true]));
  await expect(button(page, '바람이 머무는 언덕 다 읽음')).toBeFocused();
});

test('서재를 열고 Enter를 누르면 마지막으로 읽은 책을 이어 읽는다', async ({ page }) => {
  await page.goto('/app.html?library=6');
  const card = page.getByRole('region', { name: '이어 읽기 달빛 정류장' });
  await expect(card).toContainText('한여울 · 제12화 막차가 떠난 뒤');
  await expect(card).toContainText('42% · 어제 밤 11:42에 읽음');
  await expect(button(page, '이어 읽기')).toBeFocused();

  await page.keyboard.press('Enter');

  expect(await calls(page)).toEqual([['reader_open', 2]]);
});

test('표지를 두 번 누르면 그 책을 연다', async ({ page }) => {
  await page.goto('/app.html?library=6');

  await button(page, '별을 세는 밤 새 책').dblclick();

  expect(await calls(page)).toEqual([['reader_open', 4]]);
});

test('책마다 읽은 만큼과 때를 보인다', async ({ page }) => {
  await page.goto('/app.html?library=6');

  await expect(page.getByRole('listitem').locator('.status')).toHaveText([
    '42% · 어제',
    '7% · 3일 전',
    '파일을 찾을 수 없음',
    '다 읽음',
    '새 책',
    '새 책',
  ]);
});

test('정렬을 고르면 순서를 바꾸고 저장한다', async ({ page }) => {
  await page.goto('/app.html?library=6');
  await expect.poll(() => titles(page)).toHaveLength(6);

  await page.getByLabel('정렬').selectOption('제목 순');
  await expect
    .poll(async () => (await titles(page)).slice(0, 3))
    .toEqual(['겨울 바다의 편지', '달빛 정류장', '바람이 머무는 언덕']);
  await page.getByLabel('정렬').selectOption('추가한 순');
  await expect
    .poll(async () => (await titles(page)).slice(0, 3))
    .toEqual(['겨울 바다의 편지', '유리 정원', '별을 세는 밤']);

  await expect(page.locator('html')).toHaveAttribute('data-saved', '{"library.sort":"added"}');
});

test('저장된 정렬로 뜬다', async ({ page }) => {
  await page.goto(`/app.html?library=6&settings=${JSON.stringify({ 'library.sort': 'title' })}`);

  await expect(page.getByLabel('정렬')).toHaveValue('title');
  expect((await titles(page))[0]).toBe('겨울 바다의 편지');
});

test.describe('파일이 없는 책', () => {
  test('다시 찾으면 표시가 사라지고 초점이 책에 남는다', async ({ page }) => {
    await page.goto('/app.html?library=6');

    await button(page, '유리 정원 다시 찾기').click();

    await expect(button(page, '유리 정원 63% · 5일 전')).toBeFocused();
    await expect(page.getByText('파일을 찾을 수 없음')).toBeHidden();
    expect(await calls(page)).toEqual([['library_relocate', { book: 5 }]]);
  });

  test('이어 읽기 카드에서도 다시 찾는다', async ({ page }) => {
    await page.goto('/app.html?library=6&missing');
    await expect(button(page, '이어 읽기')).toBeHidden();
    await expect(button(page, '다시 찾기')).toBeFocused();

    await page.keyboard.press('Enter');

    await expect(button(page, '이어 읽기')).toBeFocused();
    expect(await calls(page)).toEqual([['library_relocate', { book: 2 }]]);
  });

  test('고르지 않고 닫으면 알리지 않고 그대로 둔다', async ({ page }) => {
    await page.goto('/app.html?library=6&library_relocate=cancelled');

    await button(page, '유리 정원 다시 찾기').click();
    await expect.poll(() => calls(page)).toHaveLength(1);

    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page.getByRole('listitem').getByText('파일을 찾을 수 없음')).toBeVisible();
  });

  test('다른 책의 파일이면 알린다', async ({ page }) => {
    await page.goto('/app.html?library=6&library_relocate=file_in_library');

    await button(page, '유리 정원 다시 찾기').click();

    await expect(
      page.getByRole('dialog', { name: '이미 서재에 있는 다른 책의 파일입니다.' }),
    ).toBeVisible();
    await expect(page.getByRole('listitem').getByText('파일을 찾을 수 없음')).toBeVisible();
  });
});

test.describe('제목과 작가 고치기', () => {
  test('고치면 카드와 격자에 보이고 초점이 연 단추로 돌아온다', async ({ page }) => {
    await page.goto('/app.html?library=6');
    await openInfo(page);
    await expect(page.getByLabel('제목', { exact: true })).toHaveValue('달빛 정류장');

    await page.getByLabel('제목', { exact: true }).fill('별빛 정류장');
    await page.getByLabel('작가').fill('');
    await page.keyboard.press('Enter');

    await expect(button(page, '별빛 정류장 책 정보')).toBeFocused();
    await expect(page.getByRole('region', { name: '이어 읽기 별빛 정류장' })).toBeVisible();
    expect(await calls(page)).toEqual([
      ['library_update_meta', { book: 2, title: '별빛 정류장', author: '' }],
    ]);
  });

  test('이모지도 한 글자로 세어 500자까지 받고 넘으면 칸 아래에 알린다', async ({ page }) => {
    await page.goto('/app.html?library=6');
    await openInfo(page);
    const title = page.getByLabel('제목', { exact: true });

    await title.fill('가'.repeat(501));
    await button(page, '저장').click();
    await expect(title).toHaveAccessibleDescription('제목과 작가는 500자까지 쓸 수 있습니다.');
    await expect(title).toBeFocused();
    await expect(page.getByRole('dialog')).toBeHidden();

    await title.fill(' ');
    await expect(title).toHaveAccessibleDescription('');
    await button(page, '저장').click();
    await expect(title).toHaveAccessibleDescription('제목을 입력하세요.');

    await title.fill('🌙'.repeat(500));
    await button(page, '저장').click();
    await expect(page.getByRole('heading', { name: '책 정보' })).toBeHidden();
  });

  test('붙여 넣은 긴 제목을 자르지 않고 알린다', async ({ page }) => {
    await page.goto('/app.html?library=6');
    await openInfo(page);
    const title = page.getByLabel('제목', { exact: true });
    await title.fill('');

    // fill과 달리 붙여 넣기처럼 입력 칸의 제한을 거친다.
    await page.keyboard.insertText('🌙'.repeat(520));
    await expect(title).toHaveValue('🌙'.repeat(520));
    await page.keyboard.press('Enter');

    await expect(title).toHaveAccessibleDescription('제목과 작가는 500자까지 쓸 수 있습니다.');
    await expect(page.getByRole('heading', { name: '책 정보' })).toBeVisible();
  });

  test('작가가 너무 길면 작가 칸에 알린다', async ({ page }) => {
    await page.goto('/app.html?library=6');
    await openInfo(page);
    const title = page.getByLabel('제목', { exact: true });
    const author = page.getByLabel('작가');

    await author.fill('가'.repeat(501));
    await button(page, '저장').click();

    await expect(author).toHaveAccessibleDescription('제목과 작가는 500자까지 쓸 수 있습니다.');
    await expect(author).toHaveAttribute('aria-invalid', 'true');
    await expect(author).toBeFocused();
    await expect(title).toHaveAccessibleDescription('');
    await expect(title).not.toHaveAttribute('aria-invalid');

    await author.fill('가'.repeat(500));
    await expect(author).toHaveAccessibleDescription('');
    await button(page, '저장').click();
    await expect(page.getByRole('heading', { name: '책 정보' })).toBeHidden();
  });

  test('한글을 조합하는 중의 Enter와 Esc는 저장하거나 닫지 않는다', async ({ page }) => {
    await page.goto('/app.html?library=6');
    await openInfo(page);
    const title = page.getByLabel('제목', { exact: true });
    await title.fill('');
    const cdp = await page.context().newCDPSession(page);
    const compose = (text: string) =>
      cdp.send('Input.imeSetComposition', { text, selectionStart: 1, selectionEnd: 1 });

    for (const text of ['ㄷ', '다', '달']) await compose(text);
    await expect(title).toHaveValue('달');
    // 입력기가 먼저 받은 키는 isComposing이 켜진 채로 페이지에 온다.
    for (const key of ['Enter', 'Escape']) {
      await title.dispatchEvent('keydown', { key, isComposing: true, bubbles: true });
    }
    await page.keyboard.press('Enter');
    await expect(title).toHaveValue('달');
    expect(await calls(page)).toEqual([]);

    await cdp.send('Input.insertText', { text: '달' });
    await compose('ㅂ');
    await compose('빛');
    await cdp.send('Input.insertText', { text: '빛' });
    await expect(title).toHaveValue('달빛');
    await page.keyboard.press('Enter');
    await expect(button(page, '달빛 책 정보')).toBeFocused();
  });
});

test.describe('서재에서 빼기', () => {
  for (const deleteHistory of [false, true]) {
    test(`읽기 기록을 ${deleteHistory ? '지우고' : '남기고'} 뺀다`, async ({ page }) => {
      await page.goto('/app.html?library=6');
      await openInfo(page);

      await button(page, '서재에서 빼기').click();
      const dialog = page.getByRole('dialog', { name: '이 책을 서재에서 뺄까요?' });
      await expect(dialog).toContainText('원본 TXT 파일은 지우지 않습니다.');
      const history = dialog.getByRole('checkbox', { name: '읽기 기록도 지우기' });
      await expect(history).not.toBeChecked();
      if (deleteHistory) await history.check();
      await dialog.getByRole('button', { name: '빼기' }).click();

      await expect(page.getByText('5권')).toBeVisible();
      await expect(page.getByText('달빛 정류장')).toHaveCount(0);
      await expect(page.getByRole('heading', { name: '서재', exact: true })).toBeFocused();
      expect(await calls(page)).toEqual([['library_remove', { book: 2, deleteHistory }]]);
    });
  }

  test('취소하거나 Esc를 누르면 대화 상자만 닫힌다', async ({ page }) => {
    await page.goto('/app.html?library=6');
    await openInfo(page);

    await button(page, '서재에서 빼기').click();
    await expect(button(page, '취소')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog')).toBeHidden();
    await button(page, '서재에서 빼기').click();
    await page.keyboard.press('Escape');

    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(button(page, '서재에서 빼기')).toBeFocused();
    expect(await calls(page)).toEqual([]);
  });
});

test('초점이 머리, 이어 읽기 카드, 격자 순서로 가고 표지 둘레에 보인다', async ({ page }) => {
  await page.goto('/app.html?library=6');
  await expect(button(page, '이어 읽기')).toBeFocused();

  await page.keyboard.press('Shift+Tab');
  await expect(button(page, '설정')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(button(page, '고른 책 보기')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(button(page, '폴더 추가')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(button(page, '파일 열기')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByLabel('정렬')).toBeFocused();
  for (let i = 0; i < 6; i++) await page.keyboard.press('Tab');
  await expect(button(page, '달빛 정류장 42% · 어제')).toBeFocused();
  const cover = page.locator('li .cover').first();
  // 길이는 물리 픽셀로 떨어지게 내린다. PC의 배율이 125%이면 2px은 1.6px, 6px은 5.6px이다.
  // devicePixelRatio는 시험 설정대로 1이라 계산에 쓸 수 없다.
  await expect(cover).toHaveCSS('outline', /^(2|1\.\d+)px solid rgb\(154, 74, 46\)$/);
  await expect(cover).toHaveCSS('outline-offset', /^(6|5\.\d+)px$/);
  await page.keyboard.press('Tab');
  await expect(button(page, '고른 책 닫기')).toBeFocused();
});

test('다른 패널을 열면 바뀌고 초점은 새 패널에 있다', async ({ page }) => {
  await page.goto('/app.html?library=6');
  await openInfo(page);
  await openInfo(page, '별을 세는 밤');
  await expect(page.getByLabel('제목', { exact: true })).toHaveValue('별을 세는 밤');
  await expect(button(page, '닫기')).toBeFocused();

  await button(page, '설정').click();
  await expect(page.getByRole('complementary')).toHaveAccessibleName('보기 설정');
  await expect(button(page, '닫기')).toBeFocused();
});

test('한참 내린 곳에서 책 정보를 열어도 보던 자리에 패널이 보인다', async ({ page }) => {
  await page.goto('/app.html?library=1000&settings={"library.details":false}');
  const info = page.getByRole('button', { name: '지어낸 이야기 1 책 정보', exact: true });
  await info.scrollIntoViewIfNeeded();
  const scrolled = await page.evaluate(() => scrollY);
  expect(scrolled).toBeGreaterThan(1000);

  await info.click();

  await expect(page.getByRole('heading', { name: '책 정보' })).toBeInViewport();
  await expect(info).toBeInViewport();
});

test('설정 시트가 창보다 길면 서재를 내리지 않고 시트 안에서 끝까지 볼 수 있다', async ({
  page,
}) => {
  await page.setViewportSize({ width: 960, height: 600 });
  await page.goto('/app.html?library=1000&pairs');
  await button(page, '설정').click();
  // 내린 뒤에 글꼴이 오면 머리가 한 줄 줄고, 앱은 보던 칸을 제자리에 두려고 그만큼 덜 내린다(#176).
  await page.evaluate(() => document.fonts.ready);
  // 가장 작은 창에서 글자를 200%로 키우면 시트가 창보다 길다. 머리가 지나가면 시트가 창 높이를 다 쓴다.
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
    scrollTo(0, 400);
  });
  const last = page.getByRole('switch', { name: '업데이트 확인' });
  await expect(last).not.toBeInViewport();

  await page.mouse.move(800, 300);
  await page.mouse.wheel(0, 3000);

  await expect(last).toBeInViewport();
  expect(await page.evaluate(() => scrollY)).toBe(400);
});

/** 패널의 위와 아래(창 위쪽부터 px), 문서를 내린 만큼. */
const placeOfPanel = (page: Page) =>
  page.evaluate(() => {
    const { top, bottom } = document.querySelector('aside')!.getBoundingClientRect();
    // 창 위에 붙으면 -0이 되기도 한다.
    return {
      top: Math.round(top) + 0,
      bottom: Math.round(bottom),
      // 배율에 따라 물리 픽셀에 맞추느라 소수가 된다.
      scrollY: Math.round(scrollY),
    };
  });

for (const [width, height] of [
  [960, 720],
  [800, 600],
]) {
  for (const size of ['100%', '200%']) {
    for (const name of ['설정', '달빛 정류장 책 정보', '소금바람 연대기 작품 정보']) {
      test(`패널이 창 안에 들고 안쪽만 스크롤된다: ${name} ${width}×${height} ${size}`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height });
        await page.goto('/app.html?library=6&pairs&works');
        await page.evaluate((size) => (document.documentElement.style.fontSize = size), size);
        const opener = button(page, name);
        await expect(opener).toBeVisible();
        // 책 정보 단추까지 내려가지 않게 눌러, 머리가 보이는 채로 연다.
        await opener.evaluate((element: HTMLElement) => element.click());
        await page.evaluate(() => scrollTo(0, 0));

        await expect.poll(() => placeOfPanel(page)).toMatchObject({ bottom: height, scrollY: 0 });
        expect((await placeOfPanel(page)).top).toBeGreaterThan(0);

        await page.mouse.move(width - 100, height - 100);
        for (let i = 0; i < 4; i++) await page.mouse.wheel(0, 600);
        const panel = page.locator('aside');
        await expect
          .poll(() => panel.evaluate((e) => e.scrollHeight - e.clientHeight - e.scrollTop))
          .toBeLessThan(1);
        const last = panel.locator('button, input, select').last();
        await expect(last).toBeInViewport({ ratio: 1 });
        expect(await placeOfPanel(page)).toMatchObject({ bottom: height, scrollY: 0 });
      });
    }
  }
}

test('빈 서재에서 설정을 열어도 문서가 창보다 길어지지 않는다', async ({ page }) => {
  await page.goto('/app.html?pairs');
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  await button(page, '설정').click();

  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollHeight - innerHeight))
    .toBe(0);
});

test('패널을 연 채 서재를 내리거나 창을 바꾸거나 띠가 떠도 패널이 창 바닥에 맞는다', async ({
  page,
}) => {
  await page.goto('/app.html?library=1000&pairs&ask_update');
  await expect(button(page, '확인하지 않기')).toBeVisible();
  await button(page, '설정').click();
  await expect.poll(() => placeOfPanel(page)).toMatchObject({ bottom: 720 });
  const { top } = await placeOfPanel(page);

  await button(page, '확인하지 않기').click();
  await expect.poll(async () => (await placeOfPanel(page)).top).toBeLessThan(top);
  await expect.poll(() => placeOfPanel(page)).toMatchObject({ bottom: 720 });

  await page.setViewportSize({ width: 1000, height: 640 });
  await expect.poll(() => placeOfPanel(page)).toMatchObject({ bottom: 640 });

  await page.evaluate(() => scrollTo(0, 30));
  await expect.poll(() => placeOfPanel(page)).toMatchObject({ bottom: 640, scrollY: 30 });
  await page.evaluate(() => scrollTo(0, 2000));
  await expect.poll(() => placeOfPanel(page)).toMatchObject({ top: 0, bottom: 640 });
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(() => placeOfPanel(page)).toMatchObject({ top: 0, bottom: 640 });
  await page.evaluate(() => scrollTo(0, 0));
  await expect.poll(() => placeOfPanel(page)).toMatchObject({ bottom: 640, scrollY: 0 });
});

test('패널이 줄어도 초점이 있는 컨트롤이 바닥 줄에 가리지 않고, 내려 본 자리는 그대로다', async ({
  page,
}) => {
  await page.goto('/app.html?library=6&pairs');
  await button(page, '설정').click();
  /** 초점이 있는 컨트롤의 바닥이 바닥 줄의 위에서 떨어진 px. 가리면 음수다. */
  const gap = () =>
    page.evaluate(() => {
      const footer = document.querySelector('aside footer')!.getBoundingClientRect();
      const focused = document.activeElement!;
      const { bottom } = (focused.closest('label') ?? focused).getBoundingClientRect();
      return Math.round(footer.top - bottom);
    });

  const picked = page.getByRole('switch', { name: 'OS 따르기' });
  await picked.focus();
  const before = await gap();
  expect(before).toBeGreaterThanOrEqual(0);
  expect(before).toBeLessThan(60);
  await page.setViewportSize({ width: 960, height: 660 });
  await expect.poll(() => placeOfPanel(page)).toMatchObject({ bottom: 660 });
  await expect.poll(gap).toBeGreaterThanOrEqual(0);

  // 초점을 두고 다른 곳을 보던 중이면 끌어오지 않는다.
  await page.locator('aside').evaluate((e) => (e.scrollTop = 0));
  expect(await gap()).toBeLessThan(0);
  await page.setViewportSize({ width: 960, height: 600 });
  await expect.poll(() => placeOfPanel(page)).toMatchObject({ bottom: 600 });
  expect(await page.locator('aside').evaluate((e) => e.scrollTop)).toBe(0);
});

test('창이 잠깐 아주 작아졌다 돌아와도 패널이 내려가 있지 않는다', async ({ page }) => {
  await page.goto('/app.html?library=6&pairs');
  await button(page, '설정').click();
  await expect.poll(() => placeOfPanel(page)).toMatchObject({ bottom: 720 });

  // 화면을 통째로 찍을 때 브라우저가 창을 1px로 줄였다 되돌리기도 한다.
  await page.setViewportSize({ width: 960, height: 1 });
  await expect.poll(async () => (await placeOfPanel(page)).bottom).not.toBe(720);
  await page.setViewportSize({ width: 960, height: 720 });
  await expect.poll(() => placeOfPanel(page)).toMatchObject({ bottom: 720 });

  expect(await page.locator('aside').evaluate((e) => e.scrollTop)).toBe(0);
});

test('글자가 커진 바로 그때 Tab을 눌러도 다음 컨트롤이 바닥 줄에 가리지 않는다', async ({
  page,
}) => {
  await page.goto('/app.html?library=6&pairs');
  await button(page, '설정').click();
  await expect.poll(() => placeOfPanel(page)).toMatchObject({ bottom: 720 });

  const { tried, covered } = await page.evaluate(async () => {
    const panel = document.querySelector('aside')!;
    const footer = panel.querySelector('footer')!;
    const { style } = document.documentElement;
    const bottomOf = (element: Element) => element.getBoundingClientRect().bottom;
    const tried: string[] = [];
    const covered: string[] = [];
    for (const control of panel.querySelectorAll<HTMLElement>('.content button:enabled')) {
      style.fontSize = '100%';
      for (let i = 0; i < 4; i++) await new Promise((done) => requestAnimationFrame(done));
      const before = footer.offsetHeight;
      style.fontSize = '200%';
      // 커지기 전의 바닥 줄이라면 가리지 않았을 자리에 둔다.
      const free = bottomOf(panel) - before - 8;
      panel.scrollTop += bottomOf(control) - free;
      if (Math.abs(bottomOf(control) - free) > 1) continue;
      tried.push(control.textContent.trim());
      // 다음 프레임이 오기 전에 누른 Tab이다. 브라우저처럼 키를 먼저 알린 뒤 초점을 옮긴다.
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }),
      );
      for (let i = 0; i < 3; i++) await Promise.resolve();
      control.focus();
      if (bottomOf(control) > footer.getBoundingClientRect().top + 1) {
        covered.push(control.textContent.trim());
      }
    }
    return { tried, covered };
  });

  expect(tried.length).toBeGreaterThan(0);
  expect(covered).toEqual([]);
});

for (const scale of [1.25, 1.5]) {
  scaledTest.describe(`화면 배율 ${scale * 100}%`, () => {
    scaledTest.use({ scale });

    scaledTest('패널이 창 바닥에서 끝나고 초점이 바닥 줄에 가리지 않는다', async ({ page }) => {
      await page.goto('/app.html?pairs');
      await button(page, '설정').click();
      await page.getByRole('switch', { name: 'OS 따르기' }).focus();

      const wrong = [];
      // 배율을 곱하면 창의 높이가 정수로 떨어지지 않는 것까지 차례로 줄인다.
      for (let height = 720; height > 640; height -= 7) {
        await resizeWindow(page, 960, height);
        const place = await page.evaluate(async () => {
          for (let i = 0; i < 4; i++) await new Promise((done) => requestAnimationFrame(done));
          scrollTo(0, 100);
          const scrolled = scrollY;
          scrollTo(0, 0);
          const focused = document.activeElement!;
          const footer = document.querySelector('aside footer')!.getBoundingClientRect();
          const { bottom } = (focused.closest('label') ?? focused).getBoundingClientRect();
          // innerHeight는 정수라, 소수까지 알려 주는 visualViewport와 견준다.
          const below =
            document.querySelector('aside')!.getBoundingClientRect().bottom -
            visualViewport!.height;
          return { scrolled, below, covered: bottom - footer.top };
        });
        // 물리 픽셀 하나에 못 미치는 차이는 그려지지 않는다.
        const pixel = 1 / scale;
        if (place.scrolled > 0 || Math.abs(place.below) >= pixel || place.covered > 0) {
          wrong.push({ height, ...place });
        }
      }
      expect(wrong).toEqual([]);
    });
  });
}

test('띠가 창을 거의 다 차지해도 패널을 쓸 수 있는 높이는 남는다', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 600 });
  await page.goto('/app.html?library=6&recovered&ask_update&update=9.9.0');
  await expect(button(page, '확인하지 않기')).toBeVisible();
  // 글꼴이 오기 전에는 머리가 더 높아 닫기 단추가 창 밖에 놓인다. 초점을 주면 문서가 내려가 남는 곳이 달라진다(#176).
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  await button(page, '설정').click();

  await expect
    .poll(() => page.locator('aside').evaluate((e) => Math.round(e.getBoundingClientRect().height)))
    .toBe(300);
});

for (const name of ['설정', '달빛 정류장 책 정보']) {
  test(`작은 창에서 패널이 열리면 본문을 쓸 수 없다: ${name}`, async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 600 });
    await page.goto('/app.html?library=6');
    const main = page.locator('main');
    await expect(main).not.toHaveAttribute('inert');

    await button(page, name).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(main).toHaveAttribute('inert');
    await expect(page.locator('header').first()).toHaveAttribute('inert');
    for (let i = 0; i < 30; i++) {
      await page.keyboard.press('Tab');
      const outside = await page.evaluate(
        () => document.activeElement !== document.body && !document.activeElement?.closest('aside'),
      );
      expect(outside, `Tab ${i + 1}번`).toBe(false);
    }

    await button(page, '닫기').focus();
    await page.keyboard.press('Escape');
    await expect(main).not.toHaveAttribute('inert');
    await expect(button(page, name)).toBeFocused();
  });
}

test('목록을 불러오지 못하면 알리고 다시 시도할 수 있다', async ({ page }) => {
  await page.goto('/app.html?library=6&library_list=internal');
  await expect(
    page.getByRole('dialog', { name: '예상하지 못한 문제가 생겼습니다.' }),
  ).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: '닫기' }).click();
  await expect(page.getByText('서재를 불러오지 못했습니다.')).toBeVisible();

  await button(page, '다시 시도').click();

  await expect(page.getByRole('listitem')).toHaveCount(6);
});

test('작가가 길어도 이어 읽기 카드가 창 안에 든다', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 600 });
  await page.goto('/app.html?library=6');
  await openInfo(page);
  await page.getByLabel('작가').fill('가'.repeat(500));
  await button(page, '저장').click();
  const card = page.getByRole('region', { name: '이어 읽기 달빛 정류장' });
  await expect(card).toContainText('가'.repeat(500));

  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));

  expect((await card.boundingBox())?.height).toBeLessThan(600);
});

// 목이 Rust와 다르게 답하면 화면 시험이 실제 앱에 없는 동작을 보고 통과한다.
// Rust 쪽 시험은 crates/moon-library/src/open/tests/shelf.rs에 있다.
test('목 IPC가 Rust와 같은 규칙으로 답한다', async ({ page }) => {
  await page.goto('/app.html?library=3');
  await expect(page.getByRole('listitem')).toHaveCount(3);
  /** 명령을 바로 부르고 오류 코드를 받는다. 성공하면 `null`이다. */
  const code = (command: string, args: object) =>
    page.evaluate(
      async ([command, args]) => {
        const { invoke } = (
          window as unknown as {
            __TAURI_INTERNALS__: { invoke: (command: string, args: object) => Promise<unknown> };
          }
        ).__TAURI_INTERNALS__;
        try {
          await invoke(command, args);
          return null;
        } catch (error) {
          return (error as { code: string }).code;
        }
      },
      [command, args] as const,
    );
  const update = (book: number, title: string, author: string | null) =>
    code('library_update_meta', { book, title, author });

  expect(await update(1, '가', '나'.repeat(501))).toBe('input_too_long');
  expect(await update(1, '가'.repeat(501), null)).toBe('input_too_long');
  expect(await update(1, ' \t', null)).toBe('invalid_input');
  expect(await update(99, '가', null)).toBe('invalid_input');
  expect(await code('library_remove', { book: 99, deleteHistory: false })).toBe('invalid_input');
  expect(await code('library_relocate', { book: 99 })).toBe('invalid_input');

  expect(await update(1, ` ${'🌙'.repeat(500)} `, `${'나'.repeat(500)} `)).toBeNull();
  // 자모가 나뉜 제목도 제자리에 오고, 영문은 대소문자를 가리지 않고 한글보다 앞이다.
  const sky = '하늘'.normalize('NFD');
  expect(await update(1, ` ${sky} `, '  ')).toBeNull();
  expect(await update(2, 'banana', null)).toBeNull();
  expect(await update(3, 'Cherry', null)).toBeNull();
  await page.getByLabel('정렬').selectOption('제목 순');
  await expect.poll(() => titles(page)).toEqual(['banana', 'Cherry', sky]);
  await openInfo(page, sky);
  await expect(page.getByLabel('작가')).toHaveValue('');
});

test('자모가 나뉜 제목도 합쳐진 한글 제목 사이의 제자리에 온다', async ({ page }) => {
  await page.goto('/app.html?library=3');
  await expect(page.getByRole('listitem')).toHaveCount(3);
  const names = ['하늘'.normalize('NFD'), '가을'.normalize('NFC'), '호수'.normalize('NFC')];
  for (const [i, title] of names.entries()) {
    await page.evaluate(
      ([book, title]) =>
        (
          window as unknown as {
            __TAURI_INTERNALS__: { invoke: (command: string, args: object) => Promise<unknown> };
          }
        ).__TAURI_INTERNALS__.invoke('library_update_meta', { book, title, author: null }),
      [i + 1, title] as const,
    );
  }
  await page.getByLabel('정렬').selectOption('제목 순');
  const [sky, autumn, lake] = names;
  await expect
    .poll(async () => (await titles(page)).filter((title) => names.includes(title)))
    .toEqual([autumn, sky, lake]);
});
