import { mockIPC } from '@tauri-apps/api/mocks';
import type { Channel, SettingsPatch } from '../../../src/lib/ipc/commands';
import { mockAppInfo, mockNotices } from '../../../src/lib/ipc/mock/app';
import { MockFonts } from '../../../src/lib/ipc/mock/fonts';
import {
  mockCheckFolders,
  mockCreateGroup,
  mockDissolveGroup,
  mockFollowWorks,
  mockLostBooks,
  mockPutBack,
  mockPutInGroup,
  mockRegisterFolder,
  mockRenameGroup,
  mockResolveFolders,
  mockTakeOut,
  noGroups,
  type MockGroups,
  type MockTree,
} from '../../../src/lib/ipc/mock/groups';
import {
  manyBooks,
  mockAddFolder,
  mockBookChapter,
  mockLibrary,
  mockRelocate,
  mockRemove,
  mockUpdateMeta,
  variedBooks,
  type MockFolder,
} from '../../../src/lib/ipc/mock/library';
import {
  finishedCandidates,
  manyCandidates,
  mockCandidates,
  MockReader,
} from '../../../src/lib/ipc/mock/reader';
import { mockProblemReport } from '../../../src/lib/ipc/mock/problem-report';
import {
  mockAddToWork,
  mockCreateWork,
  mockDissolveWork,
  mockNextFile,
  mockReadVolume,
  mockRemoveVolume,
  mockReorderWork,
  mockSeries,
  mockSeriesWork,
  type MockWork,
} from '../../../src/lib/ipc/mock/works';
import { mockSaveSettings, mockSettings } from '../../../src/lib/ipc/mock/settings';
import { mockUpdateStatus } from '../../../src/lib/ipc/mock/update';
import type { AppEvent } from '../../../src/lib/ipc/types/AppEvent';
import type { BookEvent } from '../../../src/lib/ipc/types/BookEvent';
import type { Direction } from '../../../src/lib/ipc/types/Direction';
import type { SearchEvent } from '../../../src/lib/ipc/types/SearchEvent';
import type { SeekTo } from '../../../src/lib/ipc/types/SeekTo';
import type { FolderAnswer } from '../../../src/lib/ipc/types/FolderAnswer';
import type { FolderProgress } from '../../../src/lib/ipc/types/FolderProgress';
import type { LooseBooks } from '../../../src/lib/ipc/types/LooseBooks';
import type { MovedFolder } from '../../../src/lib/ipc/types/MovedFolder';
import type { LibrarySort } from '../../../src/lib/ipc/types/LibrarySort';
import type { Settings } from '../../../src/lib/ipc/types/Settings';
import type { ViewPos } from '../../../src/lib/ipc/types/ViewPos';
import { themeFromUrl } from './theme-param';

