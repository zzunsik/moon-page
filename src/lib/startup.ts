import { openChannel } from './ipc/channels';
import { appCloseReady, appReportUiError, appSubscribe, windowShowPage } from './ipc/commands';
import type { AppEvent } from './ipc/types/AppEvent';
import type { UiErrorCode } from './ipc/types/UiErrorCode';
import { positionsSent } from './reader/book.svelte';
import { alerts } from './state/alerts.svelte';
import { files } from './state/files.svelte';
import { library } from './state/library.svelte';
import { releaseNotes } from './state/release-notes.svelte';
import { settings } from './state/settings.svelte';
import { updates } from './state/updates.svelte';
import { view } from './state/view.svelte';
import { setTheme, systemTheme } from './theme/theme';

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

/**
 * 설정을 읽어 고른 테마를 입힌다. 화면을 붙이기 전에 한 번 부르고 기다린다.
 *
 * 그동안은 바탕이 비어 있어 Rust가 창에 칠한 색만 보인다(tokens.css). 읽지 못했거나 0.5초 안에 오지 않으면
 * 저장한 적 없는 설정과 같은 테마다. Rust도 이때 같은 색을 칠한다(window_state.rs의 `WAIT`). 늦게 온 설정은
 * App.svelte가 적용한다.
 */
export async function applySavedTheme(): Promise<void> {
  await Promise.race([settings.load(), new Promise((resolve) => setTimeout(resolve, 500))]);
  setTheme(settings.current ?? systemTheme);
}

/** 화면에 첫 내용이 나오면 Rust에 알려 비켜 둔 웹뷰를 제자리로 옮기게 한다(backdrop.rs의 `show_window`). */
export function tellFirstPaint(): void {
  new PerformanceObserver((entries, observer) => {
    if (entries.getEntriesByName('first-contentful-paint').length === 0) return;
    observer.disconnect();
    // 알리지 못해도 Rust가 잠시 뒤에 옮긴다.
    windowShowPage().catch(() => {});
  }).observe({ type: 'paint', buffered: true });
}

/** 앱이 보내는 알림을 받는다. 화면을 붙인 뒤에 한 번 부른다. */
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
        updates.found(event.version);
        break;
      case 'updated':
        releaseNotes.updated(event.version, event.since);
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
