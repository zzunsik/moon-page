import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import type { AppEvent } from '../../src/lib/ipc/types/AppEvent';
import type { ErrorCode } from '../../src/lib/ipc/types/ErrorCode';
import { expect, libraryShown, test } from './screens';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const calls = async (page: Page) =>
  JSON.parse((await page.locator('html').getAttribute('data-calls')) ?? '[]') as unknown[];
const sentence = (page: Page) => page.getByText('바람이 불자 등대의 불빛이 흔들렸다.');

async function open(page: Page, query = '') {
  await page.goto(`/app.html?${query}`);
  await libraryShown(page);
}

/** Rust가 보낸 것처럼 알림을 보낸다. */
const send = (page: Page, event: AppEvent) =>
  page.evaluate((detail) => {
    window.dispatchEvent(new CustomEvent('app-event', { detail }));
  }, event);

test('OpenRequested를 받으면 읽기 화면에서 그 책이 열린다', async ({ page }) => {
  await open(page);
  await send(page, { type: 'open_requested', book: 7 });

  await expect(page.getByRole('heading', { name: '등대지기의 밤' })).toBeVisible();
  await expect(sentence(page)).toBeVisible();
  expect(await calls(page)).toEqual([['reader_open', 7]]);
});

test('읽는 중에 다른 파일을 열면 앞의 책을 닫고 새 책을 연다', async ({ page }) => {
  await open(page);
  await send(page, { type: 'open_requested', book: 7 });
  await expect(sentence(page)).toBeVisible();
  // 같은 파일을 다시 연 것은 읽던 화면을 그대로 둔다.
  await send(page, { type: 'open_requested', book: 7 });
  await send(page, { type: 'open_requested', book: 8 });

  await expect.poll(() => calls(page)).toHaveLength(3);
  const made = await calls(page);
  expect(made).toContainEqual(['reader_close', { session: 1 }]);
  expect(made.filter((call) => (call as unknown[])[0] === 'reader_open')).toEqual([
    ['reader_open', 7],
    ['reader_open', 8],
  ]);
});

test('화면이 뜨기 전에 온 파일도 열린다', async ({ page }) => {
  const event = encodeURIComponent('{"type":"open_requested","book":7}');
  await page.goto(`/app.html?event=${event}`);
  await expect(sentence(page)).toBeVisible();
});

test('서재로 돌아오면 책을 닫는다', async ({ page }) => {
  await open(page);
  await send(page, { type: 'open_requested', book: 7 });
  await expect(sentence(page)).toBeVisible();
  await page.keyboard.press('Enter');
  await button(page, '서재').click();

  await expect(button(page, '파일 열기')).toBeVisible();
  expect(await calls(page)).toEqual([
    ['reader_open', 7],
    ['reader_close', { session: 1 }],
  ]);
});

test('어느 책인지 모르면 묻고, 새 책을 고르면 다른 책의 기록을 건드리지 않는다', async ({
  page,
}) => {
  await open(page, 'choose');
  await send(page, { type: 'open_requested', book: 7 });
  await page.getByText('새 책으로 넣기').click();
  await button(page, '이어 읽기').click();
  await expect(sentence(page)).toBeVisible();
  expect(await calls(page)).toEqual([
    ['reader_open', 7],
    ['reader_choose', { session: 1, pick: null }],
  ]);
});

// 문구는 docs/architecture.md 3.5절의 표다.
const failures: [ErrorCode, string, string, string][] = [
  [
    'file_not_found',
    '파일을 찾을 수 없습니다.',
    '옮겼다면 "파일 다시 찾기"를 누르세요.',
    '파일 다시 찾기',
  ],
  [
    'file_permission',
    '파일을 읽을 권한이 없습니다.',
    '파일 속성에서 권한을 확인하세요.',
    '다시 시도',
  ],
  [
    'file_locked',
    '다른 프로그램이 파일을 쓰고 있습니다.',
    '그 프로그램을 닫고 다시 시도하세요.',
    '다시 시도',
  ],
  ['empty_file', '빈 파일입니다.', '내용이 있는 파일을 여세요.', '닫기'],
  ['not_text', '텍스트 파일이 아닌 것 같습니다.', 'TXT 파일인지 확인하세요.', '닫기'],
  [
    'io',
    '파일을 읽지 못했습니다.',
    '다시 시도하고, 계속되면 문제 보고서를 보내 주세요.',
    '다시 시도',
  ],
];

for (const [code, title, action, primary] of failures) {
  test(`책을 열지 못하면 까닭과 할 일을 알리고 서재로 돌아간다: ${code}`, async ({ page }) => {
    await open(page, `reader_open=${code}`);
    await send(page, { type: 'open_requested', book: 7 });

    await expect(page.getByRole('dialog', { name: title })).toHaveAccessibleDescription(action);
    await expect(button(page, primary)).toBeFocused();
    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(violations).toEqual([]);

    await page.keyboard.press('Escape');
    await expect(button(page, '파일 열기')).toBeVisible();
  });
}

