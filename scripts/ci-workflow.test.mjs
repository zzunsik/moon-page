// CI 설정이 AGENTS.md의 규칙과 맞는지 본다(#4).
// - 로컬 검사 명령(npm run check)과 CI가 부르는 명령이 같다
// - 모든 job이 ci-passed의 needs에 있다
// - 외부 액션은 커밋 SHA로 고정하고, pull_request_target을 쓰지 않고, 기본 권한은 contents: read다
// - 파이프로 명령을 잇는 job은 shell: bash(pipefail)로 돈다(#54)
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

  test('AGENTS.md "검사 명령" 표가 package.json·ci.yml과 같다', () => {
    // 표의 줄: | 단계 | npm 스크립트 | CI job·단계 |
    const section = agents.slice(
      agents.indexOf('## 검사 명령'),
      agents.indexOf('\n## ', agents.indexOf('## 검사 명령') + 1),
    );
    const rows = section
      .split('\n')
      .filter((l) => /^\|/.test(l) && !/^\|\s*-/.test(l))
      .slice(1) // 머리줄
      .map((l) =>
        l
          .split('|')
          .slice(1, -1)
          .map((c) => c.trim()),
      );
    assert.ok(rows.length > 0, '검사 명령 표가 없습니다');
    const tick = (c) => /^`([^`]+)`$/.exec(c)?.[1];

    // 둘째 열의 스크립트를 차례로 늘어놓으면 npm run check가 부르는 순서와 같다.
    // check:rust는 펼쳐 적고 check:web은 한 줄로 적는다.
    const names = (script) => scripts[script].split(' && ').map((x) => x.replace(/^npm run /, ''));
    const expected = names('check').flatMap((n) => (n === 'check:rust' ? names(n) : [n]));
    const tableScripts = rows.map((r) => tick(r[1]));
    assert.deepEqual(tableScripts, expected);

    // 첫째 열이 명령 하나뿐이면 그 스크립트의 실제 명령과 같다.
    for (const [cmd, script] of rows.map((r) => [tick(r[0]), tick(r[1])])) {
      if (cmd) assert.equal(cmd, scripts[script], `${script}의 명령이 표와 다릅니다`);
    }

    // 셋째 열(`job`: `npm run 스크립트`)을 모으면 CI의 rust·web job이 부르는 순서와 같다.
    const tableCi = rows.map((r) => {
      const m = /^`([\w-]+)`: `npm run ([\w:-]+)`$/.exec(r[2]);
      assert.ok(m, `CI 열 형식이 다릅니다: ${r[2]}`);
      return [m[1], m[2]];
    });
    const actualCi = [
      ...npmRuns('rust').map((n) => ['rust', n]),
      ...npmRuns('web').map((n) => ['web', n]),
    ];
    assert.deepEqual(tableCi, actualCi);

    // 같은 줄의 로컬 스크립트와 CI 스크립트는 같거나, test:rust ↔ test:rust:ci다.
    for (let i = 0; i < rows.length; i++) {
      const local = tableScripts[i];
      const ci = tableCi[i][1];
      assert.ok(ci === local || ci === `${local}:ci`, `${local}와 ${ci}가 대응하지 않습니다`);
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

  test('시크릿을 쓰지 않는다(식별 정보 스캔은 로컬 pre-push 훅)', () => {
    assert.ok(!ci.includes('secrets.'), 'ci.yml이 시크릿을 씁니다');
    assert.ok(!('identifier-scan' in all), 'CI에 식별 정보 스캔 job이 있습니다');
  });
});

/**
 * 셸 스크립트에서 `|` 바로 왼쪽에 있는 명령들. `||`, 따옴표·주석 안의 `|`, `case` 패턴의 `|`는 파이프가 아니다.
 * `$( )`와 백틱 안은 따옴표로 감싸도 셸이 실행하므로 들여다본다. here-document는 구분하지 않는다.
 */
function pipedCommands(script) {
  const found = [];
  let i = 0;

  // `$(`, `$((`, 백틱이면 끝까지 읽고 true. 큰따옴표 안팎에서 함께 쓴다.
  function expansion() {
    if (script.startsWith('$((', i)) {
      const end = script.indexOf('))', i);
      i = end < 0 ? script.length : end + 2;
    } else if (script.startsWith('$(', i)) {
      i += 2;
      commands(')');
    } else if (script[i] === '`') {
      i += 1;
      commands('`');
    } else {
      return false;
    }
    return true;
  }

  function commands(close) {
    let left = ''; // 지금 읽는 명령
    let inCase = 0;
    let pattern = false; // case 패턴 자리
    while (i < script.length) {
      const c = script[i];
      const start = i;
      if (c === close && !pattern) {
        i += 1;
        return;
      }
      if (c === '\\') {
        i += 2;
      } else if (c === "'") {
        const end = script.indexOf("'", i + 1);
        i = end < 0 ? script.length : end + 1;
      } else if (c === '"') {
        i += 1;
        while (i < script.length && script[i] !== '"') {
          if (script[i] === '\\') i += 2;
          else if (!expansion()) i += 1;
        }
        i += 1;
      } else if (expansion()) {
        // 읽은 만큼 아래에서 left에 더한다
      } else if (c === '#' && /(^|[\s;&|()])$/.test(script.slice(0, i))) {
        while (i < script.length && script[i] !== '\n') i += 1;
        continue;
      } else if (pattern) {
        i += 1;
        if (c === ')') {
          pattern = false;
          left = '';
          continue;
        }
        if (/^\s*esac$/.test(left + c) && !/\w/.test(script[i] ?? '')) {
          pattern = false;
          inCase -= 1;
        }
      } else if (c === '(') {
        i += 1;
        commands(')');
      } else if (c === '|' && script[i + 1] !== '|' && script[i - 1] !== '>') {
        found.push(left.trim());
        left = '';
        i += script[i + 1] === '&' ? 2 : 1;
        continue;
      } else if (/[;&|\n]/.test(c) && !/[<>]/.test(script[i - 1] ?? '') && script[i + 1] !== '>') {
        i += script[i + 1] === c && c !== '\n' ? 2 : 1;
        if (/^\s*esac\b/.test(left)) inCase -= 1;
        if (inCase > 0 && script.slice(start, i) === ';;') pattern = true;
        left = '';
        continue;
      } else {
        i += 1;
        if (/(^|\s)case\s[^]*\sin$/.test(left + c) && /\s/.test(script[i] ?? '')) {
          inCase += 1;
          pattern = true;
          left = '';
          continue;
        }
      }
      left += script.slice(start, i);
    }
  }

  commands(null);
  return found;
}

