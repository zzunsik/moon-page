// ui-port.mjs 자체 테스트.
// 실행: node --test scripts/ui-port.test.mjs

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { uiPort } from './ui-port.mjs';

test('UI_TEST_PORT가 없거나 비어 있으면 4173을 쓴다', () => {
  assert.equal(uiPort({}), 4173);
  assert.equal(uiPort({ UI_TEST_PORT: '' }), 4173);
});

test('UI_TEST_PORT로 준 포트를 쓴다', () => {
  for (const port of [1, 4273, 65535]) {
    assert.equal(uiPort({ UI_TEST_PORT: String(port) }), port);
  }
});

test('포트로 쓸 수 없는 값이면 변수 이름과 받은 값을 알린다', () => {
  for (const value of ['abc', '0', '70000', '65536', '-1', '4173.5', '0x10', '1e3', ' ']) {
    assert.throws(
      () => uiPort({ UI_TEST_PORT: value }),
      (error) => error.message.includes('UI_TEST_PORT') && error.message.includes(`"${value}"`),
      `"${value}"는 오류여야 한다`,
    );
  }
});
