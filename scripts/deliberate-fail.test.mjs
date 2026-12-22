// #54 확인용. web job이 scripts 테스트 실패를 잡는지 보려고 일부러 실패한다. 머지하지 않는다.
import assert from 'node:assert/strict';
import { test } from 'node:test';

test('일부러 실패한다', () => {
  assert.equal(1, 2);
});
