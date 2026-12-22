import { mockIPC } from '@tauri-apps/api/mocks';
import type { Channel } from '../../../src/lib/ipc/commands';
import { mockAppInfo } from '../../../src/lib/ipc/mock/app';
import { mockProblemReport } from '../../../src/lib/ipc/mock/problem-report';
import { mockUpdateStatus } from '../../../src/lib/ipc/mock/update';
import type { AppEvent } from '../../../src/lib/ipc/types/AppEvent';
import { setThemeFromUrl } from './theme-param';

// 주소로 상태를 고른다.
// ?recovered           지난 실행이 비정상 종료됐다
// ?error=<코드>        오류 대화 상자를 띄운다. 주 단추를 누르면 <html data-ran>에 단추 이름을 적는다
// &background          대화 상자 대신 띠로 띄운다
// &next=<코드>         바로 이어서 다른 오류도 알린다
// &again=sync|microtask  주 단추를 처음 누르면 같은 오류가 곧바로 다시 난다
// ?report=failed|copied_only  문제 보고서 복사의 결과
// ?ask_update          업데이트 확인을 할지 아직 답하지 않았다
// &update_check=<코드>  답한 뒤의 확인이 처음 한 번 그 오류로 실패한다
// &settings_set=<코드>  답을 처음 한 번 저장하지 못한다
// ?update=<버전>       시작할 때 새 버전을 찾았다
// 업데이트에 관한 명령과 인자는 부른 차례대로 <html data-calls>에 적는다
const params = new URLSearchParams(location.search);

const calls: unknown[] = [];
const record = (...call: unknown[]) => {
  calls.push(call);
  document.documentElement.dataset.calls = JSON.stringify(calls);
};
/** 주소에 `이름=<코드>`가 있으면 처음 한 번 그 오류로 실패한다. */
const failOnce = (name: string) => {
  const code = params.get(name);
  params.delete(name);
  if (code) throw { code, retry: code === 'network_unavailable' };
};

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
      return null;
    }
    case 'settings_set':
      record(cmd, (args as { patch: unknown }).patch);
      failOnce(cmd);
      return null;
    case 'app_update_check_now':
      record(cmd);
      failOnce('update_check');
      return mockUpdateStatus;
    case 'app_open_external':
      record(cmd, args);
      return null;
    case 'app_copy_problem_report':
      if (params.get('report') === 'failed') throw { code: 'internal', retry: false };
      return params.get('report') === 'copied_only' ? { page_opened: false } : mockProblemReport;
    default:
      throw new Error(`예상하지 못한 명령: ${cmd}`);
  }
});

// 앱의 진입점을 그대로 쓴다. 목을 먼저 깔아야 하므로 동적으로 가져온다.
await import('../../../src/main');
setThemeFromUrl();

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
  show(code);
  const next = params.get('next');
  if (next) show(next);
}
