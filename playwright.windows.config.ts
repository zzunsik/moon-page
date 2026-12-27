// 화면 시험을 Windows의 Edge로 돌린다(#185). WebView2와 엔진이 같고 글꼴 높이도 앱과 같다.
// 실행: npm run test:ui:windows
import { defineConfig } from '@playwright/test';
import base from './playwright.config';

/**
 * Windows에서 다시 볼 까닭이 없는 파일. 여기에 없는 파일은 모두 돈다. 새로 더한 파일도 저절로 돈다.
 * 글꼴 높이, 긴 목록, 키보드 이동, 읽던 자리를 보는 파일은 적지 않는다.
 */
const linuxOnly = [
  'a11y.test.ts', // axe의 규칙과 가로 넘침. 글꼴이 앱에 들어 있어 너비는 OS에 따라 거의 달라지지 않는다
  'contrast.test.ts', // 색
  'csp.test.ts', // CSP에서 쓸 수 있는 방법
  'screens.test.ts', // 화면 목록과 기준 이미지의 이름
  'screenshots.test.ts', // 고정한 Linux 이미지에서만 찍는다
  'theme.test.ts', // 색
];

/**
 * Edge에서 만들 수 없는 조건. Edge의 창은 배율 150%에서 안쪽 너비가 늘 짝수 px이라 소수 px이 되지 않는다.
 * 125%에서는 되므로 그대로 보고, 150%는 Linux의 `ui` job이 본다.
 */
const impossible = /화면 배율 150% 너비가 소수 px인 창에서도/;

export default defineConfig({
  ...base,
  projects: [
    { name: 'windows', testIgnore: linuxOnly, grepInvert: impossible, use: { channel: 'msedge' } },
  ],
});
