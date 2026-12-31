import { test as base, expect, type Page } from '@playwright/test';

/** 작품(7, 8, 9)이 든 묶음과 책만 든 묶음. */
const groups = `&works&groups=${encodeURIComponent('[["밤에 읽을 책",[4,6]],["바다 이야기",[8,3]]]')}`;

/** 하위 폴더, 줄여 보이는 폴더(`여행 / 섬`), 직접 만든 묶음이 있는 서재. */
const folders = `&works&folders=${encodeURIComponent('[["소설",[7,8,9,1],[["판타지",[2,4]]]],["여행",[],[["섬",[6]]]]]')}&groups=${encodeURIComponent('[["밤에 읽을 책",[5]]]')}`;

/** 화면 시험을 도는 화면. 화면을 새로 만들면 여기에 더한다. */
export const screens = [
  { name: 'start', path: '/app.html', ready: '아직 서재에 책이 없습니다' },
  { name: 'components', path: '/components.html', ready: '첫 줄 들여쓰기' },
  { name: 'error-dialog', path: '/app.html?error=file_locked', ready: '다시 시도하세요.' },
  { name: 'recovered-band', path: '/app.html?recovered', ready: '예기치 않게 종료되었습니다.' },
  { name: 'update-question', path: '/app.html?ask_update', ready: '업데이트 확인을 할까요?' },
  { name: 'update-band', path: '/app.html?update=9.9.0', ready: '새로운 9.9.0 버전이 있습니다.' },
  // 설정 시트. 뒤의 것은 OS 따르기의 짝과 사용자 색까지 펼친 모습이다.
  { name: 'settings', path: '/app.html', ready: '아직 서재에 책이 없습니다', press: '설정' },
  // 시트가 창보다 길면 안에서 스크롤돼 아래쪽이 그림에서 잘린다. 다 들어가는 높이로 본다.
  {
    name: 'settings-pairs',
    path: '/app.html?pairs',
    ready: '아직 서재에 책이 없습니다',
    press: '설정',
    height: 2220,
  },
  // 사용자 글꼴로 읽다가 다른 글꼴 파일을 거절당했다.
  {
    name: 'settings-fonts',
    path: '/app.html?fonts=2&font_import=font_too_large&settings={"typo.font":{"user":1}}',
    ready: '아직 서재에 책이 없습니다',
    press: '설정',
    then: '글꼴 파일 불러오기(ttf, otf)',
    result: '글꼴 파일이 너무 큽니다.',
    height: 2120,
  },
  // 앱 정보. 고지가 있는 설치 파일 빌드의 모습이다. 고지가 없는 빌드는 about-dev다.
  {
    name: 'about',
    path: '/app.html?info={"notices_available":true}',
    ready: '아직 서재에 책이 없습니다',
    press: '설정',
    then: '앱 정보',
    result: '120.0.0.0',
  },
  {
    name: 'about-dev',
    path: '/app.html',
    ready: '아직 서재에 책이 없습니다',
    press: '설정',
    then: '앱 정보',
    result: '설치 파일로 설치한 앱에만',
  },
  {
    name: 'notices',
    path: '/app.html?info={"notices_available":true}',
    ready: '아직 서재에 책이 없습니다',
    press: '설정',
    then: '앱 정보',
    result: '120.0.0.0',
    clicks: [['button', '라이선스 고지']],
    until: 'Moon Page에 든 다른 프로그램',
  },
  // 서재. start는 빈 서재다.
  { name: 'library', path: '/app.html?library=6', ready: '모든 책' },
  { name: 'library-missing', path: '/app.html?library=6&missing', ready: '모든 책' },
  // Windows의 "텍스트 크기" 200%에서 최소 창(800×600)과 기본 창(960×720)의 안쪽 크기다(#131).
  {
    name: 'library-400',
    path: '/app.html?library=6&recovered',
    ready: '모든 책',
    width: 400,
    height: 300,
  },
  { name: 'library-480', path: '/app.html?library=6', ready: '모든 책', width: 480, height: 360 },
  // 고른 책. 넓은 창은 오른쪽에 정보를 보이고, 좁은 창은 칸에만 표시한다(#238).
  {
    name: 'library-selected',
    path: '/app.html?library=6',
    ready: '모든 책',
    clicks: [['button', '달빛 정류장 42% · 어제']],
    until: '읽던 장',
    // 창보다 긴 화면을 찍으면 창 너비가 잠깐 줄어 정보 칸이 다시 뜬다. 장 이름이 오기 전이 찍히지 않게 다 담는다.
    width: 960,
    height: 1500,
  },
  {
    name: 'library-narrow-selected',
    path: '/app.html?library=6',
    ready: '모든 책',
    clicks: [['button', '달빛 정류장 42% · 어제']],
    width: 800,
    height: 600,
  },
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
    result: '이 책을 서재에서 뺄까요?',
  },
  // 작품. 고르기와 묶기 대화 상자는 단추를 차례로 눌러 연다.
  { name: 'work-card', path: '/app.html?library=6&works', ready: '모든 책' },
  // 작품 안. 머리에 나가는 단추와 작품 이름이 있고 파일마다 한 칸이다. 글자 200%까지 다 담는 높이다.
  {
    name: 'work-inside',
    path: '/app.html?library=6&works',
    ready: '모든 책',
    clicks: [['button', '소금바람 연대기 작품 2/3 파일 · 49%']],
    turn: 'Enter',
    until: '읽던 장',
    width: 960,
    height: 1200,
  },
  {
    name: 'work-info',
    path: '/app.html?library=6&works',
    ready: '모든 책',
    press: '소금바람 연대기 작품 정보',
    opens: '작품 정보',
    until: '읽던 장',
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
  // 묶음(#228). 맨 앞에 작은 표지 네 장을 담은 칸이 있고 머리에서 모든 책으로 바꾼다.
  {
    name: 'group-card',
    path: `/app.html?library=6${groups}`,
    ready: '묶음 · 4권',
    clicks: [['button', '밤에 읽을 책 묶음 · 2권']],
    until: '묶음 안으로 들어갑니다.',
    // 글자 200%까지 다 담는 높이다.
    width: 960,
    height: 1600,
  },
  {
    name: 'group-inside',
    path: `/app.html?library=6${groups}`,
    ready: '묶음 · 4권',
    clicks: [['button', '바다 이야기 묶음 · 4권']],
    turn: 'Enter',
    until: '읽던 장',
    width: 960,
    height: 1200,
  },
  {
    name: 'group-info',
    path: `/app.html?library=6${groups}`,
    ready: '묶음 · 4권',
    press: '밤에 읽을 책 묶음 정보',
    opens: '묶음 정보',
    height: 2000,
  },
  {
    name: 'group-put',
    path: `/app.html?library=6${groups}`,
    ready: '묶음 · 4권',
    press: '달빛 정류장 책 정보',
    opens: '책 정보',
    clicks: [
      ['button', '묶음에 넣기'],
      ['checkbox', /별을 세는 밤/],
      ['button', '묶음에 넣기'],
    ],
    until: '"밤에 읽을 책" 묶음에서 1권이 옮겨 옵니다.',
    height: 1100,
  },
  // 추가한 폴더의 묶음(#228).
  {
    name: 'folder-card',
    path: `/app.html?library=6${folders}`,
    ready: '폴더 · 6권',
    clicks: [['button', '여행 / 섬 폴더 · 1권']],
    until: '묶음 안으로 들어갑니다.',
    width: 960,
    height: 1600,
  },
  {
    name: 'folder-inside',
    path: `/app.html?library=6${folders}`,
    ready: '폴더 · 6권',
    clicks: [['button', '소설 폴더 · 6권']],
    turn: 'Enter',
    until: '묶음 안으로 들어갑니다.',
    width: 960,
    height: 1200,
  },
  {
    name: 'folder-info',
    path: `/app.html?library=6${folders}`,
    ready: '폴더 · 6권',
    press: '소설 묶음 정보',
    opens: '묶음 정보',
    height: 2000,
  },
  {
    name: 'folder-dissolve',
    path: `/app.html?library=6${folders}`,
    ready: '폴더 · 6권',
    press: '소설 묶음 정보',
    opens: '묶음 정보',
    clicks: [['button', '묶음 풀기']],
    until: '하위 폴더의 묶음 1개도 함께 풀립니다.',
    height: 1100,
  },
  // 폴더의 묶음에서 뺀 책. 원래 폴더로 되돌릴 수 있다.
  {
    name: 'folder-put-back',
    path: `/app.html?library=6${folders}&taken=2`,
    ready: '폴더 · 5권',
    press: '달빛 정류장 책 정보',
    opens: '책 정보',
    height: 2000,
  },
  // 바뀐 폴더(#228). 띠, 고르는 대화 상자, 찾지 못한 폴더의 묶음.
  {
    name: 'folder-moved',
    path: `/app.html?library=6${folders}&moved=${encodeURIComponent('[["소설","장편 소설"]]')}`,
    ready: '새 이름은 "장편 소설"입니다.',
    height: 1100,
  },
  {
    name: 'folder-moved-many',
    path: `/app.html?library=6${folders}&moved=${encodeURIComponent('[["소설","장편 소설"],["여행","여행","서고"]]')}`,
    ready: '폴더 2개의 이름이나 자리가 바뀌었습니다.',
    clicks: [['button', '살펴보기']],
    until: '바뀐 폴더를 서재에 반영할까요?',
    height: 1400,
  },
  {
    name: 'folder-lost',
    path: `/app.html?library=6${folders}&gone=${encodeURIComponent('[["소설","장편 소설"]]')}`,
    ready: '폴더를 찾을 수 없음',
    press: '소설 묶음 정보',
    opens: '묶음 정보',
    height: 1100,
  },
  {
    name: 'folder-lost-selected',
    path: `/app.html?library=6${folders}&gone=${encodeURIComponent('[["소설","장편 소설"]]')}`,
    ready: '폴더를 찾을 수 없음',
    clicks: [['button', '소설 폴더를 찾을 수 없음']],
    until: '이름을 바꾸거나 옮겼다면',
    width: 960,
    height: 1100,
  },
  {
    name: 'folder-found-loose',
    path: `/app.html?library=6${folders}&gone=${encodeURIComponent('[["소설","장편 소설","서고"]]')}&joined&loose=${encodeURIComponent('{"linked":4,"total":6}')}`,
    ready: '폴더를 찾을 수 없음',
    press: '소설 묶음 정보',
    opens: '묶음 정보',
    clicks: [['button', '폴더 다시 찾기']],
    until: '6권 가운데 4권만 파일 이름으로 이었습니다.',
    height: 1100,
  },
  {
    name: 'next-file-page',
    path: '/app.html?book=short&open=7&works&at=999999',
    ready: '100%',
    turn: 'PageDown',
    // 다음 파일의 이름은 카드가 나오기 전에도 화면 읽기 프로그램에 읽히게 들어 있다(#204).
    until: '또는 다음 쪽 키',
  },
  {
    name: 'next-file-scroll',
    path: '/app.html?book=short&open=7&works&at=999999&settings={"reader.mode":"scroll"}',
    ready: '100%',
    until: '다음 파일: 소금바람 연대기 101-200화',
  },
  // 읽기 화면. 본문 글자는 px이라 200%에서도 그대로고 알림과 대화 상자의 글자만 커진다.
  { name: 'reader-page', path: '/app.html?book=short', ready: '0%' },
  {
    name: 'reader-scroll',
    path: '/app.html?book=short&at=5000&settings={"reader.mode":"scroll"}',
    ready: '39%',
  },
  // 단축키 목록. 넓은 창에서는 두 열, 좁거나 글자가 크면 한 열이다.
  {
    name: 'shortcuts',
    path: '/app.html?library=6',
    ready: '모든 책',
    dialog: 'F1',
    // 창보다 긴 화면을 찍으면 창의 크기가 바뀌어 대화 상자의 그림자가 가끔 다르게 그려진다. 글자 200%까지 다 담는다.
    width: 1280,
    height: 1200,
  },
  {
    name: 'shortcuts-small',
    path: '/app.html?book=short',
    ready: '0%',
    dialog: 'F1',
    width: 800,
    height: 600,
  },
  // 키 바꾸기. 바꾼 키와 뺀 키가 하나씩 있다. 뒤의 둘은 새 키를 기다릴 때와 다른 기능의 키를 눌렀을 때다.
  {
    name: 'shortcuts-change',
    path: '/app.html?library=6&settings={"keys.custom":{"bookmark":["Ctrl%2BD"],"mode":[]}}',
    ready: '모든 책',
    dialog: 'F1',
    clicks: [['button', '키 바꾸기']],
    // 창보다 긴 화면을 찍으면 창의 크기가 바뀌어 대화 상자의 그림자가 가끔 다르게 그려진다. 글자 200%까지 다 담는다.
    width: 1280,
    height: 1200,
  },
  {
    name: 'shortcuts-waiting',
    path: '/app.html?library=6',
    ready: '모든 책',
    dialog: 'F1',
    clicks: [
      ['button', '키 바꾸기'],
      ['button', '다음 쪽 키 바꾸기'],
      ['button', '↓ 바꾸기'],
    ],
    until: '그만두려면 Esc를 누르세요.',
  },
  {
    name: 'shortcuts-taken',
    path: '/app.html?library=6',
    ready: '모든 책',
    dialog: 'F1',
    clicks: [
      ['button', '키 바꾸기'],
      ['button', '북마크 추가 키 바꾸기'],
      ['button', '키 더하기'],
    ],
    turn: 'Control+t',
    until: 'Ctrl+T는 목차에서 쓰고 있습니다.',
  },
  // 두 단은 넓은 창에서만 보인다.
  {
    name: 'reader-spread',
    path: '/app.html?book=short&at=5000',
    ready: '39%',
    width: 1600,
    height: 900,
  },
  { name: 'reader-bar', path: '/app.html?book=short', ready: '0%', key: 'Enter' },
  {
    name: 'reader-toc',
    path: '/app.html?book=serial&at=22000',
    ready: '50%',
    key: 'Control+t',
    // 서랍과 시트가 본문을 덮지 않고 비키는 너비다.
    width: 1280,
    height: 720,
  },
  { name: 'reader-indexing', path: '/app.html?book=short&indexing', ready: '0%', key: 'Control+t' },
  // 앞뒤로 옮겨 다닌 뒤라 고른 줄과 본문의 강조가 함께 보인다.
  {
    name: 'reader-search',
    path: '/app.html?book=short&at=5000',
    ready: '39%',
    key: 'Control+f',
    query: '붉은 실',
    result: '개를 찾았습니다.',
    next: 3,
  },
  {
    name: 'reader-search-many',
    path: '/app.html?book=full&indexing',
    ready: '0%',
    key: 'Control+f',
    query: '이',
    result: '결과가 너무 많습니다. 검색어를 더 길게 써 보세요.',
  },
  {
    name: 'reader-search-too-long',
    path: '/app.html?book=short',
    ready: '0%',
    key: 'Control+f',
    query: '달'.repeat(1_001),
    result: '검색어는 1,000자까지 쓸 수 있습니다.',
  },
  {
    name: 'reader-bookmarks',
    path: '/app.html?book=short&at=5000&marks=0,1500,5000,9000',
    ready: '39%',
    key: 'Control+Shift+B',
  },
  // 작은 창에서는 서랍이 본문을 덮는다.
  {
    name: 'reader-names',
    path: '/app.html?book=names',
    ready: '0%',
    key: 'Control+t',
    width: 800,
    height: 600,
  },
  {
    name: 'reader-settings',
    path: '/app.html?book=short',
    ready: '0%',
    key: 'Control+,',
    width: 1280,
    height: 720,
  },
  {
    name: 'reader-settings-small',
    path: '/app.html?book=short',
    ready: '0%',
    key: 'Control+,',
    width: 800,
    height: 600,
  },
  // 이 책에만 적용하는 구역까지 보이게 창을 늘린다.
  {
    name: 'reader-settings-book',
    path: '/app.html?book=short',
    ready: '0%',
    key: 'Control+,',
    width: 1280,
    height: 2020,
  },
  {
    name: 'encoding-band',
    path: '/app.html?book=short&detected=EUC-KR',
    ready: '글자가 깨져 보이나요?',
  },
  {
    name: 'encoding-dialog',
    path: '/app.html?book=short&detected=EUC-KR',
    ready: '글자가 깨져 보이나요?',
    press: '인코딩 바꾸기',
    shows: '어떤 글이 바르게 보이나요?',
  },
  { name: 'reader-guide', path: '/app.html?book=short&guide', ready: '오른쪽 클릭도 됩니다.' },
  {
    name: 'reader-edition',
    path: '/app.html?book=short&book_event={"type":"identity","kind":"new_edition","book":1,"saved_byte":null}',
    ready: '내용이 바뀐 새 판일 수 있습니다.',
  },
  // 읽던 책을 열었다. 포인터를 올려 두어 찍는 동안 사라지지 않게 한다(#225).
  {
    name: 'reader-resumed',
    path: '/app.html?book=short&at=5000&read_days=1',
    ready: '에서 이어 읽습니다',
    hover: true,
  },
  {
    name: 'reader-not-saved',
    path: '/app.html?book=short&book_event={"type":"position_not_saved"}',
    ready: '지금 읽는 곳은 저장되지 않습니다.',
  },
  {
    name: 'reader-font',
    path: '/app.html?book=short&fonts=1&font_bytes=font_invalid&settings={"typo.font":{"user":1}}',
    ready: '마루 부리로 보입니다.',
  },
  { name: 'choose-many', path: '/app.html?book=short&choose=many', ready: '20권 있습니다.' },
  { name: 'choose-book', path: '/app.html?book=short&choose', ready: '어느 책에서 이어 읽을까요?' },
  {
    name: 'files-added',
    path: `/app.html?event=${encodeURIComponent('{"type":"files_added","added":2,"existing":1,"failed":1}')}`,
    ready: '서재에 2권을 넣었습니다.',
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
    ready: '아직 서재에 책이 없습니다',
    press: '폴더 추가',
    shows: '8단계보다 깊은 폴더는 건너뛰었습니다.',
  },
  {
    name: 'file-drag',
    path: `/app.html?event=${encodeURIComponent('{"type":"file_drag","over":true}')}`,
    ready: '놓으면 서재에 넣습니다.',
  },
] as const;

