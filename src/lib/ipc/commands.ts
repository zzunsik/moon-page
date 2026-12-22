import { invoke, type Channel } from '@tauri-apps/api/core';
import type { AppEvent } from './types/AppEvent';
import type { AppInfo } from './types/AppInfo';
import type { Settings } from './types/Settings';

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

/** 바꿀 설정만 담는다. `null`은 기본값으로 되돌린다. */
export type SettingsPatch = { [Key in keyof Settings]?: Settings[Key] | null };

/** 기본값을 채운 설정 전체를 받는다. 저장소를 열지 못했으면 `db_*` 코드의 `AppError`로 거절된다. */
export function settingsGet(): Promise<Settings> {
  return invoke<Settings>('settings_get');
}

/** 설정을 바꾸고 바뀐 뒤의 전체를 받는다. 하나라도 잘못됐으면 아무것도 바꾸지 않고 거절된다. */
export function settingsSet(patch: SettingsPatch): Promise<Settings> {
  return invoke<Settings>('settings_set', { patch });
}