// 주소로 상태를 고른다. 이름이 `_ms`로 끝나는 것에 밀리초 대신 `go`를 적으면, 시험이 screens.ts의 `answer`로 보낼
// 때까지 답을 붙잡는다. 답보다 먼저 끝나야 하는 조작을 볼 때 쓴다. 붙잡은 답의 이름은 <html data-held>에 있다.
// ?recovered           지난 실행이 비정상 종료됐다
// ?error=<코드>        오류 대화 상자를 띄운다. 주 단추를 누르면 <html data-ran>에 단추 이름을 적는다
// &background          대화 상자 대신 띠로 띄운다
// &later              바로 띄우지 않고, 시험이 창에 show-error 이벤트를 보내면 띄운다
// &next=<코드>         바로 이어서 다른 오류도 알린다
// &again=sync|microtask  주 단추를 처음 누르면 같은 오류가 곧바로 다시 난다
// ?report=failed|copied_only  문제 보고서 복사의 결과
// ?settings={…}        저장돼 있던 설정(JSON). 적지 않은 키는 기본값이다
// &settings_ms=<밀리초>  설정을 늦게 저장한다
// &saves_wait          시험이 창에 saves-go 이벤트를 보낼 때까지 설정을 저장하지 않는다
// &settings_waits      시험이 창에 settings-go 이벤트를 보낼 때까지 설정을 주지 않는다. 기다리면 <html data-settings-waits>가 있다
// ?fonts=<개수>        불러온 글꼴. 첫 글꼴의 파일은 Pretendard 굵게다
// &font_import=<코드>  글꼴을 고르다가 처음 한 번 그 오류로 끝난다
// &font_bytes=<코드>   글꼴 파일을 처음 한 번 그 오류로 주지 못한다
// &font_garbage       웹뷰가 받지 않는 글꼴 파일을 준다
// &font_ms=<밀리초>    글꼴 파일을 늦게 준다
// ?pairs               OS를 따르고, 밝을 때 ?theme=의 테마를, 어두울 때 사용자 색을 쓴다
// ?settings_get=<코드>, ?settings_set=<코드>  그 명령이 실패한다
// ?ask_update          업데이트 확인을 할지 아직 답하지 않았다
// &update_check=<코드>  답한 뒤의 확인이 처음 한 번 그 오류로 실패한다
// &update_ms=<밀리초>   그 확인이 늦게 끝난다
// &settings_set_once=<코드>  답을 처음 한 번 저장하지 못한다
// ?update=<버전>       시작할 때 새 버전을 찾았다
// ?book=<모양>         지어낸 책을 읽기 화면으로 연다. 모양은 mock/reader.ts에 있다
// &at=<바이트>         읽던 위치
// &read_days=<날 수>   그만큼 전의 밤 11:42에 읽은 책이다. &read_minutes=<분>이면 그만큼 전이고, 음수면 앞날이다
// &left_minutes=<분>   읽기 시작한 때와 달리 그만큼 전에 닫았다
// &read_finished       다 읽은 책이다
// &marks=<바이트,…>   여는 책에 미리 넣어 둔 북마크
// &mark_ms=<밀리초>    북마크 명령이 늦게 끝난다
// &bookmark_add=<코드>, &bookmark_list=<코드>, &bookmark_remove=<코드>  처음 한 번 그 오류로 실패한다
// &choose[=many|finished]  어느 책에서 이어 읽을지 묻는다. many면 후보가 스무 권이고, finished면 다 읽은 책이 있다
// &indexing            index_ready 알림이 올 때까지 장 색인을 만드는 중이다
// &detected=<이름>     인코딩을 이것으로 틀리게 감지했다. 책은 UTF-8이다
// &preview_ms=<밀리초>, &change_ms=<밀리초>  미리보기를 늦게 주고, 인코딩과 줄 잇기를 늦게 바꾼다
// &rewrite_ms=<밀리초>  바꾼 뒤 북마크의 글을 늦게 고친다
// &index_ms=<밀리초>  바꾼 뒤 장 색인을 늦게 끝낸다. &indexing이면 시험이 알릴 때까지 끝나지 않는다
// &index_waits         바꾼 뒤의 장 색인이 시험이 index_ready를 보낼 때까지 끝나지 않는다. 처음의 색인은 끝나 있다
// &change_waits        시험이 창에 change-go 이벤트를 보낼 때까지 인코딩과 줄 잇기를 바꾸지 않는다
// seek-hold 이벤트를 보내면 다음에 옮기는 명령의 답을, seek-go 이벤트를 보낼 때까지 붙잡는다
// &unsplit             색인이 끝나기 전에는 Rust처럼 장을 모르고 나눠, 끝난 뒤와 조각의 경계가 다르다
// &reader_encoding_preview=<코드>, &reader_set_encoding=<코드>, &reader_set_unwrap=<코드>  처음 한 번 실패한다
// &guide               첫 실행 안내를 아직 보지 않았다. 한 번 보이면 같은 창에서 다시 켜도 보이지 않는다
// &unconfirmed        identity 알림이 올 때까지 어느 책의 파일인지 모른다
// &book_event={…}     책을 연 응답보다 먼저 오는 알림(JSON)
// &slow=<밀리초>       조각을 늦게 준다
// &hold                시험이 창에 segment-go 이벤트를 보낼 때까지 조각을 주지 않는다. 한 번에 하나씩 준다
// &open_ms=<밀리초>    책을 늦게 연다
// &choose_ms=<밀리초>, &save_ms=<밀리초>  고른 책을 늦게 열고, 위치를 늦게 저장한다
// &search_waits=<번째>  그 번째 검색 묶음부터, 시험이 창에 search-go를 보낼 때까지 멈춘다
// &search_ms=<밀리초>  검색 묶음마다 그만큼 기다린다
// &search_start=<코드>  처음 한 번 그 오류로 검색하지 못한다
// &search_late         첫 검색 요청이, 시험이 창에 search-arrive를 보낼 때 도착한다
// ?reader_segment=<코드>  그 명령이 실패한다. 시험이 창에 recover 이벤트를 보내면 낫는다
// 책을 열고 닫은 차례와 저장한 위치는 <html data-reads>에, 책마다의 위치와 닫지 않은 세션, 다 읽은 책은
// <html data-shelf>에 적는다. 시험이 창에 book-event 이벤트를 보내면(detail이 BookEvent) 책의 채널로
// 넘긴다
// replace-file 이벤트를 보내면 원본이 다른 내용으로 바뀐 것으로 본다. fail-open 이벤트를 보내면(detail이
// 코드) 다음에 책을 열 때 그 오류로 실패한다
// change-settings 이벤트를 보내면(detail이 바꿀 설정) 시트에서 바꾼 것처럼 적용한다
// ?library=<권 수>     서재에 책이 있다. 적지 않으면 빈 서재다
// &varied              읽는 중인 책과 파일이 없는 책이 많아 격자의 줄마다 높이가 다르다
// &shape=<모양>        서재에서 여는 책의 모양. 적지 않으면 한 쪽짜리다
// &missing             이어 읽을 책의 파일이 없다
// &works               책 7, 8, 9를 묶은 작품도 있다
// &works_missing=<번호>  그 책의 파일이 없다
// &groups=[["이름",[책…]],…]  그 책을 넣은 묶음이 차례대로 있다(JSON). 작품에 든 책이면 작품이 든다
// &folders=[["폴더",[책…],[하위 폴더…]],…]  그 폴더를 추가한 서재다(JSON). 하위 폴더도 같은 모양이다
// &folder_count=<개수>  폴더 하나에 하위 폴더가 그만큼 있고 책을 고루 나눠 넣었다
// &moved=[["폴더","새 이름","옮겨진 곳"],…]  그 폴더의 이름이 바뀌었다(JSON). 옮겨진 곳을 적으면 그 안으로 옮겨졌다
// &gone=[…]           같은 모양이고, 앱이 새 자리를 알아내지 못한다. 폴더 다시 찾기로 고르면 안다
// &loose={…}          폴더 다시 찾기에서 고른 폴더의 파일이 전과 다르다(LooseBooks의 JSON)
// &joined             바뀐 폴더의 새 자리가 이미 서재에 있는 폴더다
// 시험이 창에 move-folder 이벤트를 보내면(detail이 ["폴더","새 이름","옮겨진 곳"]) 그때 바뀐다
// &check_ms=<밀리초>   바뀐 폴더를 늦게 찾는다. 찾은 횟수는 <html data-checks>에 적는다
// &resolve_ms=<밀리초>  답을 늦게 적는다
// &late_answer         처음 한 번은 답하는 사이 폴더가 또 바뀌어 서재에 적지 못한다
// &library_check_folders=<코드>, &library_resolve_folders=<코드>, &library_find_folder=<코드>  처음 한 번 실패한다
// &taken=<번호>        그 책을 묶음에서 뺐다
// &group_count=<개수>  책을 고루 나눠 넣은 묶음이 그만큼 있다. 열 권에 한 권은 묶음 밖에 둔다
// &group_ms=<밀리초>   묶음을 바꾸는 명령이 늦게 끝난다
// &group_create=<코드>, &group_put=<코드>, …  그 명령이 처음 한 번 실패한다
// &open=<번호>         ?book=이 있을 때 여는 책. 적지 않으면 1이다
// &work_ms=<밀리초>    작품을 바꾸는 명령이 늦게 끝난다
// &next_ms=<밀리초>    다음 파일을 늦게 알려 준다
// &next_first={…}     다음 파일을 처음 물은 답만 물은 때의 것을 `ms`만큼 늦게 주거나 `code`로 실패한다(JSON)
// &next_late={…}      다음 파일을 몇 번째로 물은 답을, 물은 때의 것으로 몇 밀리초 늦게 줄지(JSON, `{"2":500}`).
//                      go를 적으면 `next_late_2`처럼 차례를 붙인 이름으로 붙잡는다
// &work_reorder=<코드>  그 명령이 처음 한 번 실패한다
// &reader_next_file=<코드>  그 명령이 처음 두 번 실패한다. 책의 끝을 펴고 미리 묻는 것과 끝을 넘겨 묻는 것이다
// &library_waits       시험이 창에 library-go 이벤트를 보낼 때까지 서재를 주지 않는다
// &library_list=<코드>, &library_relocate=<코드>  그 명령이 처음 한 번 실패한다
// &chapter_ms={…}     책마다 읽던 장을 몇 밀리초 늦게 알려 줄지(JSON, `{"2":500}`)
// &library_book_chapter=<코드>  읽던 장을 처음 한 번 알려 주지 못한다
// 읽던 장을 물은 책은 부른 차례대로 <html data-chapters>에 적는다
// ?event={…}           시작할 때 온 AppEvent(JSON). 뒤에 올 것은 시험이 창에 app-event 이벤트로 보낸다
// ?pick=<코드>         파일 열기 대화상자가 그 오류로 끝난다
// &pick_waits         시험이 창에 pick-go 이벤트를 보낼 때까지 파일 열기 대화상자가 떠 있다
// ?folder={…}          폴더 추가에서 고른 폴더(MockFolder의 JSON). 적지 않으면 빈 폴더다
// &folder_waits=<번째>  그 번째 진행 알림부터, 시험이 창에 folder-go를 보내거나 취소할 때까지 멈춘다
// &folder_breaks=<코드>  첫 진행 알림 뒤에 그 오류로 끝난다
// &library_add_folder=<코드>  폴더를 고르다가 처음 한 번 그 오류로 끝난다
// ?reader_open=<코드>, ?reader_choose=<코드>  처음 한 번 그 오류로 열지 못한다
// &window_set_fullscreen=<코드>  전체 화면을 처음 한 번 바꾸지 못한다
// ?info={…}            앱 정보(JSON). 적지 않은 값은 목의 것이다
// &info_waits          시험이 창에 info-go 이벤트를 보낼 때까지 앱 정보 대화 상자에 주지 않는다
// ?app_info=<코드>     앱 정보를 읽지 못한다
// &app_notices=<코드>  고지를 처음 한 번 읽지 못한다
// &notices_waits      시험이 창에 notices-go 이벤트를 보낼 때마다 기다리던 고지를 준다
// ?app_open_data_folder=<코드>, ?app_open_external=<코드>  처음 한 번 그 오류로 열지 못한다
// 첫 화면을 그렸다고 알리면(window_show_page) 그때의 테마를 <html data-page-shown>에 적는다
// 업데이트, 앱 정보, 파일 열기, 전체 화면에 관한 명령과 인자는 부른 차례대로 <html data-calls>에 적는다
const params = new URLSearchParams(location.search);