/**
 * 100칸을 넘어 화면 근처의 칸만 그리는 서재(#132). 모양은 library와 같아 스크린샷은 찍지 않고, 글과 초점 표시,
 * 누르는 대상, 처음 배치를 본다.
 */
export const partialLibrary = {
  name: 'library-partial',
  path: '/app.html?library=120&varied',
  ready: '모든 책',
} as const;
export const allScreens = [...screens, partialLibrary] as const;
type Screen = (typeof allScreens)[number];

export const themes = ['light', 'dark', 'sepia'] as const;
export const textScales = [100, 200] as const;

/**
 * Windows 대비 테마의 스크린샷과 axe 검사까지 하는 화면(NF-A11Y-09). 컨트롤과 골랐다는 표시가 종류마다
 * 한 번은 나온다. 나머지 화면도 글과 초점이 보이는지는 contrast.test.ts가 본다.
 */
const contrastScreens: readonly Screen['name'][] = [
  'components',
  'error-dialog',
  'settings',
  'library',
  'library-selected',
  'book-info',
  'work-inside',
  'group-card',
  'group-info',
  'work-info',
  'work-pick',
  'next-file-page',
  'reader-page',
  'reader-bar',
  'reader-toc',
  'reader-search',
  'reader-edition',
  'shortcuts',
  'shortcuts-change',
  'shortcuts-waiting',
  'shortcuts-taken',
  'folder-adding',
  'folder-moved-many',
];

