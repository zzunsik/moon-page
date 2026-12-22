#!/usr/bin/env node
// Rust 시험이 만든 IPC 타입(src/lib/ipc/types/)이 git에 있는 것과 같은지 본다(#22).
// Rust 시험이 파일을 쓰므로 그 뒤에 돌린다. 스테이징한 내용은 커밋할 것으로 보고 통과시킨다.
//
// 사용: node scripts/ipc-types-check.mjs
// 종료 코드: 0 통과, 1 바뀌었거나 git에 없는 파일이 있음, 2 git 오류.

import { spawnSync } from 'node:child_process';

const TYPES_DIR = 'src/lib/ipc/types/';

function git(args, stdio) {
  const result = spawnSync('git', args, { encoding: 'utf8', stdio });
  if (result.error || result.status > 1) {
    console.error(`git ${args[0]} 실행에 실패했습니다.`);
    process.exit(2);
  }
  return result;
}

const changed = git(['diff', '--exit-code', '--', TYPES_DIR], 'inherit').status === 1;
// git diff는 git에 없는 새 파일을 보지 않는다.
const untracked = git(
  ['ls-files', '--others', '--exclude-standard', '--', TYPES_DIR],
  'pipe',
).stdout.trim();

if (untracked) console.error(`git에 없는 생성 타입:\n${untracked}`);
if (changed || untracked) {
  console.error(`IPC 타입이 바뀌었습니다. ${TYPES_DIR}의 생성 파일을 함께 커밋하세요.`);
  process.exit(1);
}
