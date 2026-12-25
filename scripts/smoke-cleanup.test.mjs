// 연기 시험이 준비하다 실패해도 앱과 드라이버를 닫고 끝나는지 본다(#46). 드라이버는 스스로 끝나지 않으므로 닫지
// 않으면 smoke job이 시간 제한까지 멈추고, 실패한 까닭도 로그에 남지 않는다.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readTextSize, setTextSize } from '../tests/smoke/display.mjs';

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

for (const file of ['nvda/nvda', 'wheel']) {
  test(`${file}: 앱을 닫다가 실패해도 폴더를 모두 지우고 까닭을 남긴다`, () => {
    const path = fileURLToPath(new URL(`../tests/smoke/${file}.test.mjs`, import.meta.url));
    const env = { ...process.env, FAKE_FAILURE: 'button,close' };
    delete env.NODE_TEST_CONTEXT;
    const { status, stdout, stderr } = spawnSync(process.execPath, ['--import', fake.href, path], {
      env,
      encoding: 'utf8',
      timeout: 15_000,
    });
    const count = (part) => stdout.split(`[흉내] ${part}`).length - 1;
    assert.ok(count('폴더를 만듦') > 0, stdout);
    assert.equal(count('폴더를 지움'), count('폴더를 만듦'), `지우지 않은 폴더가 있다:\n${stdout}`);
    assert.equal(status, 1, stdout);
    assert.ok(`${stdout}${stderr}`.includes('닫은 뒤에도 프로세스가 남았다'), stderr);
  });
}

// Windows에서는 띄우기 전에 msedgedriver를 내려받으므로 다른 OS에서만 돌린다.
for (const [name, webviewParent, reason] of [
  ['드라이버를 실행하지 못하면', '.', 'tauri-driver를 실행하지 못했습니다'],
  ['WebView2의 폴더를 만들지 못하면', 'missing', 'ENOENT'],
]) {
  test(`${name} 만들던 폴더를 남기지 않는다`, { skip: process.platform === 'win32' }, () => {
    const dir = mkdtempSync(join(tmpdir(), 'smoke-cleanup-'));
    try {
      const launch = new URL('../tests/smoke/launch.mjs', import.meta.url);
      const code = `import { launchApp } from '${launch}'; await launchApp();`;
      const { status, stderr } = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
        // PATH에서 tauri-driver만 빠진다.
        env: { PATH: '/usr/bin:/bin', TMPDIR: dir, RUNNER_TEMP: join(dir, webviewParent) },
        encoding: 'utf8',
        timeout: 60_000,
      });
      assert.equal(status, 1, stderr);
      assert.ok(stderr.includes(reason), stderr);
      assert.deepEqual(readdirSync(dir), []);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

// 텍스트 크기를 바꾸기 전에 실패한 시험도 정리할 때 처음 값(빈 글)을 되돌린다(#176).
test('텍스트 크기를 바꾼 적이 없으면 되돌려도 오류가 나지 않는다', (t) => {
  if (process.platform !== 'win32') return t.skip('Windows에만 있는 설정이다');
  // 이 PC에서 정해 둔 크기를 지우지 않는다.
  if (readTextSize() !== '') return t.skip('이 PC에 정해 둔 텍스트 크기가 있다');
  setTextSize('');
  assert.equal(readTextSize(), '');
});