/** 밝은 대비 테마와 어두운 대비 테마. 브라우저가 흉내 내는 시스템 색을 쓴다. */
export const allContrastCases = allScreens.flatMap((screen) =>
  (['light', 'dark'] as const).map((colorScheme) => ({
    screen: screen.name,
    name: `${screen.name}-contrast-${colorScheme}`,
    open: async (page: Page) => {
      await page.emulateMedia({ forcedColors: 'active', colorScheme });
      await openScreen(page, screen, { theme: colorScheme });
    },
  })),
);
export const contrastCases = allContrastCases.filter(({ screen }) =>
  contrastScreens.includes(screen),
);

export const themeCases = screens.flatMap((screen) =>
  themes.flatMap((theme) =>
    textScales.map((scale) => ({
      name: `${screen.name}-${theme}-${scale}`,
      open: (page: Page) => openScreen(page, screen, { theme, scale }),
    })),
  ),
);

export const cases = [...themeCases, ...contrastCases];

/**
 * 부른 글꼴로 다시 배치되고 미끄러지던 패널이 제자리에 설 때까지 기다린다. 그 전에 누르거나 쓰면 스크롤이
 * 그때그때 다르다(#188). 누르려는 단추가 움직이면 Playwright는 다른 자리로 스크롤해 다시 누르고, 스크롤한
 * 뒤에 글이 다시 놓이면 브라우저가 스크롤을 옮긴다.
 */
