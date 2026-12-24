// scripts/node-version.mjs 자체 테스트(#12).
// 낮은 Node를 깔지 않고도 볼 수 있게, 스크립트를 읽을 때 import.meta.main을 undefined로 바꿔 실행한다.
// 실행: node --test scripts/node-version.test.mjs

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const dir = new URL('./', import.meta.url);
const OLD_NODE = `
import { registerHooks } from 'node:module';
registerHooks({
  load(url, context, next) {
    const result = next(url, context);
    if (!url.startsWith(${JSON.stringify(dir.href)})) return result;
    return { ...result, source: String(result.source).replaceAll('import.meta.main', 'undefined') };
  },
});`;

test('import.meta.main이 없는 Node에서는 할 일을 빼먹지 않고 오류로 끝난다', () => {
  const scripts = readdirSync(dir).filter(
    (name) =>
      name.endsWith('.mjs') &&
      !name.endsWith('.test.mjs') &&
      /^if \(import\.meta\.main\)/m.test(readFileSync(new URL(name, dir), 'utf8')),
  );
  assert.ok(scripts.includes('release.mjs') && scripts.includes('security-check.mjs'));
  const hook = `data:text/javascript,${encodeURIComponent(OLD_NODE)}`;
  for (const name of scripts) {
    const { status, stderr } = spawnSync(
      process.execPath,
      ['--import', hook, fileURLToPath(new URL(name, dir))],
      { encoding: 'utf8' },
    );
    assert.equal(status, 2, `${name}: ${stderr}`);
    assert.match(stderr, /\.nvmrc/, name);
  }
});
