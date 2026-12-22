import { invoke, type Channel } from '@tauri-apps/api/core';
import type { AppEvent } from './types/AppEvent';
import type { AppInfo } from './types/AppInfo';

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
