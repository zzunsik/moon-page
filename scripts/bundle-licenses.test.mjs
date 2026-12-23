// 실행: node --test scripts/bundle-licenses.test.mjs

import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { findProblems } from './bundle-licenses.mjs';

let dir;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'moon-page-licenses-'));
  cpSync(fileURLToPath(new URL('../public', import.meta.url)), dir, { recursive: true });
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'assets/Pretendard-Regular-a1b2.woff2'), '');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test('글꼴과 라이선스가 모두 있으면 문제가 없다', () => {
  assert.deepEqual(findProblems(dir), []);
});

test('라이선스가 빠지거나 전문이 아니면 알린다', () => {
  rmSync(join(dir, 'licenses/MaruBuri-OFL.txt'));
  writeFileSync(join(dir, 'licenses/Pretendard-OFL.txt'), 'SIL OFL 1.1');
  assert.deepEqual(findProblems(dir).sort(), [
    'MaruBuri의 라이선스 전문이 없다: licenses/MaruBuri-OFL.txt',
    'Pretendard의 라이선스 전문이 없다: licenses/Pretendard-OFL.txt',
  ]);
});

test('모르는 글꼴이 들어가거나 글꼴이 빠지면 알린다', () => {
  writeFileSync(join(dir, 'assets/Unknown-Regular.ttf'), '');
  rmSync(join(dir, 'fonts'), { recursive: true });
  assert.deepEqual(findProblems(dir), [
    '글꼴이 들어 있지 않다: MaruBuri',
    '라이선스를 정하지 않은 글꼴이다: Unknown',
  ]);
});

test('빌드한 폴더가 없으면 통과하지 않는다', () => {
  assert.equal(findProblems(join(dir, '없는 폴더')).length, 1);
});
