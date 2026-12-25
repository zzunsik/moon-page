// 화면 시험을 Windows의 Edge로 돌린다(#185). WebView2와 엔진이 같고 글꼴 높이도 앱과 같다.
// 실행: npm run test:ui:windows
import { defineConfig } from '@playwright/test';
import base from './playwright.config';

/**
 * Windows에서 다시 볼 까닭이 없는 파일. 여기에 없는 파일은 모두 돈다. 새로 더한 파일도 저절로 돈다.
 * 글꼴 높이, 긴 목록, 키보드 이동, 읽던 자리를 보는 파일은 적지 않는다.
 */
const linuxOnly = [
  'a11y.test.ts', // axe의 규칙
  'contrast.test.ts', // 색
  'csp.test.ts', // CSP에서 쓸 수 있는 방법
  'screens.test.ts', // 화면 목록과 기준 이미지의 이름
  'screenshots.test.ts', // 고정한 Linux 이미지에서만 찍는다
  'theme.test.ts', // 색
];

export default defineConfig({
  ...base,
  projects: [{ name: 'windows', testIgnore: linuxOnly, use: { channel: 'msedge' } }],
});