let stored: Settings = {
  ...mockSettings,
  ...themeFromUrl(),
  ...JSON.parse(params.get('settings') ?? '{}'),
};
const fonts = new MockFonts(Number(params.get('fonts') ?? 0));
const chosenFont = stored['typo.font'];
if (typeof chosenFont === 'object' && !fonts.list.some(({ id }) => id === chosenFont.user)) {
  stored = { ...stored, 'typo.font': 'maru_buri' };
}
if (params.has('pairs')) {
  stored = {
    ...stored,
    'theme.follow_os': true,
    'theme.light_pair': stored['theme.name'],
    'theme.dark_pair': 'custom',
  };
}

/** Rust가 `retry: true`로 주는 코드. */
const retryable = [
  'file_permission',
  'file_locked',
  'io',
  'network_unavailable',
  'data_folder_failed',
];

function failIfAsked(command: string) {
  const code = params.get(command);
  if (code) throw { code, retry: retryable.includes(code) };
}

const calls: unknown[] = [];
const record = (...call: unknown[]) => {
  calls.push(call);
  document.documentElement.dataset.calls = JSON.stringify(calls);
};
interface MockLateNext {
  ms: number;
  code?: string;
}
/** 다음 파일을 물은 횟수. */
let nextAsks = 0;
/** `reader_next_file`이 아직 실패할 횟수. */
let nextFileFails = 2;
/** 주소에 `이름=<코드>`가 있으면 처음 한 번 그 오류로 실패한다. */
const failOnce = (name: string) => {
  const code = params.get(name);
  params.delete(name);
  if (code) throw { code, retry: retryable.includes(code) };
};

