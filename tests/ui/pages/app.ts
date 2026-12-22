import { mockIPC } from '@tauri-apps/api/mocks';
import type { Channel, SettingsPatch } from '../../../src/lib/ipc/commands';
import { mockAppInfo } from '../../../src/lib/ipc/mock/app';
import {
  manyBooks,
  mockAddFolder,
  mockLibrary,
  mockRelocate,
  mockRemove,
  mockUpdateMeta,
} from '../../../src/lib/ipc/mock/library';
import { mockOpenResult } from '../../../src/lib/ipc/mock/reader';
import { mockProblemReport } from '../../../src/lib/ipc/mock/problem-report';
import { mockSettings } from '../../../src/lib/ipc/mock/settings';
import { mockUpdateStatus } from '../../../src/lib/ipc/mock/update';
import type { AppEvent } from '../../../src/lib/ipc/types/AppEvent';
import type { FolderProgress } from '../../../src/lib/ipc/types/FolderProgress';
import type { LibrarySort } from '../../../src/lib/ipc/types/LibrarySort';
import type { Settings } from '../../../src/lib/ipc/types/Settings';
import { themeFromUrl } from './theme-param';

// 주소로 상태를 고른다.
// ?recovered           지난 실행이 비정상 종료됐다
// ?error=<코드>        오류 대화 상자를 띄운다. 주 단추를 누르면 <html data-ran>에 단추 이름을 적는다
// &background          대화 상자 대신 띠로 띄운다
// &later              바로 띄우지 않고, 시험이 창에 show-error 이벤트를 보내면 띄운다
// &next=<코드>         바로 이어서 다른 오류도 알린다
// &again=sync|microtask  주 단추를 처음 누르면 같은 오류가 곧바로 다시 난다
// ?report=failed|copied_only  문제 보고서 복사의 결과
// ?settings={…}        저장돼 있던 설정(JSON). 적지 않은 키는 기본값이다
// ?pairs               OS를 따르고, 밝을 때 ?theme=의 테마를, 어두울 때 사용자 색을 쓴다
// ?settings_get=<코드>, ?settings_set=<코드>  그 명령이 실패한다
// ?ask_update          업데이트 확인을 할지 아직 답하지 않았다
// &update_check=<코드>  답한 뒤의 확인이 처음 한 번 그 오류로 실패한다
// &settings_set_once=<코드>  답을 처음 한 번 저장하지 못한다
// ?update=<버전>       시작할 때 새 버전을 찾았다
// ?library=<권 수>     서재에 책이 있다. 적지 않으면 빈 서재다
// &missing             이어 읽을 책의 파일이 없다
// &library_list=<코드>, &library_relocate=<코드>  그 명령이 처음 한 번 실패한다
// 책을 열거나 서재를 바꾼 것도 아래처럼 적는다
// 업데이트에 관한 명령과 인자는 부른 차례대로 <html data-calls>에 적는다
// ?event={…}           시작할 때 온 AppEvent(JSON). 뒤에 올 것은 시험이 창에 app-event 이벤트로 보낸다
// ?pick=<코드>         파일 열기 대화상자가 그 오류로 끝난다
// ?folder={…}          폴더 추가에서 고른 폴더(MockFolder의 JSON). 적지 않으면 빈 폴더다
// &folder_waits=<번째>  그 번째 진행 알림부터, 시험이 창에 folder-go를 보내거나 취소할 때까지 멈춘다
// &folder_breaks=<코드>  첫 진행 알림 뒤에 그 오류로 끝난다
// &library_add_folder=<코드>  폴더를 고르다가 처음 한 번 그 오류로 끝난다
// ?reader_open=<코드>  책을 처음 한 번 그 오류로 열지 못한다
// ?choose              어느 책인지 후보를 묻는다
// 업데이트와 파일 열기에 관한 명령과 인자는 부른 차례대로 <html data-calls>에 적는다
const params = new URLSearchParams(location.search);

