// 연기 시험이 준비하다 실패해도 앱과 드라이버를 닫고 끝나는지 본다(#46). 드라이버는 스스로 끝나지 않으므로 닫지
// 않으면 smoke job이 시간 제한까지 멈추고, 실패한 까닭도 로그에 남지 않는다.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const fake = new URL('../tests/smoke/fake.mjs', import.meta.url);

for (const [file, failure, apps, message] of [
  ['accessibility', 'button', 2, '흉내: 첫 단추가 없다'],
  ['nvda/nvda', 'button', 1, '흉내: 첫 단추가 없다'],
  ['nvda/nvda', 'nvda', 1, '흉내: NVDA가 뜨지 않았다'],
]) {
  test(`${file}: ${failure}에서 실패해도 앱을 닫고 까닭을 남긴다`, () => {
    const path = fileURLToPath(new URL(`../tests/smoke/${file}.test.mjs`, import.meta.url));
    const env = { ...process.env, FAKE_FAILURE: failure };
    delete env.NODE_TEST_CONTEXT; // 있으면 안쪽 시험이 결과를 글로 찍지 않는다
    const { status, signal, stdout } = spawnSync(process.execPath, ['--import', fake.href, path], {
      env,
      encoding: 'utf8',
      timeout: 15_000,
    });
    const count = (part) => stdout.split(part).length - 1;
    assert.equal(count('[흉내] 앱을 띄움'), apps, stdout);
    assert.equal(count('[흉내] 앱을 닫음'), apps, `닫지 않은 앱이 있다:\n${stdout}`);
    assert.deepEqual([status, signal], [1, null], `스스로 끝나지 않았다:\n${stdout}`);
    assert.ok(stdout.includes(`Error: ${message}`), `처음 난 오류가 없다:\n${stdout}`);
  });
}