const choices =
  { many: manyCandidates, finished: finishedCandidates }[params.get('choose') ?? ''] ??
  mockCandidates;
const reader = new MockReader(params.get('book') ?? params.get('shape') ?? 'lighthouse', {
  at: Number(params.get('at') ?? 0),
  candidates: params.has('choose') ? choices : null,
  unconfirmed: params.has('unconfirmed'),
  indexing: params.has('indexing'),
  unsplit: params.has('unsplit'),
  detected: params.get('detected') ?? undefined,
});
for (const byte of params.get('marks')?.split(',') ?? []) {
  reader.mark(Number(params.get('open') ?? 1), Number(byte));
}
const minutesAgo = (name: string) => Date.now() - Number(params.get(name)) * 60_000;
if (params.has('read_days') || params.has('read_minutes')) {
  const night = new Date();
  night.setDate(night.getDate() - Number(params.get('read_days')));
  night.setHours(23, 42, 0, 0);
  const read = params.has('read_minutes') ? minutesAgo('read_minutes') : night.getTime();
  const left = params.has('left_minutes') ? minutesAgo('left_minutes') : read;
  reader.visits.set(Number(params.get('open') ?? 1), { opened: read, left });
}
if (params.has('read_finished')) reader.finished.add(Number(params.get('open') ?? 1));
let bookEvents: Channel<BookEvent> | undefined;
const recordShelf = () => {
  const shelf = {
    positions: Object.fromEntries(reader.positions),
    sessions: reader.sessions,
    finished: [...reader.finished],
    overrides: Object.fromEntries(reader.overrides),
    bookmarks: Object.fromEntries(
      [...reader.bookmarks].map(([book, marks]) => [book, marks.map(({ byte }) => byte)]),
    ),
  };
  document.documentElement.dataset.shelf = JSON.stringify(shelf);
};
const sendBookEvent = (event: BookEvent) => {
  reader.apply(event);
  recordShelf();
  bookEvents?.onmessage(event);
  if (event.type === 'identity') void rewriteBookmarks();
};
/** 북마크의 글은 답한 뒤에 고치고 알린다. */
const rewriteBookmarks = async () => {
  await wait('rewrite_ms');
  if (reader.rewriteBookmarks()) bookEvents?.onmessage({ type: 'bookmarks_changed' });
};
/** 책을 연 응답보다 먼저 온다. */
const sendEarly = () => {
  const early = params.get('book_event');
  if (early) sendBookEvent(JSON.parse(early) as BookEvent);
};
let held: { name: string; go: (value?: unknown) => void }[] = [];
const showHeld = () =>
  (document.documentElement.dataset.held = held.map(({ name }) => name).join(' '));
/** `time`밀리초 뒤나, `go`면 시험이 보내라고 할 때 끝난다. */
const delay = (name: string, time: string | number) =>
  new Promise((resolve) => {
    if (time !== 'go') return void setTimeout(resolve, Number(time));
    held.push({ name, go: resolve });
    showHeld();
  });
const wait = (name: string) => delay(name, params.get(name) ?? 0);
addEventListener('go', (event) => {
  const { detail } = event as CustomEvent<string>;
  for (const { name, go } of held) if (name === detail) go();
  held = held.filter(({ name }) => name !== detail);
  showHeld();
});
const reads: unknown[] = [];
const recordRead = (...read: unknown[]) => {
  reads.push(read);
  document.documentElement.dataset.reads = JSON.stringify(reads);
  recordShelf();
};
addEventListener('book-event', (event) => {
  sendBookEvent((event as CustomEvent<BookEvent>).detail);
});

let holdSeek = false;
addEventListener('seek-hold', () => {
  holdSeek = true;
});

addEventListener('recover', () => {
  params.delete('reader_segment');
});

addEventListener('replace-file', () => reader.replaceFile());
addEventListener('fail-open', (event) => {
  params.set('reader_open', (event as CustomEvent<string>).detail);
});

