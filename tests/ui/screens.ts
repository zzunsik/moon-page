import { test as base, expect, type Page } from '@playwright/test';

/** 화면 시험을 도는 화면. 화면을 새로 만들면 여기에 더한다. */
export const screens = [
  { name: 'start', path: '/app.html', ready: '버전 9.8.7' },
  { name: 'components', path: '/components.html', ready: '첫 줄 들여쓰기' },
  { name: 'error-dialog', path: '/app.html?error=file_locked', ready: '다시 시도하세요.' },
  { name: 'recovered-band', path: '/app.html?recovered', ready: '예기치 않게 종료되었습니다.' },
  { name: 'update-question', path: '/app.html?ask_update', ready: '업데이트 확인을 할까요?' },
  { name: 'update-band', path: '/app.html?update=9.9.0', ready: '새로운 9.9.0 버전이 있습니다.' },
  // 설정 시트. 뒤의 것은 OS 따르기의 짝과 사용자 색까지 펼친 모습이다.
  { name: 'settings', path: '/app.html', ready: '버전 9.8.7', press: '설정' },
  { name: 'settings-pairs', path: '/app.html?pairs', ready: '버전 9.8.7', press: '설정' },
  // 읽기 화면. 본문 글자는 px이라 200%에서도 그대로고 알림과 대화 상자의 글자만 커진다.
  { name: 'reader-page', path: '/app.html?book=short', ready: '1번째 정류장' },
  {
    name: 'reader-scroll',
    path: '/app.html?book=short&at=5000&settings={"reader.mode":"scroll"}',
    ready: '2번째 정류장',
  },
  {
    name: 'reader-edition',
    path: '/app.html?book=short&book_event={"type":"identity","kind":"new_edition","book":1,"saved_byte":null}',
    ready: '내용이 바뀐 새 판일 수 있습니다.',
  },
  {
    name: 'reader-not-saved',
    path: '/app.html?book=short&book_event={"type":"position_not_saved"}',
    ready: '지금 읽는 곳은 저장되지 않습니다.',
  },
  { name: 'choose-many', path: '/app.html?book=short&choose=many', ready: '20권 있습니다.' },
  { name: 'choose-book', path: '/app.html?book=short&choose', ready: '어느 책에서 이어 읽을까요?' },
  {
    name: 'files-added',
    path: `/app.html?event=${encodeURIComponent('{"type":"files_added","added":2,"existing":1,"failed":1}')}`,
    ready: '2권을 넣었습니다.',
  },
  {
    name: 'file-drag',
    path: `/app.html?event=${encodeURIComponent('{"type":"file_drag","over":true}')}`,
    ready: '놓으면 서재에 넣습니다.',
  },
] as const;

export const themes = ['light', 'dark', 'sepia'] as const;
export const textScales = [100, 200] as const;

export const cases = screens.flatMap((screen) =>
  themes.flatMap((theme) =>
    textScales.map((scale) => ({
      name: `${screen.name}-${theme}-${scale}`,
      open: (page: Page) => openScreen(page, screen, { theme, scale }),
    })),
  ),
);

export async function openScreen(
  page: Page,
  screen: (typeof screens)[number],
  { theme, scale = 100 }: { theme?: (typeof themes)[number]; scale?: number } = {},
): Promise<void> {
  const join = screen.path.includes('?') ? '&' : '?';
  await page.goto(theme ? `${screen.path}${join}theme=${theme}` : screen.path);
  await expect(page.getByText(screen.ready)).toBeVisible();
  if ('press' in screen) {
    await page.getByRole('button', { name: screen.press, exact: true }).click();
    await expect(page.getByRole('heading', { name: '보기 설정' })).toBeVisible();
  }
  // UI 글자는 rem이라 루트 글자 크기를 바꾸면 글자만 커진다(docs/DESIGN.md 4.3절).
  await page.evaluate(async (percent) => {
    document.documentElement.style.fontSize = `${percent}%`;
    await document.fonts.ready;
  }, scale);
}

/** 시험하는 동안 콘솔 오류(CSP 위반 포함)나 처리하지 않은 예외가 나면 실패한다. */
export const test = base.extend<{ noErrors: void }>({
  noErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(String(error)));
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      await use();
      expect(errors, '콘솔 오류나 CSP 위반').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
