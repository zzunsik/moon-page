// ipc-types-check.mjs 자체 테스트. 임시 git 저장소에서 판정한다.
// 실행: node --test scripts/ipc-types-check.test.mjs

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./ipc-types-check.mjs', import.meta.url));
const root = mkdtempSync(join(tmpdir(), 'ipc-types-check-'));
after(() => rmSync(root, { recursive: true, force: true }));

let repo;
const git = (...args) => execFileSync('git', args, { cwd: repo });
const write = (name, body) => writeFileSync(join(repo, 'src/lib/ipc/types', name), body);
const check = () => spawnSync(process.execPath, [script], { cwd: repo, encoding: 'utf8' });

beforeEach(() => {
  repo = mkdtempSync(join(root, 'repo-'));
  git('init', '-q');
  mkdirSync(join(repo, 'src/lib/ipc/types'), { recursive: true });
  write('A.ts', 'export type A = string;\n');
  git('add', '.');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'init');
});

test('커밋한 타입과 같으면 통과한다', () => {
  assert.equal(check().status, 0);
});

test('바뀐 타입을 커밋하지 않으면 실패한다', () => {
  write('A.ts', 'export type A = number;\n');
  const { status, stdout } = check();
  assert.equal(status, 1);
  assert.match(stdout, /\+export type A = number;/);
});

test('git에 없는 새 타입이 있으면 실패하고 파일 이름을 알린다', () => {
  write('B.ts', 'export type B = string;\n');
  const { status, stderr } = check();
  assert.equal(status, 1);
  assert.match(stderr, /src\/lib\/ipc\/types\/B\.ts/);
});