test('다시 시도를 누르면 같은 책을 다시 연다', async ({ page }) => {
  await open(page, 'reader_open=file_locked');
  await send(page, { type: 'open_requested', book: 7 });
  await button(page, '다시 시도').click();

  await expect(sentence(page)).toBeVisible();
  expect(await calls(page)).toEqual([
    ['reader_open', 7],
    ['reader_open', 7],
  ]);
});

test('넣지 못한 파일은 알리기만 하고 읽던 책을 그대로 둔다', async ({ page }) => {
  await open(page);
  await send(page, { type: 'open_requested', book: 7 });
  await expect(sentence(page)).toBeVisible();

  await send(page, { type: 'open_failed', error: { code: 'not_text', retry: false } });
  await expect(page.getByRole('dialog')).toHaveAccessibleName('텍스트 파일이 아닌 것 같습니다.');
  await page.keyboard.press('Escape');
  await expect(sentence(page)).toBeVisible();
});

test('없는 파일을 열려고 했으면 파일을 다시 고를 수 있다', async ({ page }) => {
  await open(page);
  await send(page, { type: 'open_failed', error: { code: 'file_not_found', retry: false } });
  await button(page, '파일 다시 찾기').click();
  await expect.poll(() => calls(page)).toEqual([['library_pick_files']]);
});

test('여러 파일을 넣으면 넣은 수, 이미 있던 수, 열 수 없는 수를 알린다', async ({ page }) => {
  await open(page);
  const band = page.getByRole('status').filter({ hasText: '넣었습니다' });

  await send(page, { type: 'files_added', added: 12, existing: 3, failed: 2 });
  await expect(band).toContainText(
    '서재에 12권을 넣었습니다. 3권은 이미 서재에 있어 뺐습니다. 2개는 열 수 없어 뺐습니다.',
  );
  await send(page, { type: 'files_added', added: 2, existing: 0, failed: 0 });
  await expect(band.locator('p')).toHaveText('서재에 2권을 넣었습니다.');

  await button(page, '닫기').click();
  await expect(page.getByText('서재에 2권을 넣었습니다.')).toHaveCount(0);
  expect(await calls(page), '여러 권이면 열지 않는다').toEqual([]);
});

test('파일을 끄는 동안에만 놓을 곳을 표시한다', async ({ page }) => {
  await open(page);
  const target = page.getByText('놓으면 서재에 넣습니다.');
  await send(page, { type: 'file_drag', over: true });
  await expect(target).toBeVisible();
  await send(page, { type: 'file_drag', over: false });
  await expect(target).toHaveCount(0);
});

test('다른 책도 열지 못하면 나중 책의 오류로 바뀌고, 다시 시도하면 그 책을 연다', async ({
  page,
}) => {
  await open(page, 'reader_open=file_locked');
  await send(page, { type: 'open_requested', book: 7 });
  await expect(button(page, '다시 시도')).toBeFocused();

  await page.evaluate(() => dispatchEvent(new CustomEvent('fail-open', { detail: 'file_locked' })));
  await send(page, { type: 'open_requested', book: 8 });
  await expect.poll(() => calls(page)).toHaveLength(2);
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await expect(button(page, '다시 시도')).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(sentence(page)).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await calls(page)).toEqual([
    ['reader_open', 7],
    ['reader_open', 8],
    ['reader_open', 8],
  ]);
});

for (const [how, first, openNext] of [
  ['다른 파일을 열어', 'not_text', (page: Page) => send(page, { type: 'open_requested', book: 8 })],
  ['다시 시도를 눌러', 'file_locked', (page: Page) => button(page, '다시 시도').click()],
] as const) {
  test(`${how} 책이 열려도 아직 보이지 않은 오류는 이어서 알린다`, async ({ page }) => {
    await open(page, first === 'file_locked' ? 'reader_open=file_locked' : '');
    if (first === 'file_locked') await send(page, { type: 'open_requested', book: 7 });
    else await send(page, { type: 'open_failed', error: { code: first, retry: false } });
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await send(page, { type: 'open_failed', error: { code: 'db_corrupt', retry: false } });
    await openNext(page);

    await expect(dialog).toHaveCount(1);
    await expect(dialog).toHaveAccessibleName('저장된 데이터가 손상되었습니다.');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(sentence(page)).toBeVisible();
  });
}

