// 실제 입력 시험이 정리하다 하나가 실패해도 나머지를 마저 되돌리고 끝나는지 본다(#66). 입력용 PowerShell이 남으면
// windows-input이 시간 제한까지 멈추고, 실패한 까닭도 로그에 남지 않는다.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { cleanUp } from '../tests/smoke/clean-up.mjs';

const fake = new URL('../tests/smoke/fake.mjs', import.meta.url);
// 흉내에서 읽은 해상도와 입력 언어는 0이다. 시험이 바꾼 값과 달라 되돌린 것을 알아볼 수 있다.
const resolution = 'Resize(0, undefined)';
const language = 'Set-WinUserLanguageList 0 -Force';

for (const [file, failure, message, restored] of [
  ['input', 'close', '닫은 뒤에도 프로세스가 남았다', resolution],
  ['input', 'input', '입력을 닫지 못했다', resolution],
  ['ime', 'close', '닫은 뒤에도 프로세스가 남았다', language],
  ['ime', 'input', '입력을 닫지 못했다', language],
  ['session', 'close', '닫은 뒤에도 프로세스가 남았다', resolution],
  ['session', 'input', '입력을 닫지 못했다', resolution],
  ['session', 'scale', 'Windows 설정을 바꾸지 못했습니다(1): Scale(0)', resolution],
]) {
  test(`${file}: ${failure}의 정리가 실패해도 나머지를 되돌리고 까닭을 남긴다`, () => {
    const path = fileURLToPath(new URL(`../tests/smoke/${file}.test.mjs`, import.meta.url));
    const env = { ...process.env, FAKE_FAILURE: `button,${failure}` };
    delete env.NODE_TEST_CONTEXT; // 있으면 안쪽 시험이 결과를 글로 찍지 않는다
    const { status, signal, stdout, stderr } = spawnSync(
      process.execPath,
      ['--import', fake.href, path],
      { env, encoding: 'utf8', timeout: 15_000 },
    );
    const count = (part) => stdout.split(`[흉내] ${part}`).length - 1;
    assert.ok(count('앱을 띄움') > 0, stdout);
    assert.equal(count('앱을 닫음'), count('앱을 띄움'), `닫지 않은 앱이 있다:\n${stdout}`);
    assert.equal(count('입력을 띄움'), 1, stdout);
    assert.equal(count('입력을 닫음'), 1, `입력용 PowerShell이 남았다:\n${stdout}`);
    assert.equal(count('폴더를 지움'), count('폴더를 만듦'), `지우지 않은 폴더가 있다:\n${stdout}`);
    assert.equal(count(restored), 1, `되돌리지 않은 설정이 있다:\n${stdout}`);
    assert.deepEqual([status, signal], [1, null], `스스로 끝나지 않았다:\n${stdout}`);
    assert.ok(stdout.includes('흉내: 첫 단추가 없다'), `처음 난 오류가 없다:\n${stdout}`);
    assert.ok(stderr.includes(message), `정리하다 난 오류가 없다:\n${stdout}${stderr}`);
  });
}

test('정리만 실패해도 나머지를 모두 한 뒤 첫 오류를 던진다', async (t) => {
  t.mock.method(console, 'error', () => {});
  const done = [];
  const step = (name, error) => async () => {
    done.push(name);
    if (error) throw error;
  };
  const first = new Error('첫 오류');
  const steps = [step('앱', first), step('입력', new Error('둘째 오류')), step('해상도')];
  await assert.rejects(cleanUp(...steps), (error) => error === first);
  assert.deepEqual(done, ['앱', '입력', '해상도']);
});
