import { test } from 'node:test';
import assert from 'node:assert/strict';

test('일부러 실패', () => {
  assert.equal(1, 2);
});
