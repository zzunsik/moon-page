import { mockIPC } from '@tauri-apps/api/mocks';
import { mockAppInfo } from '../../../src/lib/ipc/mock/app';
import { setThemeFromUrl } from './theme-param';

mockIPC((cmd) => {
  if (cmd === 'app_info') {
    return mockAppInfo;
  }
  throw new Error(`예상하지 못한 명령: ${cmd}`);
});

// 앱의 진입점을 그대로 쓴다. 목을 먼저 깔아야 하므로 동적으로 가져온다.
await import('../../../src/main');
setThemeFromUrl();
