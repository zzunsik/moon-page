import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { Channel } from './ipc/commands';
import type { AppEvent } from './ipc/types/AppEvent';
import { listenAppEvents, watchUiErrors } from './startup';
import { alerts } from './state/alerts.svelte';

let calls: [string, unknown][];
let events: Channel<AppEvent> | undefined;

beforeAll(watchUiErrors);

beforeEach(() => {
  calls = [];
  mockIPC((cmd, args) => {
    if (cmd === 'app_subscribe') {
      events = (args as { events: Channel<AppEvent> }).events;
      return null;
    }
    calls.push([cmd, args]);
    throw new Error('로그를 남기지 못함');
  });
});

afterEach(() => {
  for (const alert of [...alerts.dialogs, ...alerts.bands]) alerts.close(alert);
  clearMocks();
});

const titles = () => alerts.dialogs.map(({ title }) => title);

it('잡지 않은 예외를 한 번 알리고 종류만 로그로 보낸다', async () => {
  const error = new Error('달빛이 창가에 앉았다');
  window.dispatchEvent(new ErrorEvent('error', { error, message: error.message }));
  window.dispatchEvent(new ErrorEvent('error', { error, message: error.message }));
  await vi.waitFor(() => expect(calls).not.toEqual([]));

  expect(calls).toEqual([['app_report_ui_error', { code: 'unhandled_error' }]]);
  expect(titles()).toEqual(['예상하지 못한 문제가 생겼습니다.']);
});

it('처리하지 않은 Promise 거절은 오류 코드에 맞는 문구로 알린다', async () => {
  const reason = { code: 'file_locked', retry: true };
  window.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason }));
  await vi.waitFor(() => expect(calls).not.toEqual([]));

  expect(calls).toEqual([['app_report_ui_error', { code: 'unhandled_rejection' }]]);
  expect(titles()).toEqual(['다른 프로그램이 파일을 쓰고 있습니다.']);
});

it('예외 값이 없는 브라우저 경고는 알리지 않는다', () => {
  window.dispatchEvent(new ErrorEvent('error', { message: 'ResizeObserver loop' }));
  expect(titles()).toEqual([]);
});

it('지난 실행이 비정상 종료됐다는 알림을 받으면 띠로 알린다', async () => {
  listenAppEvents();
  await vi.waitFor(() => expect(events).toBeDefined());
  expect(alerts.bands).toEqual([]);

  events!.onmessage({ type: 'recovered_from_crash' });
  expect(alerts.bands).toEqual([
    { id: 'recovered', title: '지난번에 앱이 예기치 않게 종료되었습니다.', primary: 'report' },
  ]);
});