const shelve = params.has('varied') ? variedBooks : manyBooks;
let books = shelve(Number(params.get('library')));
/** 시작할 때 온 알림. Rust는 책을 서재에 넣은 뒤에 알리므로 목록에는 처음부터 있다. */
const startEvent = JSON.parse(params.get('event') ?? 'null') as AppEvent | null;
if (startEvent?.type === 'files_added') books = shelve(books.length + startEvent.added);
if (params.has('missing')) books = books.map((book) => ({ ...book, missing: book.book === 2 }));
let works: MockWork[] = [];
if (params.has('works')) {
  const missing = Number(params.get('works_missing'));
  books = [...books, ...mockSeries.map((each) => ({ ...each, missing: each.book === missing }))];
  works = [mockSeriesWork];
}
let shelves: MockGroups = noGroups;
for (const [title, inside] of JSON.parse(params.get('groups') ?? '[]') as [string, number[]][]) {
  shelves = mockCreateGroup(shelves, works, books, title, inside);
}
for (const tree of JSON.parse(params.get('folders') ?? '[]') as MockTree[]) {
  shelves = mockRegisterFolder(shelves, works, books, tree);
}
const folderCount = Number(params.get('folder_count') ?? 0);
if (folderCount > 0) {
  const inside = Array.from({ length: folderCount }, (_, at): MockTree => {
    const own = books.filter((_, i) => i % folderCount === at);
    return [`지어낸 폴더 ${at + 1}`, own.map(({ book }) => book)];
  });
  shelves = mockRegisterFolder(shelves, works, books, ['소설', [], inside]);
}
if (params.has('taken')) {
  shelves = mockTakeOut(shelves, works, books, [Number(params.get('taken'))]);
}
const groupCount = Number(params.get('group_count') ?? 0);
const spread = books.filter((_, i) => i % 10 > 0);
for (let at = 0; at < groupCount; at += 1) {
  const inside = spread.filter((_, i) => i % groupCount === at);
  const numbers = inside.map(({ book }) => book);
  shelves = mockCreateGroup(shelves, works, books, `지어낸 묶음 ${at + 1}`, numbers);
}
type MockMove = [title: string, name: string, into?: string];
let changes = 0;
const move = ([title, name, into]: MockMove): MovedFolder => {
  const { group } = shelves.groups.find((each) => each.folder && each.title === title)!;
  const joined = params.has('joined') && { joined: true };
  return { change: changes++, group, title, name, ...(into !== undefined && { into }), ...joined };
};
const movesOf = (name: string) => (JSON.parse(params.get(name) ?? '[]') as MockMove[]).map(move);
/** 새 자리를 알아낸 폴더와, 알아내지 못한 폴더. 답하면 빠진다. */
let movedFolders = movesOf('moved');
let goneFolders = movesOf('gone');
addEventListener('move-folder', (event) => {
  movedFolders = [...movedFolders, move((event as CustomEvent<MockMove>).detail)];
});
/** 작품에 관한 명령을 받아 적고 하나씩 처리한다. `first`는 새 작품에서 처음 고른 책이다. */
async function changeWorks(cmd: string, args: unknown, change: () => MockWork[], first?: number) {
  record(cmd, args);
  if (params.has('work_ms')) await wait('work_ms');
  failOnce(cmd);
  const before = works;
  works = change();
  shelves = mockFollowWorks(shelves, before, works, first);
}
/** 묶음에 관한 명령을 받아 적고 하나씩 처리한다. */
async function changeGroups(cmd: string, args: unknown, change: () => MockGroups) {
  record(cmd, args);
  if (params.has('group_ms')) await wait('group_ms');
  failOnce(cmd);
  shelves = change();
  return null;
}
for (const { book, progress, last_opened_at: at } of books) {
  // 주소로 바로 연 책은 `read_days`나 `read_minutes`를 줄 때만 전에 읽은 책이다.
  const direct =
    (params.has('open') || params.has('book')) && book === Number(params.get('open') ?? 1);
  if (at !== null && !direct) reader.visits.set(book, { opened: at, left: at });
  if (progress === 1) reader.finished.add(book);
  if (progress) reader.positions.set(book, Math.floor(progress * reader.size));
}
if (params.has('at')) reader.positions.delete(Number(params.get('open')));
/** 읽기 화면에서 연 책. 이 책들의 진행률은 읽던 위치에서 나온다. */
const opened = new Set<number>();
/** 연 책은 서재에서 마지막으로 읽은 책이 된다. */
const readNow = (book: number) => {
  opened.add(book);
  works = mockReadVolume(works, book);
  books = books.map((each) =>
    each.book === book ? { ...each, last_opened_at: Date.now() } : each,
  );
};
/** Rust처럼 다 읽은 책만 1이다. */
const progressOf = (book: number) =>
  reader.finished.has(book) ? 1 : Math.min(0.99, (reader.positions.get(book) ?? 0) / reader.size);
const shelved = () => {
  const lost = mockLostBooks(shelves, [...movedFolders, ...goneFolders]);
  return books.map((each) => ({
    ...each,
    ...(opened.has(each.book) && { progress: progressOf(each.book) }),
    ...(lost.includes(each.book) && { missing: true }),
  }));
};

/** 검색 묶음을 보내기 전에 기다린다. */
const pauseSearch = () => {
  const waits = Number(params.get('search_waits') ?? Infinity);
  let count = 0;
  return async () => {
    count += 1;
    if (params.has('search_ms')) await wait('search_ms');
    if (count < waits) return;
    await new Promise((resolve) => addEventListener('search-go', resolve, { once: true }));
  };
};

let cancelFolder = () => {};
async function addFolder(progress: Channel<FolderProgress>) {
  const waits = Number(params.get('folder_waits') ?? Infinity);
  const folder = JSON.parse(params.get('folder') ?? '{}') as MockFolder;
  const walk = mockAddFolder(folder);
  let step = walk.next();
  for (let count = 0; !step.done; count++) {
    progress.onmessage(step.value);
    failOnce('folder_breaks');
    let cancelled = false;
    if (count >= waits) {
      await new Promise<void>((resolve) => {
        addEventListener('folder-go', () => resolve(), { once: true });
        cancelFolder = () => {
          cancelled = true;
          resolve();
        };
      });
    }
    step = walk.next(cancelled);
  }
  const { added, cancelled } = step.value;
  if (added > 0) books = shelve(books.length + added);
  if (folder.tree && !cancelled) {
    shelves = mockRegisterFolder(shelves, works, books, folder.tree);
  }
  return step.value;
}

