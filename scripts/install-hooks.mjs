#!/usr/bin/env node
// npm install/ci의 prepare 단계에서 git 훅 폴더를 저장소의 .githooks로 맞춘다(#4).
// core.hooksPath는 저장소 공통 설정이라 모든 워크트리에 적용된다. git 저장소가 아니면 아무것도 하지 않는다.

import { execFileSync } from 'node:child_process';

const git = (args) =>
  execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

try {
  git(['rev-parse', '--git-dir']);
} catch {
  console.log('git 저장소가 아니라 훅을 설정하지 않습니다.');
  process.exit(0);
}
let current;
try {
  current = git(['config', '--get', 'core.hooksPath']);
} catch {
  current = ''; // 설정이 없으면 git이 종료 코드 1을 낸다
}
if (current !== '.githooks') {
  git(['config', 'core.hooksPath', '.githooks']);
  console.log(`git 훅 폴더를 .githooks로 맞췄습니다(이전 값: ${current || '없음'}).`);
}
