// src/에서 네트워크 API를 쓰면 ESLint가 실패하는지 본다(#23, docs/architecture.md 7.5절).
// 실행: node --test scripts/eslint-network.test.mjs

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';

const eslint = new ESLint({ cwd: fileURLToPath(new URL('../', import.meta.url)) });

async function rules(code, filePath) {
  const [{ messages }] = await eslint.lintText(code, { filePath });
  return messages.map((message) => message.ruleId);
}

for (const code of [
  "await fetch('/a');",
  "await window.fetch('/a');",
  "await globalThis.fetch('/a');",
  'new XMLHttpRequest();',
  "new WebSocket('ws://a.test');",
  "new EventSource('/a');",
  "new WebTransport('https://a.test');",
  'new RTCPeerConnection();',
]) {
  test(`막는다: ${code}`, async () => {
    assert.deepEqual(await rules(`${code}\n`, 'src/main.ts'), ['no-restricted-globals']);
  });
}

test('navigator.sendBeacon을 막는다', async () => {
  assert.deepEqual(await rules("navigator.sendBeacon('/a');\n", 'src/main.ts'), [
    'no-restricted-properties',
  ]);
});

test('Svelte 파일에서도 막는다', async () => {
  const code = '<script lang="ts">\n  fetch(\'/a\');\n</script>\n';
  assert.deepEqual(await rules(code, 'src/App.svelte'), ['no-restricted-globals']);
});