export async function steady(page: Page): Promise<void> {
  await page.evaluate(async () => {
    do {
      await document.fonts.ready;
      // 화면이 막 바뀌었으면 새 글꼴은 다음에 배치할 때 부른다. 그 배치가 끝난 뒤에 다시 본다.
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    } while (document.fonts.status === 'loading');
  });
  await settled(page);
}

export async function openScreen(
  page: Page,
  screen: Screen,
  { theme, scale = 100 }: { theme?: (typeof themes)[number]; scale?: number } = {},
): Promise<void> {
  if ('height' in screen) {
    const width = 'width' in screen ? screen.width : 960;
    await page.setViewportSize({ width, height: screen.height });
  }
  const join = screen.path.includes('?') ? '&' : '?';
  await page.goto(theme ? `${screen.path}${join}theme=${theme}` : screen.path);
  await expect(page.getByText(screen.ready)).toBeVisible();
  if ('hover' in screen) await page.getByText(screen.ready).hover();
  await steady(page);
  if ('key' in screen) {
    await page.keyboard.press(screen.key);
    await expect(page.getByRole('toolbar', { includeHidden: true })).toBeVisible();
    await steady(page);
  }
  if ('dialog' in screen) {
    await page.keyboard.press(screen.dialog);
    await expect(page.getByRole('dialog')).toBeVisible();
  }
  if ('query' in screen) {
    await page.getByRole('textbox', { name: '찾을 말' }).fill(screen.query);
    await page.keyboard.press('Enter');
    await expect(page.getByText(screen.result)).toBeVisible();
    for (let i = 0; 'next' in screen && i < screen.next; i += 1) await page.keyboard.press('F3');
  }
  if ('press' in screen) {
    await page.getByRole('button', { name: screen.press, exact: true }).click();
    await expect(
      'shows' in screen
        ? page.getByText(screen.shows)
        : page.getByRole('heading', { name: 'opens' in screen ? screen.opens : '보기 설정' }),
    ).toBeVisible();
    await steady(page);
  }
  if ('then' in screen) {
    await page.getByRole('button', { name: screen.then, exact: true }).click();
    await expect(page.getByText(screen.result)).toBeVisible();
    // 시트의 글자가 커지면 다른 줄이 마우스 아래로 온다.
    if (screen.name === 'settings-fonts') await page.mouse.move(0, 0);
    await steady(page);
  }
  if ('clicks' in screen) {
    for (const [role, name] of screen.clicks) {
      await page.getByRole(role, { name, exact: true }).click();
      await steady(page);
    }
  }
  if ('turn' in screen) await page.keyboard.press(screen.turn);
  if ('until' in screen) await expect(page.getByText(screen.until)).toBeVisible();
  // UI 글자는 rem이라 루트 글자 크기를 바꾸면 글자만 커진다(docs/DESIGN.md 4.3절).
  await page.evaluate((percent) => {
    document.documentElement.style.fontSize = `${percent}%`;
  }, scale);
  await steady(page);
}