/** job 본문의 step별 `run` 스크립트와 `shell`. */
function runSteps(body) {
  const lines = body.split('\n');
  const steps = [];
  let step = null;
  let dash = null;
  for (let i = lines.findIndex((l) => /^\s*steps:\s*$/.test(l)) + 1; i < lines.length; i++) {
    const item = /^(\s*)- /.exec(lines[i]);
    if (item && (dash === null || item[1].length === dash)) {
      dash = item[1].length;
      step = {};
      steps.push(step);
    }
    // step의 키는 `- ` 다음 열에 있다. 더 깊은 줄은 블록 내용이나 env 값이다.
    const m = /^(?:\s*- |\s*)(run|shell):\s*(.*)$/.exec(lines[i]);
    if (!m || !step || lines[i].indexOf(`${m[1]}:`) !== dash + 2) continue;
    let value = m[2];
    if (m[1] === 'run') {
      const rest = [];
      while (
        i + 1 < lines.length &&
        (!lines[i + 1].trim() || /^\s*/.exec(lines[i + 1])[0].length > dash + 2)
      )
        rest.push(lines[++i]);
      // `run: |`, `|-`, `>` 등은 YAML 블록 표기다.
      value = [/^[|>][-+\d]*\s*(#.*)?$/.test(value) ? '' : value, ...rest].join('\n').trim();
    }
    // 값 전체를 감싼 YAML 따옴표는 셸 따옴표가 아니다.
    step[m[1]] = /^(["'])([^]*)\1$/.exec(value)?.[2] ?? value.trim();
  }
  return steps.filter((s) => s.run !== undefined);
}

/**
 * pipefail이 꺼진 step에서 실패가 가려질 수 있는 파이프 왼쪽 명령들.
 * GitHub Actions는 `shell: bash`를 적어야만 pipefail을 켠다(적지 않으면 `bash -e`):
 * https://docs.github.com/actions/reference/workflows-and-actions/workflow-syntax#jobsjob_idstepsshell
 * echo는 가려질 실패가 없어 허용한다(`echo "$JSON" | jq …`).
 */
function hiddenFailures(body) {
  const jobShell = /^ {4}defaults:\n {6}run:\n(?: {8}.*\n)*? {8}shell: *(\S+)/m.exec(body)?.[1];
  return runSteps(body)
    .filter((s) => (s.shell ?? jobShell)?.split(/\s+#/)[0] !== 'bash')
    .flatMap((s) => pipedCommands(s.run))
    .filter((c) => !/^(?:(?:[{!]|if|then|else|elif|while|until|do)\s+)*echo(?=\s|$)/.test(c));
}

describe('파이프가 앞 명령의 실패를 가리지 않는다', () => {
  const job = (steps, defaults = '') =>
    `    runs-on: ubuntu-latest\n${defaults}    steps:\n      - uses: a/b@c\n${steps}\n`;
  const bashDefault = '    defaults:\n      run:\n        shell: bash\n';

  test('ci.yml에서 파이프를 쓰는 job은 shell: bash다', () => {
    const bad = Object.entries(all)
      .map(([name, body]) => [name, hiddenFailures(body)])
      .filter(([, cmds]) => cmds.length > 0);
    assert.deepEqual(bad, [], 'shell: bash(pipefail) 없이 파이프를 쓰는 job이 있습니다');
  });

  test('shell이 없거나 bash가 아니면 파이프 왼쪽 명령을 위반으로 본다', () => {
    const run = '      - run: npm test 2>&1 | tee log';
    assert.deepEqual(hiddenFailures(job(run)), ['npm test 2>&1']);
    assert.deepEqual(hiddenFailures(job(`${run}\n        shell: sh`)), ['npm test 2>&1']);
    assert.deepEqual(hiddenFailures(job(`${run}\n        shell: sh`, bashDefault)), [
      'npm test 2>&1',
    ]);
    assert.deepEqual(hiddenFailures(job('      - run: "npm test | tee log"')), ['npm test']);
    // 다른 step의 shell: bash는 이 step에 적용되지 않는다.
    assert.deepEqual(hiddenFailures(job(`${run}\n      - run: ls\n        shell: bash`)), [
      'npm test 2>&1',
    ]);
  });

  test('job 기본값이나 step의 shell: bash면 통과한다', () => {
    const run = '      - name: 테스트\n        run: npm test | tee log';
    assert.deepEqual(hiddenFailures(job(run, bashDefault)), []);
    assert.deepEqual(hiddenFailures(job(`${run}\n        shell: bash`)), []);
    assert.deepEqual(
      hiddenFailures(job(`      - shell: bash\n        run: npm test | tee log`)),
      [],
    );
  });

  test('여러 줄 run 블록의 파이프를 찾고 블록 표기는 파이프로 보지 않는다', () => {
    for (const mark of ['|', '|-', '>', '>-']) {
      const block = (cmd) => job(`      - run: ${mark}\n          ls\n          ${cmd}`);
      assert.deepEqual(hiddenFailures(block('npm ci')), [], `run: ${mark}`);
      assert.equal(hiddenFailures(block('npm test | tee log')).length, 1, `run: ${mark}`);
    }
  });

  test('파이프가 아닌 |를 구분한다', () => {
    for (const script of [
      'npm test || true',
      `grep -E 'a|b' x`,
      'gh api x --jq ".a | .b"',
      'echo a \\| b',
      'ls # a | b',
      'npm test >| log',
      'case "$x" in\n  a|b) ls ;;\n  c|d) ls ;;\nesac',
      'echo $((1 | 2))',
    ])
      assert.deepEqual(pipedCommands(script), [], script);
  });

  test('파이프 왼쪽 명령을 찾는다', () => {
    for (const [script, expected] of [
      ['npm test |& tee log', ['npm test']],
      ['npm test \\\n  | tee log', ['npm test \\\n ']],
      ['a || b | c', ['b']],
      ['a | b | c', ['a', 'b']],
      ['x="$(npm test | tail -n 1)"', ['npm test']],
      ['x=`npm test | tail -n 1`', ['npm test']],
      ['case "$x" in\n  a|b) npm test | tee log ;;\nesac\nls | wc', ['npm test', 'ls']],
      ['{ npm test; } | tee log', ['}']],
      ['(npm test) | tee log', ['(npm test)']],
    ])
      assert.deepEqual(
        pipedCommands(script).map((c) => c.trim()),
        expected.map((c) => c.trim()),
        script,
      );
  });

  test('echo만 pipefail 없이 파이프에 쓸 수 있다', () => {
    const run = (cmd) => job(`      - run: ${cmd}`);
    assert.deepEqual(hiddenFailures(run('echo "$X" | jq .')), []);
    assert.deepEqual(hiddenFailures(run('if echo "$X" | grep -q a; then ls; fi')), []);
    assert.deepEqual(hiddenFailures(run('echo "$X" | jq . | tee log')), ['jq .']);
    assert.deepEqual(hiddenFailures(run('echo-all | tee log')), ['echo-all']);
  });
});
