// CI 설정이 AGENTS.md의 규칙과 맞는지 본다(#4).
// - 로컬 검사 명령(npm run check)과 CI가 부르는 명령이 같다
// - 모든 job이 ci-passed의 needs에 있다
// - 외부 액션은 커밋 SHA로 고정하고, pull_request_target을 쓰지 않고, 기본 권한은 contents: read다
// 실행: node --test scripts/ci-workflow.test.mjs

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8').replace(/\r\n/g, '\n');
const ci = read('.github/workflows/ci.yml');
const scripts = JSON.parse(read('package.json')).scripts;
const agents = read('AGENTS.md');

/** ci.yml의 jobs 아래 job별 본문. 들여쓰기 두 칸 키를 job 이름으로 본다. */
function jobs() {
  const lines = ci.slice(ci.indexOf('\njobs:\n') + 7).split('\n');
  const out = {};
  let name = null;
  for (const line of lines) {
    const m = /^ {2}([\w-]+):\s*$/.exec(line);
    if (m) {
      name = m[1];
      out[name] = '';
    } else if (name && (line.startsWith('   ') || line.trim() === '' || line.startsWith('  #'))) {
      out[name] += line + '\n';
    } else if (/^\S/.test(line)) {
      break;
    }
  }
  return out;
}

/** job 본문의 `run:` 명령 줄(한 줄짜리와 여러 줄 블록). 주석은 뺀다. */
function runCommands(body) {
  const cmds = [];
  const lines = body.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)(?:- )?run:\s*(.*)$/.exec(lines[i]);
    if (!m) continue;
    if (m[2] && m[2] !== '|') {
      cmds.push(m[2]);
      continue;
    }
    const indent = m[1].length;
    for (let j = i + 1; j < lines.length; j++) {
      if (lines[j].trim() === '') continue;
      if (lines[j].length - lines[j].trimStart().length <= indent) break;
      if (!lines[j].trim().startsWith('#')) cmds.push(lines[j].trim());
    }
  }
  return cmds;
}

const all = jobs();
const npmRuns = (job) =>
  runCommands(all[job])
    .map((c) => /^npm run ([\w:-]+)/.exec(c)?.[1])
    .filter(Boolean);

describe('검사 명령이 로컬과 CI에서 같다', () => {
  test('npm run check = check:rust + check:web + test:scripts', () => {
    assert.equal(scripts.check, 'npm run check:rust && npm run check:web && npm run test:scripts');
    assert.equal(scripts['check:rust'], 'npm run fmt:check && npm run clippy && npm run test:rust');
  });

  test('rust job은 check:rust의 단계를 같은 순서로 부르고 테스트만 ci 프로필을 쓴다', () => {
    assert.deepEqual(npmRuns('rust'), ['fmt:check', 'clippy', 'test:rust:ci']);
  });

  test('test:rust:ci는 test:rust에 --profile ci만 더한 것이다', () => {
    assert.equal(
      scripts['test:rust:ci'],
      scripts['test:rust'].replace('--locked --retries 0', '--locked --profile ci --retries 0'),
    );
    assert.match(scripts['test:rust:ci'], /cargo nextest run .*--profile ci --retries 0/);
  });

  test('web job은 check:web과 test:scripts를 부른다', () => {
    assert.deepEqual(npmRuns('web'), ['check:web', 'test:scripts']);
  });

  test('nextest ci 프로필은 재시도를 끈다', () => {
    const nextest = read('.config/nextest.toml');
    const ciProfile = nextest.slice(nextest.indexOf('[profile.ci]'));
    assert.match(ciProfile, /^retries = 0$/m);
  });

  test('AGENTS.md가 CI와 같은 검사 명령을 적는다', () => {
    for (const s of [
      'npm run check',
      'test:rust:ci',
      'check:web',
      'test:scripts',
      'fmt:check',
      'clippy',
    ]) {
      assert.ok(agents.includes(s), `AGENTS.md에 ${s}가 없습니다`);
    }
  });
});

describe('워크플로 규칙', () => {
  test('ci-passed의 needs에 다른 job이 모두 있다', () => {
    const needs = /needs:\s*\[([^\]]*)\]/
      .exec(all['ci-passed'])[1]
      .split(',')
      .map((s) => s.trim());
    const others = Object.keys(all).filter((j) => j !== 'ci-passed');
    assert.deepEqual([...needs].sort(), [...others].sort());
    assert.match(all['ci-passed'], /if: always\(\)/);
  });

  test('외부 액션은 커밋 SHA로 고정한다', () => {
    const uses = [...ci.matchAll(/uses:\s*(\S+)/g)].map((m) => m[1]);
    assert.ok(uses.length > 0);
    for (const u of uses) assert.match(u, /@[0-9a-f]{40}$/, `${u}가 SHA로 고정되지 않았습니다`);
  });

  test('pull_request_target을 쓰지 않고 기본 권한은 contents: read다', () => {
    const code = ci
      .split('\n')
      .filter((l) => !l.trim().startsWith('#'))
      .join('\n');
    assert.ok(
      !code.includes('pull_request_target'),
      '주석이 아닌 곳에 pull_request_target이 있습니다',
    );
    assert.match(ci, /^permissions:\n {2}contents: read\n\n/m);
  });

  test('시크릿은 식별 정보 스캔에서만 쓴다', () => {
    for (const [name, body] of Object.entries(all)) {
      if (name === 'identifier-scan') continue;
      assert.ok(!body.includes('secrets.'), `${name} job이 시크릿을 씁니다`);
    }
    assert.match(all['identifier-scan'], /secrets\.IDENTIFIER_DENYLIST/);
  });
});