mockIPC(async (cmd, args) => {
  switch (cmd) {
    case 'app_info':
      if (params.has('info_waits')) {
        await new Promise((resolve) => addEventListener('info-go', resolve, { once: true }));
      }
      failIfAsked(cmd);
      return { ...mockAppInfo, ...JSON.parse(params.get('info') ?? '{}') };
    case 'app_notices':
      record(cmd);
      // 부르자마자 듣는다. "불러오는 중"이 보이자마자 보낸 이벤트도 놓치지 않는다.
      if (params.has('notices_waits')) {
        await new Promise((resolve) => addEventListener('notices-go', resolve, { once: true }));
      }
      failOnce(cmd);
      return mockNotices;
    case 'app_open_data_folder':
      record(cmd);
      failOnce(cmd);
      return null;
    case 'app_subscribe': {
      const { events } = args as { events: Channel<AppEvent> };
      // Rust가 채널로 보내는 것처럼 부른 쪽의 일이 끝난 뒤에 온다.
      const later = new MessageChannel();
      later.port1.onmessage = () => {
        later.port1.close();
        if (params.has('recovered')) events.onmessage({ type: 'recovered_from_crash' });
        if (params.has('ask_update')) events.onmessage({ type: 'ask_update_check' });
        const version = params.get('update');
        if (version) events.onmessage({ type: 'update_available', version });
        if (startEvent) events.onmessage(startEvent);
      };
      later.port2.postMessage(null);
      addEventListener('app-event', (sent) => {
        const event = (sent as CustomEvent<AppEvent>).detail;
        // 넣은 책은 서재 목록에도 들어 있다.
        if (event.type === 'files_added') books = shelve(books.length + event.added);
        events.onmessage(event);
      });
      return null;
    }
    case 'library_pick_files':
      record(cmd);
      if (params.has('pick_waits')) {
        await new Promise((resolve) => addEventListener('pick-go', resolve, { once: true }));
      }
      failOnce('pick');
      return null;
    case 'library_add_folder':
      record(cmd);
      failOnce(cmd);
      return addFolder((args as { progress: Channel<FolderProgress> }).progress);
    case 'library_cancel_folder':
      record(cmd);
      cancelFolder();
      return null;
    case 'library_check_folders': {
      // 서재를 그릴 때마다 온다. 명령의 차례를 보는 시험에 끼지 않게 따로 센다.
      const root = document.documentElement;
      root.dataset.checks = String(Number(root.dataset.checks ?? 0) + 1);
      const found = mockCheckFolders(shelves, movedFolders, goneFolders);
      if (params.has('check_ms')) await wait('check_ms');
      failOnce(cmd);
      return found;
    }
    case 'library_resolve_folders': {
      record(cmd, args);
      if (params.has('resolve_ms')) await wait('resolve_ms');
      failOnce(cmd);
      const { answers } = args as { answers: FolderAnswer[] };
      if (params.has('late_answer')) {
        params.delete('late_answer');
        return 0;
      }
      shelves = mockResolveFolders(shelves, [...movedFolders, ...goneFolders], answers);
      const left = ({ change }: MovedFolder) => !answers.some((each) => each.change === change);
      movedFolders = movedFolders.filter(left);
      goneFolders = goneFolders.filter(left);
      return answers.length;
    }
    case 'library_find_folder': {
      record(cmd, args);
      failOnce(cmd);
      const { group } = args as { group: number };
      const found = [...movedFolders, ...goneFolders].find((each) => each.group === group);
      const loose = params.get('loose');
      return found
        ? { ...found, ...(loose !== null && { loose: JSON.parse(loose) as LooseBooks }) }
        : null;
    }
    case 'app_update_check_now':
      record(cmd);
      await wait('update_ms');
      failOnce('update_check');
      return mockUpdateStatus;
    case 'app_open_external':
      record(cmd, args);
      failOnce(cmd);
      return null;
    case 'settings_get':
      if (params.has('settings_waits')) {
        document.documentElement.dataset.settingsWaits = '';
        await new Promise((resolve) => addEventListener('settings-go', resolve, { once: true }));
      }
      failIfAsked(cmd);
      return stored;
    case 'settings_set': {
      const { patch } = args as { patch: SettingsPatch };
      if ('update.enabled' in patch) record(cmd, patch);
      if (params.has('saves_wait')) {
        await new Promise((resolve) => addEventListener('saves-go', resolve, { once: true }));
        params.delete('saves_wait');
      }
      failIfAsked(cmd);
      failOnce('settings_set_once');
      if (params.has('settings_ms')) await wait('settings_ms');
      stored = mockSaveSettings(stored, patch, fonts.list);
      // 저장된 것을 시험이 읽는다.
      document.documentElement.dataset.saved = JSON.stringify(patch);
      return stored;
    }
    case 'font_import':
      record(cmd);
      failOnce(cmd);
      return fonts.import();
    case 'font_list':
      return fonts.list;
    case 'font_remove': {
      record(cmd, args);
      const { font } = args as { font: number };
      fonts.remove(font);
      const chosen = stored['typo.font'];
      if (typeof chosen === 'object' && chosen.user === font) {
        stored = { ...stored, 'typo.font': 'maru_buri' };
      }
      return null;
    }
    case 'font_bytes': {
      await wait('font_ms');
      failOnce(cmd);
      if (params.has('font_garbage')) return new TextEncoder().encode('글꼴이 아니다').buffer;
      // CSP가 fetch를 막아 스크립트에 넣어 둔다.
      const file = await import('pretendard/dist/public/static/Pretendard-Bold.otf?inline');
      return Uint8Array.from(atob(file.default.split(',')[1]), (char) => char.charCodeAt(0)).buffer;
    }
    case 'library_list':
      if (params.has('library_waits')) {
        await new Promise((resolve) => addEventListener('library-go', resolve, { once: true }));
      }
      failOnce(cmd);
      return mockLibrary(shelved(), (args as { sort: LibrarySort }).sort, works, shelves);
    case 'library_book_chapter': {
      const { book } = args as { book: number };
      const root = document.documentElement;
      root.dataset.chapters = JSON.stringify([...JSON.parse(root.dataset.chapters ?? '[]'), book]);
      const late = JSON.parse(params.get('chapter_ms') ?? '{}') as Record<number, number | 'go'>;
      await delay('chapter_ms', late[book] ?? 0);
      failOnce(cmd);
      return mockBookChapter(shelved(), book);
    }
    case 'library_relocate': {
      record(cmd, args);
      failOnce(cmd);
      const { book } = args as { book: number };
      books = mockRelocate(books, book);
      return null;
    }
    case 'library_remove': {
      record(cmd, args);
      const { book, deleteHistory } = args as { book: number; deleteHistory: boolean };
      books = mockRemove(books, book);
      const before = works;
      works = mockRemoveVolume(works, book, deleteHistory);
      shelves = mockFollowWorks(shelves, before, works);
      if (deleteHistory) reader.finished.delete(book);
      return null;
    }
    case 'work_create': {
      const { title, books: picked } = args as { title: string; books: number[] };
      await changeWorks(cmd, args, () => mockCreateWork(works, books, title, picked), picked[0]);
      return works.at(-1)!.work;
    }
    case 'work_add': {
      const { work, books: picked } = args as { work: number; books: number[] };
      await changeWorks(cmd, args, () => mockAddToWork(works, books, work, picked));
      return null;
    }
    case 'work_reorder': {
      const { work, books: order } = args as { work: number; books: number[] };
      await changeWorks(cmd, args, () => mockReorderWork(works, books, work, order));
      return null;
    }
    case 'work_dissolve': {
      const { work } = args as { work: number };
      await changeWorks(cmd, args, () => mockDissolveWork(works, work));
      return null;
    }
    case 'group_create': {
      const { title, books: picked } = args as { title: string; books: number[] };
      const change = () => mockCreateGroup(shelves, works, books, title, picked);
      await changeGroups(cmd, args, change);
      return shelves.groups.at(-1)!.group;
    }
    case 'group_put': {
      const { group, books: picked } = args as { group: number; books: number[] };
      return changeGroups(cmd, args, () => mockPutInGroup(shelves, works, books, group, picked));
    }
    case 'group_take_out': {
      const { books: picked } = args as { books: number[] };
      return changeGroups(cmd, args, () => mockTakeOut(shelves, works, books, picked));
    }
    case 'group_put_back': {
      const { books: picked } = args as { books: number[] };
      return changeGroups(cmd, args, () => mockPutBack(shelves, works, books, picked));
    }
    case 'group_rename': {
      const { group, title } = args as { group: number; title: string };
      return changeGroups(cmd, args, () => mockRenameGroup(shelves, group, title));
    }
    case 'group_dissolve': {
      const { group } = args as { group: number };
      return changeGroups(cmd, args, () => mockDissolveGroup(shelves, group));
    }
    case 'reader_next_file':
      if (params.has('next_ms')) await wait('next_ms');
      if (nextFileFails > 0) {
        nextFileFails -= 1;
        failIfAsked(cmd);
      }
      {
        const next = mockNextFile(
          works,
          books,
          reader.bookOf((args as { session: number }).session),
        );
        const first = JSON.parse(params.get('next_first') ?? 'null') as MockLateNext | null;
        params.delete('next_first');
        nextAsks += 1;
        const late = JSON.parse(params.get('next_late') ?? '{}') as Record<number, number | 'go'>;
        if (late[nextAsks]) await delay(`next_late_${nextAsks}`, late[nextAsks]);
        if (first) await new Promise((done) => setTimeout(done, first.ms));
        if (first?.code) throw { code: first.code, retry: retryable.includes(first.code) };
        return next;
      }
    case 'library_update_meta': {
      record(cmd, args);
      const { book, title, author } = args as {
        book: number;
        title: string;
        author: string | null;
      };
      books = mockUpdateMeta(books, book, title, author);
      return null;
    }
    case 'app_copy_problem_report':
      if (params.get('report') === 'failed') throw { code: 'internal', retry: false };
      return params.get('report') === 'copied_only' ? { page_opened: false } : mockProblemReport;
    case 'reader_open': {
      const { book, events, resume } = args as {
        book: number;
        events: Channel<BookEvent>;
        resume?: number | null;
      };
      record(cmd, book);
      if (params.has('open_ms')) await wait('open_ms');
      failOnce(cmd);
      if (shelved().some((each) => each.book === book && each.missing)) {
        throw { code: 'file_not_found', retry: false };
      }
      bookEvents = events;
      const result = reader.open(book, resume);
      recordRead('open', book);
      if (result.type === 'ready') {
        readNow(result.book);
        sendEarly();
      }
      return result;
    }
    case 'reader_choose': {
      const { session, pick } = args as { session: number; pick: number | null };
      record(cmd, args);
      if (params.has('choose_ms')) await wait('choose_ms');
      failOnce(cmd);
      const ready = reader.choose(session, pick);
      readNow(ready.book);
      recordRead('choose', pick);
      sendEarly();
      return ready;
    }
    case 'reader_segment': {
      const { session, from, dir } = args as { session: number; from: number; dir: Direction };
      await wait('slow');
      if (params.has('hold')) {
        await new Promise((resolve) => addEventListener('segment-go', resolve, { once: true }));
      }
      // 원본이 바뀌었으면 오류와 함께 알림도 온다.
      if (params.get(cmd) === 'file_changed') sendBookEvent({ type: 'file_changed' });
      failIfAsked(cmd);
      return reader.segment(session, from, dir);
    }
    case 'reader_seek': {
      const { session, to } = args as { session: number; to: SeekTo };
      // 답은 물은 때의 것이다. 붙잡힌 동안 색인이 끝나도 바뀌지 않는다.
      const at = reader.seek(session, to);
      if (holdSeek) {
        holdSeek = false;
        await new Promise((resolve) => addEventListener('seek-go', resolve, { once: true }));
      }
      return at;
    }
    case 'reader_toc':
      return reader.toc((args as { session: number }).session);
    case 'search_start': {
      const { session, query, order, results } = args as {
        session: number;
        query: string;
        order: number;
        results: Channel<SearchEvent>;
      };
      record(cmd, query);
      failOnce(cmd);
      if (params.has('search_late')) {
        params.delete('search_late');
        await new Promise((resolve) => addEventListener('search-arrive', resolve, { once: true }));
      }
      return reader.search(
        session,
        query,
        order,
        (event) => results.onmessage(event),
        pauseSearch(),
      );
    }
    case 'search_cancel':
      record(cmd, args);
      reader.cancelSearch((args as { search: number }).search);
      return null;
    case 'app_take_reader_guide': {
      const first = params.has('guide') && !sessionStorage.getItem('guide-shown');
      if (first) sessionStorage.setItem('guide-shown', 'true');
      return first;
    }
    case 'reader_save_position': {
      const { session, at } = args as { session: number; at: ViewPos };
      if (params.has('save_ms')) await wait('save_ms');
      const byte = reader.save(session, at);
      recordRead('save', at);
      return byte;
    }
    case 'reader_seen_end': {
      const { session, end, finish } = args as { session: number; end: number; finish: boolean };
      const isLast = reader.seenEnd(session, end, finish);
      recordShelf();
      return isLast;
    }
    case 'reader_places': {
      const { session, segment, bytes } = args as {
        session: number;
        segment: number;
        bytes: number[];
      };
      return reader.places(session, segment, bytes);
    }
    case 'reader_encoding_preview':
      record(cmd);
      await wait('preview_ms');
      failOnce(cmd);
      return reader.previews((args as { session: number }).session);
    case 'reader_set_encoding':
    case 'reader_set_unwrap': {
      const { session, encoding, unwrap } = args as {
        session: number;
        encoding: string;
        unwrap: boolean;
      };
      record(cmd, args);
      if (params.has('change_waits')) {
        await new Promise((resolve) => addEventListener('change-go', resolve, { once: true }));
      }
      await wait('change_ms');
      failOnce(cmd);
      const at =
        cmd === 'reader_set_encoding'
          ? reader.setEncoding(session, encoding)
          : reader.setUnwrap(session, unwrap);
      recordShelf();
      void rewriteBookmarks();
      const toc = reader.toc(session);
      const waits = params.has('indexing') || params.has('index_waits');
      if (toc.type === 'pending' && !waits) {
        const done = () => sendBookEvent({ type: 'index_ready', toc_kind: 'chapters' });
        void wait('index_ms').then(done);
      }
      return at;
    }
    case 'bookmark_add': {
      const { session, at } = args as { session: number; at: ViewPos };
      if (params.has('mark_ms')) await wait('mark_ms');
      failOnce(cmd);
      const added = reader.addBookmark(session, at);
      recordShelf();
      return added;
    }
    case 'bookmark_list':
      failOnce(cmd);
      return reader.listBookmarks((args as { book: number }).book);
    case 'bookmark_remove':
      if (params.has('mark_ms')) await wait('mark_ms');
      failOnce(cmd);
      reader.removeBookmark((args as { bookmark: number }).bookmark);
      recordShelf();
      return null;
    case 'reader_close':
      record(cmd, args);
      reader.close((args as { session: number }).session);
      recordRead('close');
      return null;
    case 'window_set_fullscreen':
      record(cmd, (args as { on: boolean }).on);
      failOnce(cmd);
      return null;
    case 'window_show_page':
      // 테마를 정하기 전에 알리면 빈 문자열이다.
      document.documentElement.dataset.pageShown = document.documentElement.dataset.theme ?? '';
      return null;
    case 'app_close_ready':
      recordRead('close_ready');
      return null;
    default:
      throw new Error(`예상하지 못한 명령: ${cmd}`);
  }
});

