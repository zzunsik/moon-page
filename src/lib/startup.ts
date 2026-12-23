import { openChannel } from './ipc/channels';
import { appCloseReady, appReportUiError, appSubscribe } from './ipc/commands';
import type { AppEvent } from './ipc/types/AppEvent';
import type { UiErrorCode } from './ipc/types/UiErrorCode';
import { positionsSent } from './reader/book.svelte';
import { alerts } from './state/alerts.svelte';
import { files } from './state/files.svelte';
import { library } from './state/library.svelte';
import { settings } from './state/settings.svelte';
import { updates } from './state/updates.svelte';
import { view } from './state/view.svelte';

/** 어디서도 잡지 않은 예외를 알리고 종류만 로그에 남긴다. 시작할 때 한 번 부른다. */
export function watchUiErrors(): void {
  const tell = (code: UiErrorCode, reason: unknown) => {
    // 같은 오류가 되풀이되면 로그가 그것으로 차므로 새로 알릴 때만 남긴다.
    // 남기지 못한 것까지 알리면 이 함수가 다시 불려 끝나지 않는다.
    if (alerts.show(reason)) appReportUiError(code).catch(() => {});
  };
  window.addEventListener('error', ({ error }) => {
    // 예외 값이 없는 것은 "ResizeObserver loop …"처럼 브라우저가 알리는 경고다.
    if (error) tell('unhandled_error', error);
  });
  window.addEventListener('unhandledrejection', ({ reason }) => {
    tell('unhandled_rejection', reason);
  });
}

/** 앱이 보내는 알림을 받는다. 시작할 때 한 번 부른다. */
export function listenAppEvents(): void {
  const { channel } = openChannel<AppEvent>((event) => {
    switch (event.type) {
      case 'recovered_from_crash':
        alerts.showRecovered();
        break;
      case 'ask_update_check':
        updates.asking = true;
        break;
      case 'update_available':
        updates.available = event.version;
        break;
      case 'open_requested':
        view.openBook(event.book);
        break;
      case 'files_added':
        files.added = event;
        // 읽는 중이면 서재로 돌아올 때 받는다.
        if (view.current.name === 'library') void library.load();
        break;
      case 'open_failed':
        files.fail(event.error);
        break;
      case 'file_drag':
        files.dragging = event.over;
        break;
      case 'close_requested':
        view.flush();
        // 답하지 못해도 Rust가 잠시 뒤에 닫는다.
        void Promise.all([positionsSent(), settings.sent()])
          .then(appCloseReady)
          .catch(() => {});
        break;
    }
  });
  void appSubscribe(channel);
}
