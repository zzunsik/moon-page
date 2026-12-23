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
  // 시트가 창보다 길면 안에서 스크롤돼 아래쪽이 그림에서 잘린다. 다 들어가는 높이로 본다.
  {
    name: 'settings-pairs',
    path: '/app.html?pairs',
    ready: '버전 9.8.7',
    press: '설정',
    height: 1200,
  },
  // 서재. start는 빈 서재다.
  { name: 'library', path: '/app.html?library=6', ready: '모든 책' },
  { name: 'library-missing', path: '/app.html?library=6&missing', ready: '모든 책' },
  {
    name: 'book-info',
    path: '/app.html?library=6',
    ready: '모든 책',
    press: '달빛 정류장 책 정보',
    opens: '책 정보',
  },
  {
    name: 'book-remove',
    path: '/app.html?library=6',
    ready: '모든 책',
    press: '달빛 정류장 책 정보',
    opens: '책 정보',
    then: '서재에서 빼기',
  },
  // 작품. 고르기와 묶기 대화 상자는 단추를 차례로 눌러 연다.
  { name: 'work-card', path: '/app.html?library=6&works', ready: '모든 책' },
  {
    name: 'work-info',
    path: '/app.html?library=6&works',
    ready: '모든 책',
    press: '소금바람 연대기 작품 정보',
    opens: '작품 정보',
  },
  {
    name: 'work-pick',
    path: '/app.html?library=6&works',
    ready: '모든 책',
    press: '달빛 정류장 책 정보',
    opens: '책 정보',
    clicks: [
      ['button', '작품으로 묶기'],
      ['checkbox', /소금바람 연대기/],
    ],
    until: '4권 고름',
  },
  {
    name: 'work-group',
    path: '/app.html?library=6&works',
    ready: '모든 책',
    press: '달빛 정류장 책 정보',
    opens: '책 정보',
    clicks: [
      ['button', '작품으로 묶기'],
      ['checkbox', /소금바람 연대기/],
      ['button', '묶기'],
    ],
    until: '이미 다른 작품에 든 책이 있습니다.',
  },
  {
    name: 'next-file-page',
    path: '/app.html?book=short&open=7&works&at=999999',
    ready: '3번째 정류장',
    key: 'PageDown',
    until: '다음 파일: 소금바람 연대기 101-200화',
  },
  {
    name: 'next-file-scroll',
    path: '/app.html?book=short&open=7&works&at=999999&settings={"reader.mode":"scroll"}',
    ready: '3번째 정류장',
    until: '다음 파일: 소금바람 연대기 101-200화',
  },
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
    name: 'folder-adding',
    path: `/app.html?library=6&folder_waits=2&folder=${encodeURIComponent('{"existing":3,"fresh":1250}')}`,
    ready: '모든 책',
    press: '폴더 추가',
    shows: '파일 200개를 확인했고 197권을 넣었습니다.',
  },
  {
    name: 'folder-added',
    path: `/app.html?folder=${encodeURIComponent('{"existing":3,"unreadable":1,"fresh":12,"deep":true}')}`,
    ready: '버전 9.8.7',
    press: '폴더 추가',
    shows: '8단계보다 깊은 폴더는 건너뛰었습니다.',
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
  if ('height' in screen) await page.setViewportSize({ width: 960, height: screen.height });
  const join = screen.path.includes('?') ? '&' : '?';
  await page.goto(theme ? `${screen.path}${join}theme=${theme}` : screen.path);
  await expect(page.getByText(screen.ready)).toBeVisible();
  if ('press' in screen) {
    await page.getByRole('button', { name: screen.press, exact: true }).click();
    await expect(
      'shows' in screen
        ? page.getByText(screen.shows)
        : page.getByRole('heading', { name: 'opens' in screen ? screen.opens : '보기 설정' }),
    ).toBeVisible();
  }
  if ('then' in screen) {
    await page.getByRole('button', { name: screen.then, exact: true }).click();
    await expect(page.getByRole('dialog', { name: '이 책을 서재에서 뺄까요?' })).toBeVisible();
  }
  if ('clicks' in screen) {
    for (const [role, name] of screen.clicks) {
      await page.getByRole(role, { name, exact: true }).click();
    }
  }
  if ('key' in screen) await page.keyboard.press(screen.key);
  if ('until' in screen) await expect(page.getByText(screen.until)).toBeVisible();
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
