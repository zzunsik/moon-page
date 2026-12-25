#!/usr/bin/env node
// 빌드한 실제 앱을 띄워 연기 시험(tests/smoke/)을 돌린다(#11).
// 사용: node scripts/smoke.mjs [--no-build]
//   --no-build는 이미 있는 target/debug의 실행 파일을 쓴다(CI는 app-build job이 만든 것을 받아 둔다).
// tauri-driver가 macOS를 지원하지 않아 macOS에서는 건너뛴다: https://v2.tauri.app/develop/tests/webdriver/
// 종료 코드: 0 통과(CI가 아닌 macOS에서 건너뛴 것 포함), 1 실패.

import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const node = (...args) =>
  spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' }).status ?? 1;

function main() {
  if (process.platform === 'darwin') {
    console.error('macOS에서는 실제 앱 연기 시험을 돌릴 수 없습니다. CI가 Windows에서 돌립니다.');
    return process.env.CI ? 1 : 0;
  }
  if (spawnSync('tauri-driver', ['--help'], { stdio: 'ignore' }).error) {
    console.error('tauri-driver가 없습니다. README "준비물"의 명령으로 설치하세요.');
    return 1;
  }
  if (!process.argv.includes('--no-build')) {
    const built = node('node_modules/@tauri-apps/cli/tauri.js', 'build', '--debug', '--no-bundle');
    if (built !== 0) return built;
  }
  // 지난 실행에서 찍은 화면(tests/smoke/launch.mjs의 capture)을 이번 것으로 잘못 보지 않게 비운다.
  rmSync(new URL('../test-results/smoke/', import.meta.url), { recursive: true, force: true });
  // 앱과 드라이버의 포트가 하나뿐이라 파일을 차례로 돌린다.
  const files = [
    'app',
    'scenario',
    'window',
    'wheel',
    'first-paint',
    'accessibility',
    'nvda/nvda',
  ].map((name) => `tests/smoke/${name}.test.mjs`);
  return node('--test', '--test-concurrency=1', ...files);
}

process.exitCode = main();
