import { mockIPC } from '@tauri-apps/api/mocks';
import type { Channel } from '../../../src/lib/ipc/commands';
import { mockAppInfo } from '../../../src/lib/ipc/mock/app';
import { mockProblemReport } from '../../../src/lib/ipc/mock/problem-report';
import type { AppEvent } from '../../../src/lib/ipc/types/AppEvent';
import { setThemeFromUrl } from './theme-param';

// 주소로 상태를 고른다.
// ?recovered           지난 실행이 비정상 종료됐다
// ?error=<코드>        오류 대화 상자를 띄운다. 주 단추를 누르면 <html data-ran>에 단추 이름을 적는다
// &background          대화 상자 대신 띠로 띄운다
// &next=<코드>         바로 이어서 다른 오류도 알린다
// &again=sync|microtask  주 단추를 처음 누르면 같은 오류가 곧바로 다시 난다
// ?report=failed|copied_only  문제 보고서 복사의 결과
const params = new URLSearchParams(location.search);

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