let stored: Settings = {
  ...mockSettings,
  ...themeFromUrl(),
  ...JSON.parse(params.get('settings') ?? '{}'),
};
if (params.has('pairs')) {
  stored = {
    ...stored,
    'theme.follow_os': true,
    'theme.light_pair': stored['theme.name'],
    'theme.dark_pair': 'custom',
  };
}

function failIfAsked(command: string) {
  const code = params.get(command);
  if (code) throw { code, retry: false };
}

/** Rust가 `retry: true`로 주는 코드. */
const retryable = ['file_permission', 'file_locked', 'io', 'network_unavailable'];

const calls: unknown[] = [];
const record = (...call: unknown[]) => {
  calls.push(call);
  document.documentElement.dataset.calls = JSON.stringify(calls);
};
/** 주소에 `이름=<코드>`가 있으면 처음 한 번 그 오류로 실패한다. */
const failOnce = (name: string) => {
  const code = params.get(name);
  params.delete(name);
  if (code) throw { code, retry: retryable.includes(code) };
};

let books = manyBooks(Number(params.get('library')));
if (params.has('missing')) books = books.map((book) => ({ ...book, missing: book.book === 2 }));

let cancelFolder = () => {};
async function addFolder(progress: Channel<FolderProgress>) {
  const waits = Number(params.get('folder_waits') ?? Infinity);
  const walk = mockAddFolder(JSON.parse(params.get('folder') ?? '{}'));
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
  books = manyBooks(books.length + step.value.added);
  return step.value;
}

mockIPC((cmd, args) => {
  switch (cmd) {
    case 'app_info':
      return mockAppInfo;
    case 'app_subscribe': {
      const { events } = args as { events: Channel<AppEvent> };
      if (params.has('recovered')) events.onmessage({ type: 'recovered_from_crash' });
      if (params.has('ask_update')) events.onmessage({ type: 'ask_update_check' });
      const version = params.get('update');
      if (version) events.onmessage({ type: 'update_available', version });
      const send = (event: AppEvent) => {
        // 넣은 책은 서재 목록에도 들어 있다.
        if (event.type === 'files_added') books = manyBooks(books.length + event.added);
        events.onmessage(event);
      };
      const event = params.get('event');
      if (event) send(JSON.parse(event) as AppEvent);
      addEventListener('app-event', (sent) => send((sent as CustomEvent<AppEvent>).detail));
      return null;
    }
    case 'library_pick_files':
      record(cmd);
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
    case 'reader_open': {
      const { book } = args as { book: number };
      record(cmd, book);
      failOnce('reader_open');
      // 연 책은 서재에서 마지막으로 읽은 책이 된다.
      books = books.map((each) =>
        each.book === book ? { ...each, last_opened_at: Date.now() } : each,
      );
      return params.has('choose') ? { type: 'choose', session: 5, candidates: [] } : mockOpenResult;
    }
    case 'reader_choose':
      record(cmd, args);
      return mockOpenResult;
    case 'reader_close':
      record(cmd, args);
      return null;
    case 'app_update_check_now':
      record(cmd);
      failOnce('update_check');
      return mockUpdateStatus;
    case 'app_open_external':
      record(cmd, args);
      return null;
    case 'settings_get':
      failIfAsked(cmd);
      return stored;
    case 'settings_set': {
      const { patch } = args as { patch: SettingsPatch };
      if ('update.enabled' in patch) record(cmd, patch);
      failIfAsked(cmd);
      failOnce('settings_set_once');
      for (const [key, value] of Object.entries(patch)) {
        stored = { ...stored, [key]: value ?? mockSettings[key as keyof Settings] };
      }
      // 저장된 것을 시험이 읽는다.
      document.documentElement.dataset.saved = JSON.stringify(patch);
      return stored;
    }
    case 'library_list':
      failOnce(cmd);
      return mockLibrary(books, (args as { sort: LibrarySort }).sort);
    case 'library_relocate': {
      record(cmd, args);
      failOnce(cmd);
      const { book } = args as { book: number };
      books = mockRelocate(books, book);
      return null;
    }
    case 'library_remove': {
      record(cmd, args);
      const { book } = args as { book: number };
      books = mockRemove(books, book);
      return null;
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