test('오류 창이 떠 있어도 놓을 곳이 그 위에 보이고, 놓은 책은 오류 창을 닫고 열린다', async ({
  page,
}) => {
  const target = page.getByText('놓으면 서재에 넣습니다.');
  /** 문구가 있는 곳의 그림. 둥근 모서리는 뒤가 비쳐 뺀다. */
  const drawn = async () => {
    await expect(target).toBeVisible();
    // 글꼴이 오기 전에는 대체 글꼴로 그려 너비가 다르다(#76).
    await page.evaluate(() => document.fonts.ready);
    const { x, y, width, height } = (await target.boundingBox())!;
    const clip = { x: x + 16, y: y + 8, width: width - 32, height: height - 16 };
    return (await page.screenshot({ clip })).toString('base64');
  };
  await open(page);
  await send(page, { type: 'file_drag', over: true });
  const alone = await drawn();
  await send(page, { type: 'file_drag', over: false });

  await send(page, { type: 'open_failed', error: { code: 'not_text', retry: false } });
  await expect(page.getByRole('dialog')).toBeVisible();
  await send(page, { type: 'file_drag', over: true });
  expect(await drawn()).toBe(alone);

  await send(page, { type: 'file_drag', over: false });
  await send(page, { type: 'open_requested', book: 7 });
  await expect(sentence(page)).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('결과 띠는 키보드로 닫을 수 있고 Tab 순서가 화면 순서와 같다', async ({ page }) => {
  await open(page);
  await send(page, { type: 'files_added', added: 2, existing: 0, failed: 0 });
  await expect(page.getByText('서재에 2권을 넣었습니다.')).toBeVisible();
  // 넣은 책이 서재에 보인 뒤라야 막대의 단추가 다 나온다.
  await expect(page.getByRole('listitem')).toHaveCount(2);
  const order = [
    button(page, '닫기'),
    page.getByRole('combobox', { name: '정렬' }),
    button(page, '파일 열기'),
  ];
  for (const next of order) {
    await page.keyboard.press('Tab');
    await expect(next).toBeFocused();
  }
  await button(page, '닫기').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText('서재에 2권을 넣었습니다.')).toHaveCount(0);
});

test.describe('파일 열기 대화상자', () => {
  test('떠 있는 동안에는 겹쳐 띄우지 않고, 닫으면 다시 띄울 수 있다', async ({ page }) => {
    await open(page, 'pick_waits');
    await page.keyboard.press('Control+o');
    await page.keyboard.press('Control+o');
    await button(page, '파일 열기').click();
    expect(await calls(page)).toEqual([['library_pick_files']]);

    await page.evaluate(() => dispatchEvent(new CustomEvent('pick-go')));
    await page.keyboard.press('Control+o');
    await expect.poll(() => calls(page)).toHaveLength(2);
  });

  test('Ctrl+O를 누르고 있어도 한 번만 띄운다', async ({ page }) => {
    await open(page);
    await page.keyboard.down('Control');
    for (let i = 0; i < 4; i += 1) {
      await page.keyboard.down('o');
      // 대화상자가 바로 닫혀도 되풀이된 키로는 다시 띄우지 않는다.
      await page.waitForTimeout(50);
    }
    await page.keyboard.up('o');
    expect(await calls(page)).toEqual([['library_pick_files']]);
    await page.keyboard.press('o');
    await page.keyboard.up('Control');
    await expect.poll(() => calls(page)).toHaveLength(2);
  });

  test('Ctrl+O와 단추로 띄우고, 닫으면 아무것도 알리지 않는다', async ({ page }) => {
    await open(page, 'pick=cancelled');
    await page.keyboard.press('Control+o');
    await expect.poll(() => calls(page)).toEqual([['library_pick_files']]);
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(button(page, '파일 열기')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.poll(() => calls(page)).toHaveLength(2);
  });

  test('한글 입력 상태의 Ctrl+O도 받고, 다른 조합은 받지 않는다', async ({ page }) => {
    await open(page);
    const press = (init: { code: string; key: string; ctrlKey?: boolean; shiftKey?: boolean }) =>
      page.evaluate((init) => {
        const event = new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true });
        document.body.dispatchEvent(event);
        return event.defaultPrevented;
      }, init);

    expect(await press({ code: 'KeyO', key: 'o' })).toBe(false);
    expect(await press({ code: 'KeyO', key: 'O', ctrlKey: true, shiftKey: true })).toBe(false);
    expect(await calls(page)).toEqual([]);
    expect(await press({ code: 'KeyO', key: 'ㅐ', ctrlKey: true })).toBe(true);
    await expect.poll(() => calls(page)).toEqual([['library_pick_files']]);
  });

  test('오류 대화 상자가 떠 있으면 띄우지 않는다', async ({ page }) => {
    await open(page, 'error=not_text');
    // 서재가 대화 상자보다 먼저 보일 수 있다.
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Control+o');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(await calls(page)).toEqual([]);
  });
});
