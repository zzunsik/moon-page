// 보안 경계 검사 자체 테스트(#23). 저장소의 실제 설정을 한 곳씩 바꿔 실패하는지 본다.
// 실행: node --test scripts/security-check.test.mjs

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import {
  capabilityProblems,
  cargoLintProblems,
  commandNames,
  configProblems,
  dependencyProblems,
  eslintDisableProblems,
  extraConfigProblems,
  lintExceptionProblems,
} from './security-check.mjs';

const root = new URL('../src-tauri/', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

describe('tauri.conf.json', () => {
  const problemsAfter = (change) => {
    const conf = JSON.parse(read('tauri.conf.json'));
    change(conf.app);
    return configProblems(conf);
  };

  test('지금 설정은 통과한다', () => {
    assert.deepEqual(
      problemsAfter(() => {}),
      [],
    );
  });

  for (const [name, change, key] of [
    ['csp의 원격 출처', (a) => (a.security.csp['img-src'] += ' https://example.com'), 'csp'],
    ['csp의 새 지시어', (a) => (a.security.csp['frame-src'] = 'https:'), 'csp'],
    ['csp에서 지시어를 뺌', (a) => delete a.security.csp['script-src'], 'csp'],
    ['csp를 없앰', (a) => delete a.security.csp, 'csp'],
    ['devCsp의 원격 출처', (a) => (a.security.devCsp['connect-src'] += ' ws://a.test'), 'devCsp'],
    ['에셋 프로토콜', (a) => (a.security.assetProtocol = { enable: true }), 'assetProtocol'],
    [
      'CSP 자동 수정 끄기',
      (a) => (a.security.dangerousDisableAssetCspModification = true),
      'dangerousDisableAssetCspModification',
    ],
    ['설정에 바로 쓴 capability', (a) => a.security.capabilities.push({}), 'capabilities'],
    ['withGlobalTauri', (a) => (a.withGlobalTauri = true), 'withGlobalTauri'],
    ['창의 원격 주소', (a) => (a.windows[0].url = 'https://example.com'), 'url'],
    [
      'WebView2 인자를 뺌',
      (a) => delete a.windows[0].additionalBrowserArgs,
      'additionalBrowserArgs',
    ],
    [
      'WebView2 인자를 더함',
      (a) => (a.windows[0].additionalBrowserArgs += ' --enable-features=msSmartScreenProtection'),
      'additionalBrowserArgs',
    ],
  ]) {
    test(`${name}: 실패한다`, () => {
      const problems = problemsAfter(change);
      assert.equal(problems.length, 1);
      assert.ok(problems[0].includes(key), problems[0]);
    });
  }

  test('덮어쓰는 설정 파일은 실패한다', () => {
    assert.deepEqual(extraConfigProblems(readdirSync(root)), []);
    assert.equal(
      extraConfigProblems(['tauri.conf.json', 'tauri.windows.conf.json', 'Cargo.toml']).length,
      1,
    );
  });
});

describe('capabilities', () => {
  const files = readdirSync(new URL('capabilities/', root));
  const commands = commandNames(read('src/ipc/command_names.rs'));
  const capability = () => JSON.parse(read('capabilities/default.json'));

  test('지금 설정은 통과하고 앱 명령이 하나 이상이다', () => {
    assert.ok(commands.includes('app_info'), '명령 목록을 읽지 못했습니다');
    assert.deepEqual(capabilityProblems(files, capability(), commands), []);
  });

  for (const permission of [
    'core:default',
    'dialog:allow-open',
    { identifier: 'fs:allow-read', allow: [{ path: '$HOME/**' }] },
  ]) {
    test(`앱 명령이 아닌 권한은 실패한다: ${JSON.stringify(permission)}`, () => {
      const changed = capability();
      changed.permissions.push(permission);
      const problems = capabilityProblems(files, changed, commands);
      assert.equal(problems.length, 1);
      assert.ok(problems[0].includes(JSON.stringify(permission)), problems[0]);
    });
  }

  test('명령 목록과 어긋나거나 다른 창·원격 주소·파일을 더하면 실패한다', () => {
    const count = (change, names = files, list = commands) =>
      capabilityProblems(names, { ...capability(), ...change }, list).length;
    assert.equal(count({ permissions: [] }), commands.length);
    assert.equal(count({}, files, [...commands, 'new_command']), 1);
    assert.equal(count({ windows: ['*'] }), 1);
    assert.equal(count({ remote: { urls: ['https://example.com'] } }), 1);
    assert.equal(count({}, [...files, 'extra.toml']), 1);
  });
});

describe('의존성', () => {
  const tree = (...lines) => lines.map((line) => `${line} v1.0.0\n`).join('');

  test('moon-page가 쓰는 ureq만 통과한다', () => {
    assert.deepEqual(dependencyProblems(tree('0 moon-page', '1 ureq', '2 rustls', '1 log')), []);
  });

  test('다른 경로로 들어온 네트워크 크레이트는 실패한다', () => {
    assert.deepEqual(
      dependencyProblems(tree('0 moon-page', '1 ureq', '1 tauri', '2 reqwest', '3 hyper', '1 log')),
      [
        '네트워크 크레이트를 의존합니다: tauri → reqwest',
        '네트워크 크레이트를 의존합니다: reqwest → hyper',
      ],
    );
    assert.deepEqual(dependencyProblems(tree('0 moon-page', '0 moon-library', '1 ureq')), [
      '네트워크 크레이트를 의존합니다: moon-library → ureq',
    ]);
  });

  test('의존성 목록을 읽지 못하면 실패한다', () => {
    assert.equal(dependencyProblems('').length, 1);
  });
});

test('네트워크 금지 린트는 update.rs에서만 끌 수 있다', () => {
  const body = '#[allow(clippy::disallowed_methods)]';
  assert.deepEqual(lintExceptionProblems([['src-tauri/src/update.rs', body]]), []);
  assert.equal(lintExceptionProblems([['src-tauri/src/os.rs', body]]).length, 1);
  assert.equal(lintExceptionProblems([['src-tauri/src/os.rs', 'fn main() {}']]).length, 0);
});

test('앱 화면을 원격에서 불러오는 설정은 실패한다', () => {
  for (const key of ['frontendDist', 'devUrl']) {
    for (const value of ['https://a.test', undefined]) {
      const conf = JSON.parse(read('tauri.conf.json'));
      conf.build[key] = value;
      const problems = configProblems(conf);
      assert.equal(problems.length, 1, `${key}: ${value}`);
      assert.ok(problems[0].includes(`build.${key}`), problems[0]);
    }
  }
});

describe('네트워크 금지 린트를 통째로 끄기', () => {
  for (const body of [
    '#[allow(warnings)]',
    '#![allow(warnings)]',
    '#[expect(dead_code, warnings)]',
    '#[cfg_attr(windows, allow(\n    warnings,\n))]',
  ]) {
    test(`실패한다: ${JSON.stringify(body)}`, () => {
      assert.equal(lintExceptionProblems([['src-tauri/src/os.rs', body]]).length, 1);
      assert.deepEqual(lintExceptionProblems([['src-tauri/src/update.rs', body]]), []);
    });
  }

  test('다른 린트를 끄거나 warnings라는 말만 있으면 통과한다', () => {
    const body = '// warnings\n#[allow(dead_code)]\nfn warnings() {}\n';
    assert.deepEqual(lintExceptionProblems([['src-tauri/src/os.rs', body]]), []);
  });
});

describe('Cargo.toml의 [lints]', () => {
  for (const body of [
    '[workspace.lints.clippy]\ndisallowed_methods = "allow"',
    '[lints.clippy]\ndisallowed-types = { level = "allow", priority = 1 }',
    '[lints.clippy.disallowed_methods]\nlevel = "allow"',
    '[workspace.lints]\nclippy.style = "allow"',
    '[workspace]\nlints.clippy.all = "allow"',
    '[lints]\nrust = { warnings = "allow" }',
    '[lints.rust] # 설명\n"warnings" = "allow"',
  ]) {
    test(`실패한다: ${JSON.stringify(body)}`, () => {
      const problems = cargoLintProblems([['Cargo.toml', `${body}\n`]]);
      assert.equal(problems.length, 1);
      assert.ok(problems[0].startsWith('Cargo.toml: '), problems[0]);
    });
  }

  test('지금 설정, 다른 린트, 다른 절의 같은 이름은 통과한다', () => {
    const rootCargo = readFileSync(new URL('../Cargo.toml', import.meta.url), 'utf8');
    for (const body of [
      rootCargo,
      read('Cargo.toml'),
      '[lints.clippy]\n# all = "allow"\nneedless_return = "allow"\n\n[features]\nall = []\n',
    ]) {
      assert.deepEqual(cargoLintProblems([['Cargo.toml', body]]), []);
    }
  });
});

describe('src/의 eslint-disable', () => {
  for (const body of [
    "// eslint-disable-next-line no-restricted-globals\nfetch('/a');",
    "fetch('/a'); // eslint-disable-line no-restricted-globals -- 사유",
    '/* eslint-disable no-console, no-restricted-properties */',
    '/* eslint-disable\n   no-restricted-globals */',
    '<!-- eslint-disable-next-line no-restricted-globals -->',
    '/* eslint-disable */',
    '// eslint-disable-next-line -- 사유',
  ]) {
    test(`실패한다: ${JSON.stringify(body)}`, () => {
      const problems = eslintDisableProblems([['src/main.ts', `${body}\n`]]);
      assert.equal(problems.length, 1);
      assert.ok(problems[0].startsWith('src/main.ts: '), problems[0]);
    });
  }

  test('네트워크 규칙이 아닌 것만 끄면 통과한다', () => {
    for (const body of [
      '// eslint-disable-next-line no-console\nconsole.log(1);',
      '/* eslint-disable no-console -- no-restricted-globals와 관계없다 */',
      "// no-restricted-globals 규칙이 막는다\nconst a = 'eslint-disable';",
    ]) {
      assert.deepEqual(eslintDisableProblems([['src/main.ts', `${body}\n`]]), []);
    }
  });
});