/**
 * 화면을 처음부터 다시 배치한다. 고르기 상자의 글자는 처음 배치한 자리와 다시 배치한 자리가 1px 다르고,
 * 찍는 동안 다시 배치되는지는 그때그때 달랐다(#99, macOS에서 재현). 초점과 창 크기는 그대로다.
 */
export async function layOutAgain(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const painted = () =>
      new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const { style } = document.documentElement;
    const size = style.fontSize;
    style.fontSize = '150%';
    await painted();
    style.fontSize = size;
    await painted();
  });
}

/** 미끄러져 들어오는 막대와 서랍이 제자리에 설 때까지 기다린다. 끝없이 도는 것은 기다리지 않는다. */
export const settled = (page: Page) =>
  page.evaluate(async () => {
    for (;;) {
      // Svelte는 0ms 애니메이션이 끝난 뒤에 미끄러지는 애니메이션을 만든다. 다음 프레임에 다시 본다(#76).
      await new Promise((done) => requestAnimationFrame(done));
      const moving = document
        .getAnimations()
        .filter(
          (each) =>
            each.playState !== 'finished' && each.effect?.getComputedTiming().endTime !== Infinity,
        );
      if (moving.length === 0) return;
      await Promise.allSettled(moving.map((each) => each.finished));
    }
  });

/** 서재가 뜨고 책 목록도 올 때까지 기다린다. 위에 대화 상자가 떠 있어도 된다. */
export async function libraryShown(page: Page): Promise<void> {
  await expect(page.locator('h1').filter({ hasText: /^서재$/ })).toBeVisible();
  await expect(page.getByText('서재를 불러오는 중입니다.')).toHaveCount(0);
}

/** `<이름>_ms=go`인 답을 앱이 기다리는지 본다. */
export const waitsFor = (page: Page, name: string) =>
  expect(page.locator('html')).toHaveAttribute('data-held', new RegExp(`\\b${name}\\b`));

/** `<이름>_ms=go`로 붙잡은 답을 보내고, 앱이 화면에 옮길 틈을 준다. */
export async function answer(page: Page, name: string): Promise<void> {
  await waitsFor(page, name);
  await page.evaluate(async (detail) => {
    dispatchEvent(new CustomEvent('go', { detail }));
    for (let i = 0; i < 2; i += 1) await new Promise(requestAnimationFrame);
  }, name);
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
