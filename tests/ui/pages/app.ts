import { mockIPC } from '@tauri-apps/api/mocks';
import type { Channel, SettingsPatch } from '../../../src/lib/ipc/commands';
import { mockAppInfo } from '../../../src/lib/ipc/mock/app';
import { mockProblemReport } from '../../../src/lib/ipc/mock/problem-report';
import { mockSettings } from '../../../src/lib/ipc/mock/settings';
import type { AppEvent } from '../../../src/lib/ipc/types/AppEvent';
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

mockIPC((cmd, args) => {
  switch (cmd) {
    case 'app_info':
      return mockAppInfo;
    case 'app_subscribe':
      if (params.has('recovered')) {
        const { events } = args as { events: Channel<AppEvent> };
        events.onmessage({ type: 'recovered_from_crash' });
      }
      return null;
    case 'settings_get':
      failIfAsked(cmd);
      return stored;
    case 'settings_set': {
      failIfAsked(cmd);
      const { patch } = args as { patch: SettingsPatch };
      for (const [key, value] of Object.entries(patch)) {
        stored = { ...stored, [key]: value ?? mockSettings[key as keyof Settings] };
      }
      // 저장된 것을 시험이 읽는다.
      document.documentElement.dataset.saved = JSON.stringify(patch);
      return stored;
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
        retry: ['file_permission', 'file_locked', 'io', 'network_unavailable'].includes(code),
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
