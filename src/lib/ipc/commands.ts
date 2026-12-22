import { invoke, type Channel } from '@tauri-apps/api/core';
import type { AppEvent } from './types/AppEvent';
import type { AppInfo } from './types/AppInfo';
import type { ProblemReport } from './types/ProblemReport';
import type { UiErrorCode } from './types/UiErrorCode';

// `@tauri-apps/api/core`는 이 파일에서만 가져온다(ESLint가 막는다). 채널은 channels.ts가 쓴다.
export { Channel } from '@tauri-apps/api/core';

/** 앱과 웹뷰 버전, 라이선스 고지 유무를 받는다. */
export function appInfo(): Promise<AppInfo> {
  return invoke<AppInfo>('app_info');
}

/** 앱이 보내는 알림을 받기 시작한다. 시작할 때 한 번 부른다. */
export function appSubscribe(events: Channel<AppEvent>): Promise<void> {
  return invoke('app_subscribe', { events });
}

/** 문제 보고서를 클립보드에 넣고 새 이슈 쓰기 페이지를 시스템 브라우저로 연다. */
export function appCopyProblemReport(): Promise<ProblemReport> {
  return invoke<ProblemReport>('app_copy_problem_report');
}

/** 웹뷰에서 난 오류의 종류를 로그에 남긴다. 예외 문구에는 본문이 섞일 수 있어 보내지 않는다. */
export function appReportUiError(code: UiErrorCode): Promise<void> {
  return invoke('app_report_ui_error', { code });
}
