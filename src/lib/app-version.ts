import { invoke } from '@tauri-apps/api/core';

/** Rust의 `app_version` 명령을 불러 앱 버전을 받는다. */
export function getAppVersion(): Promise<string> {
  return invoke<string>('app_version');
}