// 화면이 뜨자마자 온 이벤트도 놓치지 않게 앱보다 먼저 듣는다.
const asked = params.has('later')
  ? new Promise((resolve) => addEventListener('show-error', resolve, { once: true }))
  : null;

// 앱의 진입점을 그대로 쓴다. 목을 먼저 깔아야 하므로 동적으로 가져온다.
await import('../../../src/main');

const { settings } = await import('../../../src/lib/state/settings.svelte');
addEventListener('change-settings', (event) => {
  settings.preview((event as CustomEvent<Partial<Settings>>).detail);
});

if (params.has('book')) {
  const { view } = await import('../../../src/lib/state/view.svelte');
  view.openBook(Number(params.get('open') ?? 1));
}

const code = params.get('error');
if (code) {
  const { alerts } = await import('../../../src/lib/state/alerts.svelte');
  let again = params.get('again');
  const ran = (name: string) => () => {
    document.documentElement.dataset.ran = name;
    const when = again;
    again = null;
    if (when === 'sync') show(code);
    if (when === 'microtask') queueMicrotask(() => show(code));
  };
  const show = (code: string) =>
    alerts.show(
      {
        code,
        retry: retryable.includes(code),
      },
      {
        on: {
          retry: ran('retry'),
          relocate: ran('relocate'),
          reopen: ran('reopen'),
          open_data_folder: ran('open_data_folder'),
        },
        background: params.has('background'),
      },
    );
  await asked;
  show(code);
  const next = params.get('next');
  if (next) show(next);
}
