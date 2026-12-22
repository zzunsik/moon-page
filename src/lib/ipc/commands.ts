import { invoke } from '@tauri-apps/api/core';
import type { AppInfo } from './types/AppInfo';

// `@tauri-apps/api/core`는 이 파일에서만 가져온다(ESLint가 막는다). 채널은 channels.ts가 쓴다.
export { Channel } from '@tauri-apps/api/core';

/** 앱과 웹뷰 버전, 라이선스 고지 유무를 받는다. */
export function appInfo(): Promise<AppInfo> {
  return invoke<AppInfo>('app_info');
}
