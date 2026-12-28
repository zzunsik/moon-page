// CI 설정이 AGENTS.md의 규칙과 맞는지 본다(#4).
// - 로컬 검사 명령(npm run check)과 CI가 부르는 명령이 같다
// - 모든 job이 ci-passed의 needs에 있다
// - 외부 액션은 커밋 SHA로 고정하고, pull_request_target을 쓰지 않고, 기본 권한은 contents: read다
// - 출력을 tee로 넘기는 run은 shell: bash(pipefail)로 돈다(#54)
// - 화면 시험의 묶음이 하나라도 성공하지 않으면 ci-passed가 통과하지 않는다(#144)
// - windows-input.yml이 앱이나 그 시험을 바꾼 PR에서 돌고, 돈 시험이 0개면 실패한다(#66)
// 실행: node --test scripts/ci-workflow.test.mjs

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { IMAGE } from './ui-shots.mjs';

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

/** CI에서만 도는 명령. cargo-about이 필요해 npm run check와 AGENTS.md의 표에 없다. */
const CI_ONLY = ['build:release'];

describe('검사 명령이 로컬과 CI에서 같다', () => {
  test('npm run check = check:rust + check:web + test:scripts + 화면 시험 + 연기 시험', () => {
    assert.equal(
      scripts.check,
      'npm run check:rust && npm run check:web && npm run test:scripts && npm run test:ui && npm run test:ui:shots && npm run test:smoke',
    );
    assert.equal(
      scripts['check:rust'],
      'npm run fmt:check && npm run clippy && npm run test:rust && npm run check:ipc-types && npm run check:security',
    );
  });

  test('rust job은 check:rust의 단계를 같은 순서로 부르고 테스트만 ci 프로필을 쓴다', () => {
    assert.deepEqual(npmRuns('rust'), [
      'fmt:check',
      'clippy',
      'test:rust:ci',
      'check:ipc-types',
      'check:security',
    ]);
  });

  test('test:rust:ci는 test:rust에 --profile ci만 더한 것이다', () => {
    assert.equal(
      scripts['test:rust:ci'],
      scripts['test:rust'].replace('--locked --retries 0', '--locked --profile ci --retries 0'),
    );
    assert.match(scripts['test:rust:ci'], /cargo nextest run .*--profile ci --retries 0/);
  });

  test('web job은 check:web, test:scripts와 라이선스 고지를 부른다', () => {
    assert.deepEqual(npmRuns('web'), ['check:web', 'test:scripts', ...CI_ONLY]);
  });

  test('test:scripts는 Linux와 Windows에서 모두 돌고, 돈 시험이 0개면 실패한다', () => {
    const jobsOn = (os) =>
      Object.keys(all).filter(
        (job) =>
          all[job].includes(`\n    runs-on: ${os}\n`) && npmRuns(job).includes('test:scripts'),
      );
    assert.deepEqual(jobsOn('ubuntu-latest'), ['web']);
    assert.deepEqual(jobsOn('windows-latest'), ['perf']);
    for (const job of ['web', 'perf']) {
      const guard = runCommands(all[job]).filter((c) =>
        c.startsWith('[ "${scripts:-0}" -gt 0 ] ||'),
      );
      assert.equal(guard.length, 1, `${job}이 scripts 테스트가 0개인지 보지 않습니다`);
    }
  });

  test('ui job은 화면 시험을, ui-shots job은 스크린샷 비교를, smoke job은 연기 시험을 부른다', () => {
    assert.deepEqual(npmRuns('ui'), ['test:ui']);
    assert.deepEqual(npmRuns('ui-shots'), ['test:ui:shots']);
    assert.deepEqual(npmRuns('smoke'), ['test:smoke:ci']);
    assert.equal(scripts['test:smoke:ci'], `${scripts['test:smoke']} --no-build`);
  });

  test('스크린샷을 찍는 이미지와 Playwright의 버전이 같다', () => {
    const { devDependencies } = JSON.parse(read('package.json'));
    const version = /^mcr\.microsoft\.com\/playwright:v([\d.]+)-noble@sha256:[0-9a-f]{64}$/.exec(
      IMAGE,
    )?.[1];
    assert.equal(version, devDependencies['@playwright/test']);
    assert.equal(version, devDependencies['playwright-core']);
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

    // 셋째 열(`job`: `npm run 스크립트`)을 모으면 CI의 job들이 부르는 순서와 같다. CI에서만 도는 것은 뺀다.
    const tableCi = rows.map((r) => {
      const m = /^`([\w-]+)`: `npm run ([\w:-]+)`$/.exec(r[2]);
      assert.ok(m, `CI 열 형식이 다릅니다: ${r[2]}`);
      return [m[1], m[2]];
    });
    const actualCi = ['rust', 'web', 'ui', 'ui-shots', 'smoke'].flatMap((job) =>
      npmRuns(job)
        .filter((n) => !CI_ONLY.includes(n))
        .map((n) => [job, n]),
    );
    assert.deepEqual(tableCi, actualCi);

    // 같은 줄의 로컬 스크립트와 CI 스크립트는 같거나, CI 쪽에 `:ci`가 붙는다.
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

  test('build-plan의 조건으로 건너뛰는 job은 모두 결과를 다시 쓰는 목록에 있다', () => {
    const skippable = Object.keys(all).filter((job) =>
      /^ {4}if: needs\.build-plan\.outputs\.run-build == 'true'$/m.test(all[job]),
    );
    const names = (text, separator) =>
      text.split(separator).map((name) => name.replaceAll('"', ''));

    const plan = all['build-plan'];
    assert.deepEqual(names(/IN\(([^)]*)\)/.exec(plan)[1], ', ').sort(), [...skippable].sort());
    assert.equal(Number(/jq 'length'\)" = (\d+) \]/.exec(plan)[1]), skippable.length);

    const passed = /^ {14}([\w|-]+)\)$/m.exec(all['ci-passed'])[1];
    assert.deepEqual(names(passed, '|').sort(), [...skippable].sort());
  });

  test('이슈를 쓰는 권한은 develop push에서만 도는 smoke-issue에만 있다', () => {
    const writers = Object.keys(all).filter((job) => /^ +[\w-]+: write$/m.test(all[job]));
    assert.deepEqual(writers, ['smoke-issue']);
    assert.match(all['smoke-issue'], /^ {4}permissions:\n {6}issues: write\n {4}steps:$/m);
    const condition = /^ {4}if: \$\{\{ (.*) \}\}$/m.exec(all['smoke-issue'])[1].split(' && ');
    assert.deepEqual(condition, [
      '!cancelled()',
      "github.event_name == 'push'",
      "github.ref == 'refs/heads/develop'",
      "needs.smoke.result != 'success'",
    ]);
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
 * shell이 정확히 `bash`가 아닌 step에서 `| tee`로 넘기는 줄. 앞 명령의 실패가 가려진다.
 * GitHub Actions는 `shell: bash`일 때만 pipefail을 켠다(적지 않으면 `bash -e {0}`, `bash -l {0}`은 적은 그대로):
 * https://docs.github.com/actions/reference/workflows-and-actions/workflow-syntax#jobsjob_idstepsshell
 * 셸 문법은 해석하지 않고 줄 단위로 본다. echo로 시작하는 파이프는 가려질 실패가 없어 뺀다.
 * `{ … } | tee`는 안의 명령을 보지 않고 위반으로 본다. `|` 뒤에서 줄을 바꾼 tee는 찾지 못한다.
 */
function hiddenByTee(body) {
  const jobShell = /^ {4}defaults:\n {6}run:\n {8}shell:(.*)$/m.exec(body)?.[1];
  return body
    .split(/^ {6}- /m)
    .slice(1)
    .filter((step) => (/^(?: {8})?shell:(.*)$/m.exec(step)?.[1] ?? jobShell)?.trim() !== 'bash')
    .flatMap((step) => step.split('\n'))
    .map((line) => line.trim().replace(/^run:\s*/, ''))
    .filter((line) => {
      const left = /^(.*?)(?<!\|)\|&?\s*tee\b/.exec(line)?.[1];
      if (left === undefined || line.startsWith('#')) return false;
      // `echo a; npm test | tee`처럼 다른 명령이 이어지면 echo로 시작하는 파이프가 아니다.
      return !/^echo\s/.test(left) || /;|&&|\|\|/.test(left);
    });
}

describe('tee가 앞 명령의 실패를 가리지 않는다', () => {
  const bash = '    defaults:\n      run:\n        shell: bash\n';
  const job = (steps, defaults = '') =>
    `    runs-on: ubuntu-latest\n${defaults}    steps:\n      - uses: a/b@c\n${steps}\n`;
  const piped = '      - name: 테스트\n        run: npm test 2>&1 | tee log';
  const found = ['npm test 2>&1 | tee log'];

  test('ci.yml에서 | tee를 쓰는 run은 shell: bash로 돈다', () => {
    const bad = Object.entries(all)
      .map(([name, body]) => [name, hiddenByTee(body)])
      .filter(([, lines]) => lines.length > 0);
    assert.deepEqual(bad, [], 'shell: bash(pipefail) 없이 | tee를 쓰는 job이 있습니다');
  });

  test('shell: bash가 없으면 위반이다', () => {
    assert.deepEqual(hiddenByTee(job(piped)), found);
    assert.deepEqual(hiddenByTee(job('      - run: npm test |& tee log')), ['npm test |& tee log']);
    assert.deepEqual(hiddenByTee(job(`${piped}\n        shell: sh`, bash)), found);
    // 다른 step의 shell: bash는 이 step에 적용되지 않는다.
    assert.deepEqual(hiddenByTee(job(`${piped}\n      - run: ls\n        shell: bash`)), found);
  });

  test('여러 줄 run의 { … } | tee -a도 본다', () => {
    const block =
      '      - run: |\n          {\n            echo "| a | b |"\n            npm test\n          } | tee -a "$OUT"';
    assert.deepEqual(hiddenByTee(job(block)), ['} | tee -a "$OUT"']);
    assert.deepEqual(hiddenByTee(job(block, bash)), []);
  });

  test('job 기본값이나 step이 shell: bash면 통과한다', () => {
    assert.deepEqual(hiddenByTee(job(piped, bash)), []);
    assert.deepEqual(hiddenByTee(job(`${piped}\n        shell: bash`)), []);
    assert.deepEqual(hiddenByTee(job('      - shell: bash\n        run: npm test | tee log')), []);
  });

  test('bash -l {0}, bash {0}은 pipefail이 꺼져 있어 위반이다', () => {
    for (const shell of ['bash -l {0}', 'bash {0}']) {
      const defaults = bash.replace('shell: bash', `shell: ${shell}`);
      assert.deepEqual(hiddenByTee(job(piped, defaults)), found, `job 기본값 ${shell}`);
      assert.deepEqual(hiddenByTee(job(`${piped}\n        shell: ${shell}`)), found, shell);
    }
  });

  test('echo로 시작하는 파이프는 통과한다', () => {
    assert.deepEqual(hiddenByTee(job('      - run: echo "$X" | tee -a log')), []);
    assert.deepEqual(hiddenByTee(job('      - run: echo a; npm test | tee log')), [
      'echo a; npm test | tee log',
    ]);
  });
});

describe('화면 시험을 나눠 돌린다(#144)', () => {
  test('묶음 번호가 1부터 빠짐없이 이어지고, 묶음 하나가 실패해도 나머지가 끝까지 돈다', () => {
    const [, strategy] = /^ {4}strategy:\n((?: {6}.*\n)+)/m.exec(all.ui);
    const [, list] =
      /^ {6}fail-fast: false\n {6}matrix:\n {8}shard: \[([\d, ]+)\]\n$/.exec(strategy) ?? [];
    assert.ok(list, `matrix에는 shard만 둔다. job-total이 묶음 수와 같아야 한다:\n${strategy}`);
    const shards = list.split(', ').map(Number);
    assert.deepEqual(
      shards,
      shards.map((_, i) => i + 1),
    );
    const command = 'npm run test:ui -- --shard=${{ matrix.shard }}/${{ strategy.job-total }}';
    assert.ok(runCommands(all.ui).includes(command));
  });

  test('스크린샷을 찍는 이미지 안에서 돌고, 브라우저나 글꼴을 따로 받지 않는다', () => {
    const image = /^ {4}container:\n {6}image: (.*)$/m.exec(all.ui)?.[1];
    assert.equal(image, IMAGE, 'ci.yml의 ui와 scripts/ui-shots.mjs의 이미지가 다릅니다');
    for (const job of ['ui', 'ui-shots']) {
      assert.doesNotMatch(runCommands(all[job]).join('\n'), /playwright install|apt/);
    }
  });

  test('실패한 화면을 올리는 아티팩트의 이름이 묶음마다 다르다', () => {
    const artifact = (job) => /^ {10}name: (.*)$/m.exec(all[job].split('upload-artifact@')[1])[1];
    assert.equal(artifact('ui'), 'ui-results-${{ matrix.shard }}');
    assert.equal(artifact('ui-shots'), 'ui-results');
  });
});

describe('화면 시험을 Windows의 Edge로도 돌린다(#185)', () => {
  const config = read('playwright.windows.config.ts');
  const job = all['ui-windows'];

  test('Windows 러너에서 Edge로 돌고, 묶음이 빠지지 않으며 하나가 실패해도 나머지가 끝까지 돈다', () => {
    assert.equal(
      scripts['test:ui:windows'],
      `${scripts['test:ui']} --config playwright.windows.config.ts`,
    );
    assert.match(config, /channel: 'msedge'/);
    assert.match(job, /^ {4}runs-on: windows-latest$/m);
    const list = /^ {6}fail-fast: false\n {6}matrix:\n {8}shard: \[([\d, ]+)\]\n {4}\w/m.exec(
      job,
    )?.[1];
    assert.ok(list, 'matrix에는 shard만 둔다. job-total이 묶음 수와 같아야 한다');
    const shards = list.split(', ').map(Number);
    assert.deepEqual(
      shards,
      shards.map((_, i) => i + 1),
    );
    assert.deepEqual(runCommands(job), [
      'npm ci',
      'npm run test:ui:windows -- --shard=${{ matrix.shard }}/${{ strategy.job-total }}',
    ]);
  });

  test('돌리지 않는 파일은 이름을 하나씩 적고, 모두 있는 파일이다', () => {
    const [, list] = /const linuxOnly = \[\n([\s\S]*?)\n\];/.exec(config);
    const files = list
      .split('\n')
      .map((line) => /^ {2}'([\w-]+\.test\.ts)', \/\/ \S/.exec(line)?.[1]);
    for (const file of files) {
      assert.ok(file, `파일 이름과 까닭을 한 줄씩 적는다:\n${list}`);
      assert.ok(existsSync(new URL(`tests/ui/${file}`, root)), `${file}이 없습니다`);
    }
    assert.match(config, /testIgnore: linuxOnly,/);
    // 시험 하나씩 빼는 것은 Edge에서 만들 수 없는 조건 하나뿐이다.
    assert.doesNotMatch(config, /testMatch|grep:/);
    assert.match(config, /const impossible = \/화면 배율 150% 너비가 소수 px인 창에서도\/;/);
  });
});

/**
 * ci.yml의 판정 단계를 GitHub처럼 `bash -e`로 돌린다. 입력은 env로 받고 결과는 GITHUB_OUTPUT에 쓴다.
 * @param {string} before 앞에 둘 셸 코드(gh 흉내)
 */
function runStep(job, env, before = '') {
  const folder = mkdtempSync(join(tmpdir(), 'moon-page-ci-'));
  try {
    const output = join(folder, 'output');
    writeFileSync(output, '');
    const { status, stdout, stderr } = spawnSync(
      'bash',
      ['-e', '-c', [before, ...runCommands(all[job])].join('\n')],
      { env: { PATH: process.env.PATH, GITHUB_OUTPUT: output, ...env }, encoding: 'utf8' },
    );
    return { status, log: stdout + stderr, output: readFileSync(output, 'utf8') };
  } finally {
    rmSync(folder, { recursive: true });
  }
}
// 두 단계는 CI의 Linux에서만 돌므로 Windows에서는 시험하지 않는다(CI의 perf job 포함).
// bash나 jq가 없는 PC에서도 건너뛰지만, CI의 Linux(web job)에서는 건너뛰지 않고 실패한다.
const onWindows = process.platform === 'win32';
const hasShell = !onWindows && spawnSync('bash', ['-c', 'jq --version']).status === 0;
// describe에 주면 묶음 하나로 세어, 건너뛴 시험의 수가 단계 요약에 0으로 나온다.
const skip =
  (onWindows && 'Linux에서만 도는 단계입니다. CI의 web job이 시험합니다.') ||
  (!hasShell && !process.env.CI && 'bash나 jq가 없습니다. CI의 web job이 시험합니다.');

describe('build-plan은 같은 커밋의 결과를 다시 쓸지 정한다', () => {
  /** 모두 성공한 실행의 job과 결론. changes로 일부를 바꾼다. undefined면 그 job이 없던 실행이다. */
  const finished = (changes = {}) => ({
    ...{ 'build-plan': 'success', rust: 'success', web: 'success' },
    ...{ 'ui (1)': 'success', 'ui (2)': 'success', 'ui (3)': 'success', 'ui (4)': 'success' },
    ...{ 'ui (5)': 'success', 'ui (6)': 'success', 'ui (7)': 'success' },
    'ui-shots': 'success',
    ...{ 'ui-windows (1)': 'success', 'ui-windows (2)': 'success' },
    ...{ 'ui-windows (3)': 'success', 'ui-windows (4)': 'success' },
    ...{ 'ui-windows (5)': 'success', 'ui-windows (6)': 'success', 'ui-windows (7)': 'success' },
    ...{ 'app-build (windows-latest)': 'success', perf: 'success', smoke: 'success' },
    ...{ 'smoke-issue': 'skipped', 'test-guard': 'success', 'ci-passed': 'success' },
    ...changes,
  });
  const success = Object.fromEntries(
    ['rust', 'web', 'ui', 'ui-windows', 'ui-shots', 'app-build', 'perf', 'smoke'].map((job) => [
      job,
      'success',
    ]),
  );

  /** PR 본문을 고쳤을 때 앞선 실행들(새것부터)을 보고 정한 것. */
  function plan(...runs) {
    const jobs = runs.map((run) => ({
      jobs: Object.entries(run)
        .filter(([, conclusion]) => conclusion !== undefined)
        .map(([name, conclusion]) => ({ name, conclusion })),
    }));
    // gh api <주소> --jq <식>만 흉내 낸다. 실행 번호는 runs의 순서다.
    const gh = `gh() {
      case "$2" in
        */workflows/ci.yml/runs\\?*) echo "$RUNS" ;;
        *) id="\${2#*/actions/runs/}"; echo "$JOBS" | jq ".[\${id%%/*}]" ;;
      esac | jq -rc "$4"
    }`;
    const { status, log, output } = runStep(
      'build-plan',
      {
        ...{ EVENT: 'pull_request', ACTION: 'edited', BASE_CHANGED: 'false' },
        ...{ REPO: 'o/r', HEAD_SHA: 'abc', RUN_ID: '99' },
        RUNS: JSON.stringify({ workflow_runs: runs.map((_, id) => ({ id })) }),
        JOBS: JSON.stringify(jobs),
      },
      gh,
    );
    assert.equal(status, 0, log);
    const { 'run-build': build, reused } = Object.fromEntries(
      output
        .trim()
        .split('\n')
        .map((line) => /^([^=]+)=(.*)$/.exec(line).slice(1)),
    );
    return build === 'true' ? '새로 돌림' : JSON.parse(reused);
  }

  test('흉내 낸 실행의 묶음이 ci.yml의 묶음과 같다', () => {
    for (const job of ['ui', 'ui-windows']) {
      const shards = /^ {8}shard: \[([\d, ]+)\]$/m.exec(all[job])[1].split(', ');
      const names = Object.keys(finished()).filter((name) => name.startsWith(`${job} (`));
      assert.deepEqual(
        names,
        shards.map((shard) => `${job} (${shard})`),
      );
    }
  });

  test('마지막 묶음의 실패와 취소도 센다(#215)', { skip }, () => {
    for (const job of ['ui', 'ui-windows']) {
      assert.deepEqual(plan(finished({ [`${job} (7)`]: 'failure' })), {
        ...success,
        [job]: 'failure',
      });
      assert.equal(plan(finished({ [`${job} (7)`]: 'cancelled' })), '새로 돌림');
    }
  });

  test('모두 성공한 실행이 있으면 그 결과를 다시 쓴다', { skip }, () => {
    assert.deepEqual(plan(finished()), success);
  });

  test('묶음 하나가 실패했으면 실패로 다시 쓴다', { skip }, () => {
    assert.deepEqual(plan(finished({ 'ui (2)': 'failure' })), { ...success, ui: 'failure' });
  });

  test(
    '묶음 하나라도 취소되거나 건너뛰었으면 나머지가 성공이어도 다시 쓰지 않는다',
    { skip },
    () => {
      for (const conclusion of ['cancelled', 'skipped', 'timed_out', null]) {
        assert.equal(
          plan(finished({ 'ui (2)': conclusion })),
          '새로 돌림',
          `ui (2): ${conclusion}`,
        );
      }
      const both = finished({ 'ui (1)': 'failure', 'ui (2)': 'cancelled' });
      assert.equal(plan(both), '새로 돌림', '하나는 실패, 하나는 취소');
    },
  );

  test('빠진 job이 있으면 다시 쓰지 않는다', { skip }, () => {
    assert.equal(plan(finished({ 'ui-shots': undefined })), '새로 돌림');
    assert.equal(plan(finished({ rust: 'cancelled' })), '새로 돌림');
    assert.equal(plan(), '새로 돌림');
  });

  test('새 실행이 취소됐으면 그 앞의 끝난 실행을 본다', { skip }, () => {
    const cancelled = finished({ 'ui (3)': 'cancelled' });
    assert.deepEqual(plan(cancelled, finished({ web: 'failure' })), { ...success, web: 'failure' });
  });
});

describe('ci-passed는 성공하지 않은 job을 통과로 보지 않는다', () => {
  const needs = /needs:\s*\[([^\]]*)\]/.exec(all['ci-passed'])[1].split(', ');
  const reusable = needs.filter((job) => /outputs\.run-build == 'true'/.test(all[job]));

  /** 모두 성공했을 때의 결과에서 changes만 바꿔 판정한다. */
  function passes(changes, { runBuild = 'true', reused = '' } = {}) {
    const results = needs.map((job) => [job, { result: changes[job] ?? 'success' }]);
    const { status, log } = runStep('ci-passed', {
      NEEDS: JSON.stringify(Object.fromEntries(results)),
      RUN_BUILD: runBuild,
      REUSED: reused && JSON.stringify(reused),
    });
    assert.ok(status === 0 || log.includes('성공하지 않은 job이 있습니다.'), log);
    return status === 0;
  }

  test('모두 성공하면 통과한다. smoke-issue는 할 일이 없으면 건너뛴다', { skip }, () => {
    assert.equal(passes({}), true);
    assert.equal(passes({ 'smoke-issue': 'skipped' }), true);
  });

  test('어느 job이든 실패, 취소, 건너뜀이면 실패한다', { skip }, () => {
    for (const job of needs) {
      for (const result of ['failure', 'cancelled', 'skipped']) {
        if (job === 'smoke-issue' && result === 'skipped') continue;
        assert.equal(passes({ [job]: result }), false, `${job}: ${result}`);
      }
    }
  });

  test('다시 쓰기로 해 건너뛴 job은 이전 결과를 따른다', { skip }, () => {
    const skipped = Object.fromEntries(reusable.map((job) => [job, 'skipped']));
    const reused = Object.fromEntries(reusable.map((job) => [job, 'success']));
    assert.equal(passes(skipped, { runBuild: 'false', reused }), true);
    for (const job of reusable) {
      const failed = { ...reused, [job]: 'failure' };
      assert.equal(passes(skipped, { runBuild: 'false', reused: failed }), false, `${job} 실패`);
      const missing = { ...reused, [job]: undefined };
      assert.equal(passes(skipped, { runBuild: 'false', reused: missing }), false, `${job} 없음`);
    }
    // 다시 쓰기로 했어도 이번에 취소된 job은 이전 결과로 덮지 않는다.
    assert.equal(passes({ ...skipped, ui: 'cancelled' }, { runBuild: 'false', reused }), false);
    // 새로 돌리기로 했으면 건너뛴 job을 이전 결과로 덮지 않는다.
    assert.equal(passes({ ui: 'skipped' }, { runBuild: 'true', reused }), false);
  });
});

describe('참고 측정 워크플로(perf.yml)', () => {
  const perf = read('.github/workflows/perf.yml');

  test('권한은 읽기뿐이고 시크릿을 쓰지 않으며 액션을 SHA로 고정한다', () => {
    assert.match(perf, /^permissions:\n {2}contents: read\n\n/m);
    assert.doesNotMatch(perf, /pull_request_target|secrets\.|: write$/m);
    const uses = [...perf.matchAll(/uses:\s*(\S+)/g)].map((m) => m[1]);
    assert.ok(uses.length > 0);
    for (const u of uses) assert.match(u, /@[0-9a-f]{40}$/, `${u}가 SHA로 고정되지 않았습니다`);
  });

  test('계측 빌드는 아티팩트로 올리지 않고 값만 올린다', () => {
    const paths = [...perf.matchAll(/^ {10}path: (.*)$/gm)].map((m) => m[1]);
    assert.deepEqual(paths, ['perf-bench-${{ matrix.runner }}.json', 'target/perf/results/']);
  });
});

describe('릴리스 워크플로(release.yml, installer.yml)', () => {
  const release = read('.github/workflows/release.yml');
  const installer = read('.github/workflows/installer.yml');
  const code = (yml) => yml.replace(/^\s*#.*$/gm, '');
  /** `on:` 아래의 이벤트 이름. */
  const events = (yml) =>
    [
      ...code(yml)
        .split('\non:\n')[1]
        .split(/^\S/m)[0]
        .matchAll(/^ {2}([\w-]+):/gm),
    ].map((m) => m[1]);
  /** 워크플로와 job이 쓰기로 받는 권한. */
  const writes = (yml) => [...code(yml).matchAll(/^ +([\w-]+): write$/gm)].map((m) => m[1]);

  test('릴리스는 v 태그 push에서만 돈다', () => {
    assert.deepEqual(events(release), ['push']);
    assert.match(code(release), /^on:\n {2}push:\n {4}tags: \['v\*'\]\n\n/m);
  });

  test('쓰기 권한은 publish에만 있고 시크릿을 쓰지 않는다', () => {
    assert.match(code(release), /^permissions: \{\}$/m);
    assert.match(code(installer), /^permissions:\n {2}contents: read\n\n/m);
    const publish = code(release).split(/^ {2}publish:$/m)[1];
    assert.deepEqual(writes(publish), ['contents', 'id-token', 'attestations']);
    assert.deepEqual(writes(release), writes(publish));
    assert.deepEqual(writes(installer), []);
    for (const yml of [release, installer]) {
      assert.doesNotMatch(code(yml), /secrets\b|pull_request_target|workflow_run|write-all/);
    }
  });

  test('publish는 verify와 build가 성공해야 돌고, 확인한 커밋을 쓴다', () => {
    const [, publish] = code(release).split(/^ {2}publish:$/m);
    const [, build] = code(release).split(/^ {2}build:$/m);
    assert.match(publish, /^\s*needs: \[verify, build\]$/m);
    assert.match(build, /^\s*needs: verify$/m);
    assert.doesNotMatch(code(release), /^ {4}if:/m);
    assert.equal(count(release, 'ref: ${{ needs.verify.outputs.sha }}'), 2);
  });

  test('액션은 SHA로 고정하고, 부르는 워크플로는 이 저장소의 것이다', () => {
    for (const yml of [release, installer]) {
      for (const [, u] of code(yml).matchAll(/uses:\s*(\S+)/g)) {
        assert.match(u, /@[0-9a-f]{40}$|^\.\/\.github\/workflows\/installer\.yml$/);
      }
    }
  });

  test('올리기 직전에 태그를 다시 보고, 있는 태그에만 시험판인지를 적어 올린다', () => {
    const [, publish] = code(release).split(/^ {2}publish:$/m);
    const commands = runCommands(publish).join(' ').replace(/ \\ /g, ' ');
    assert.ok(
      commands.endsWith(
        'node scripts/release.mjs confirm "$TAG" "$SHA" ' +
          'gh release create "$TAG" release/*.exe release/SHA256SUMS ' +
          '--verify-tag --title "$TAG" --notes-file release/notes.md --prerelease="$PRERELEASE"',
      ),
      commands,
    );
    assert.match(publish, /^ {10}SHA: \$\{\{ needs\.verify\.outputs\.sha \}\}$/m);
    assert.match(publish, /^ {10}PRERELEASE: \$\{\{ needs\.verify\.outputs\.prerelease \}\}$/m);
  });

  test('설치 파일이 달라질 수 있는 파일을 바꾼 PR에서 돈다', () => {
    const [, block] = /^ {4}paths:\n((?: {6}- .*\n)+)/m.exec(code(installer));
    const paths = [...block.matchAll(/- (.*)/g)].map((m) => m[1]);
    for (const path of [
      ...['about.toml', 'licenses/**', 'public/**', 'vite.config.ts'],
      ...['package.json', 'package-lock.json', 'Cargo.toml', 'Cargo.lock', 'src-tauri/Cargo.toml'],
      ...['rust-toolchain.toml', 'scripts/build-release.mjs', 'scripts/node-version.mjs'],
      ...['src-tauri/tauri.conf.json', 'src-tauri/windows/**', 'tests/installer/**'],
    ]) {
      assert.ok(paths.includes(path), `installer.yml의 paths에 ${path}가 없다`);
    }
  });

  test('test-guard job이 PR의 변경 기록 조각을 본다', () => {
    const commands = runCommands(all['test-guard']);
    const command =
      'node scripts/changelog.mjs --base "$BASE_SHA" --head "$HEAD_SHA" --pr-json "$RUNNER_TEMP/pr.json"';
    assert.equal(commands.filter((line) => line === command).length, 1, commands.join('\n'));
  });

  test('캐시를 쓰지 않는다', () => {
    for (const yml of [release, installer]) {
      assert.doesNotMatch(code(yml), /rust-cache|actions\/cache|^ +cache:/m);
      assert.equal(count(yml, 'actions/setup-node@'), count(yml, 'package-manager-cache: false'));
    }
  });

  test('외부에서 온 값을 run에 끼워 넣지 않는다', () => {
    for (const yml of [release, installer]) {
      for (const command of runCommands(code(yml))) assert.doesNotMatch(command, /\$\{\{/);
    }
  });

  test('설치 파일은 계측 없이 만들고, 만든 것을 시험한 뒤에 넘긴다', () => {
    const conf = JSON.parse(read('src-tauri/windows/installer.conf.json'));
    assert.deepEqual(conf, { build: { beforeBuildCommand: 'npm run build:release' } });
    assert.equal(
      scripts['build:installer'],
      'tauri build --bundles nsis --config src-tauri/windows/installer.conf.json -- --locked',
    );
    for (const yml of [release, installer]) assert.doesNotMatch(code(yml), /VITE_|features/);
    const runs = runCommands(code(installer)).filter((command) => command.startsWith('npm run'));
    assert.deepEqual(runs, ['npm run build:installer', 'npm run test:installer']);
    assert.ok(installer.indexOf('test:installer') < installer.indexOf('upload-artifact@'));
  });
});

describe('실제 입력 시험 워크플로(windows-input.yml)', () => {
  const input = read('.github/workflows/windows-input.yml');
  const paths = [
    .../^ {4}paths:\n((?: {6}- .*\n)+)/m
      .exec(input.replace(/^\s*#.*\n/gm, ''))[1]
      .matchAll(/- (.*)/g),
  ].map((m) => m[1]);
  const listed = (path) =>
    paths.some((p) => p === path || (p.endsWith('/**') && path.startsWith(p.slice(0, -2))));

  test('앱에 들어가는 폴더와 파일을 바꾼 PR에서 돈다', () => {
    const missing = [
      ...['src/**', 'src-tauri/**', 'crates/**', 'public/**', 'index.html'],
      ...['vite.config.ts', 'svelte.config.js', 'tsconfig.json', '.cargo/**'],
      ...['Cargo.toml', 'Cargo.lock', 'rust-toolchain.toml'],
      ...['package.json', 'package-lock.json', '.npmrc', '.nvmrc'],
      '.github/workflows/windows-input.yml',
    ].filter((path) => !paths.includes(path));
    assert.deepEqual(missing, [], 'windows-input.yml의 paths에 없다');
    const excluded = paths.filter((path) => /^['"]?!/.test(path));
    assert.deepEqual(excluded, [], '빼는 규칙이 있으면 앱 코드가 빠질 수 있다');
  });

  test('돌리는 시험과 그 시험이 가져오는 파일을 바꾼 PR에서 돈다', () => {
    const files = scripts['test:smoke:input'].match(/tests\/smoke\/\S+/g);
    assert.equal(files.length, 5);
    for (const file of files) {
      if (!file.endsWith('.mjs')) continue; // 앱 코드는 위의 폴더에 든다
      for (const [, name] of read(file).matchAll(/from '(\.[^']+)'/g)) {
        const path = new URL(name, `file:///${file}`).pathname.slice(1);
        if (!files.includes(path)) files.push(path);
      }
    }
    const missing = files.filter((path) => !listed(path));
    assert.deepEqual(missing, [], 'windows-input.yml의 paths에 없다');
  });

  test('목록의 파일이 저장소에 있다', () => {
    const gone = paths.filter((path) => !existsSync(new URL(path.replace(/\*\*$/, ''), root)));
    assert.deepEqual(gone, []);
  });

  test('돈 시험이 0개면 실패한다', { skip }, () => {
    assert.match(input, /^ {4}defaults:\n {6}run:\n {8}shell: bash\n/m);
    const [run] = runCommands(input).filter((c) => c.startsWith('npm run test:smoke:input'));
    assert.equal(run, 'npm run test:smoke:input 2>&1 | tee "$RUNNER_TEMP/input-test.log"');
    const step = input.split(/^ {6}- name: 시험 결과\n/m)[1];
    assert.match(step, /^ {8}if: success\(\) \|\| failure\(\)\n/);

    /** 시험이 `log`를 찍었을 때 결과 단계의 종료 코드와 요약. */
    const result = (log) => {
      const folder = mkdtempSync(join(tmpdir(), 'moon-page-ci-'));
      try {
        if (log !== undefined) writeFileSync(join(folder, 'input-test.log'), log);
        const summary = join(folder, 'summary');
        const script = ['powershell() { echo Windows; }', ...runCommands(step)].join('\n');
        const { status } = spawnSync('bash', ['-eo', 'pipefail', '-c', script], {
          env: { PATH: process.env.PATH, RUNNER_TEMP: folder, GITHUB_STEP_SUMMARY: summary },
        });
        return [status, readFileSync(summary, 'utf8')];
      } finally {
        rmSync(folder, { recursive: true });
      }
    };
    const log = (tests, pass, fail, skipped) =>
      `✔ F1\nℹ tests ${tests}\nℹ suites 3\nℹ pass ${pass}\nℹ fail ${fail}\nℹ skipped ${skipped}\n`;
    const [status, summary] = result(log(17, 17, 0, 0));
    assert.equal(status, 0);
    assert.match(summary, /시험 17개, 통과 17개, 실패 0개, 건너뜀 0개/);
    assert.equal(result(log(17, 16, 1, 0))[0], 0, '실패는 시험 단계가 알린다');
    assert.equal(result(log(0, 0, 0, 0))[0], 1, '묶음을 모두 건너뛰었다');
    assert.equal(result(log(17, 0, 0, 17))[0], 1, '시험을 모두 건너뛰었다');
    assert.equal(result()[0], 1, '시험이 돌지 않았다');
  });
});

const count = (text, part) => text.split(part).length - 1;
