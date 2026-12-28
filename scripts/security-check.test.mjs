// 보안 경계 검사 자체 테스트(#23). 저장소의 실제 설정을 한 곳씩 바꿔 실패하는지 본다.
// 실행: node --test scripts/security-check.test.mjs

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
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
    [
      '브라우저 단축키 설정을 뺌',
      (a) => delete a.windows[0].browserAcceleratorKeys,
      'browserAcceleratorKeys',
    ],
    [
      '브라우저 단축키를 켬',
      (a) => (a.windows[0].browserAcceleratorKeys = true),
      'browserAcceleratorKeys',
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

describe('린트를 끄지 않는 글은 통과한다', () => {
  for (const body of [
    'let list = file.expect("warnings 목록을 읽는다");',
    'fn main() { list.expect(warnings); }',
    '// #[allow(warnings)]는 쓰지 않는다',
    '/* #![allow(clippy::all)] */',
    '/// `#[allow(clippy::disallowed_methods)]`는 update.rs에만 단다.',
    '#[allow(dead_code, reason = "warnings")]',
    '#[doc = "#[allow(warnings)]"]',
    'let text = r#"#[allow(warnings)] "따옴표""#;',
    '#[deny(warnings, clippy::all)]',
  ]) {
    test(`Rust: ${body}`, () => {
      assert.deepEqual(lintExceptionProblems([['src-tauri/src/os.rs', `${body}\n`]]), []);
    });
  }

  for (const body of [
    '[lints.clippy]\nneedless_return = "allow" # style',
    "[lints.rust]\nunexpected_cfgs = { level = 'warn', check-cfg = ['cfg(all)'] }",
    "[lints.rust.unexpected_cfgs]\nlevel = 'warn'\ncheck-cfg = [\n  'cfg(all)',\n]",
    '[features] # lints\nall = []',
  ]) {
    test(`Cargo.toml: ${JSON.stringify(body)}`, () => {
      assert.deepEqual(cargoLintProblems([['Cargo.toml', `${body}\n`]]), []);
    });
  }
});

describe('글자와 섞여 있어도 끄는 속성은 실패한다', () => {
  for (const body of [
    `fn f<'a>(x: &'a str) { x == '"'; }\n#[allow(warnings)]\nfn g() { "끝"; }`,
    '/* 설명 */ #[allow(clippy::all)] // 까닭',
    '#[allow(\n    // 까닭\n    clippy::disallowed_types,\n)]',
    '#[allow(dead_code, reason = "a)]")]\n#![expect(clippy::style, reason = "b")]',
  ]) {
    test(JSON.stringify(body), () => {
      assert.equal(lintExceptionProblems([['src-tauri/src/os.rs', body]]).length, 1);
    });
  }
});

describe('스크립트 실행', () => {
  const script = fileURLToPath(new URL('./security-check.mjs', import.meta.url));

  // cargo는 의존성 목록만 답하는 가짜를 쓴다. 진짜는 크레이트를 모두 내려받는다.
  // 가짜는 node를 cargo라는 이름으로 부르는 것이다. 점검이 `cargo tree …`를 부르면 node가 임시 저장소의
  // tree 파일을 실행한다. Windows는 이름만 적은 프로그램을 .exe에서만 찾아 셸 스크립트를 건너뛰고 진짜
  // cargo를 부르므로(#139) node 실행 파일을 복사한다. 파일이 커서 한 번만 한다.
  const bin = mkdtempSync(join(tmpdir(), 'security-check-bin-'));
  if (process.platform === 'win32') {
    cpSync(process.execPath, join(bin, 'cargo.exe'));
  } else {
    const cargo = `#!/bin/sh\nexec "${process.execPath}" "$@"\n`;
    writeFileSync(join(bin, 'cargo'), cargo, { mode: 0o755 });
  }
  after(() => rmSync(bin, { recursive: true, force: true, maxRetries: 5 }));

  /** 저장소의 설정만 옮긴 임시 저장소에서 `change`로 바꾼 뒤 스크립트를 돌린다. */
  function run(change) {
    const dir = mkdtempSync(join(tmpdir(), 'security-check-'));
    try {
      const put = (path, body) => {
        mkdirSync(dirname(join(dir, path)), { recursive: true });
        writeFileSync(join(dir, path), body);
      };
      for (const path of ['tauri.conf.json', 'capabilities', 'src/ipc/command_names.rs']) {
        cpSync(new URL(path, root), join(dir, 'src-tauri', path), { recursive: true });
      }
      put('Cargo.toml', '[workspace]\n');
      put('src/main.ts', 'export {};\n');
      put(
        'tree',
        "process.stdout.write(process.getBuiltinModule('node:fs').readFileSync('bin/tree'));\n",
      );
      put('bin/tree', '0 moon-page v0.1.0\n1 ureq v3.0.0\n');
      spawnSync('git', ['init', '--quiet'], { cwd: dir });
      spawnSync('git', ['add', '.'], { cwd: dir });
      change({ put, append: (path, body) => appendFileSync(join(dir, path), body), dir });
      const env = { ...process.env, PATH: bin + delimiter + process.env.PATH };
      const { status, stderr } = spawnSync(process.execPath, [script], {
        cwd: dir,
        env,
        encoding: 'utf8',
      });
      return { status, stderr };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  test('정한 값과 같으면 0으로 끝난다', () => {
    assert.deepEqual(
      run(() => {}),
      { status: 0, stderr: '' },
    );
  });

  // 검사를 부르는 줄을 하나라도 지우면 그 검사의 시험이 실패한다.
  for (const [name, change, found] of [
    [
      '설정',
      ({ put }) => {
        const conf = JSON.parse(read('tauri.conf.json'));
        conf.app.withGlobalTauri = true;
        put('src-tauri/tauri.conf.json', JSON.stringify(conf));
      },
      'withGlobalTauri',
    ],
    [
      '덮어쓰는 설정 파일',
      ({ put }) => put('src-tauri/tauri.windows.conf.json', '{}'),
      'tauri.windows.conf.json',
    ],
    [
      'capabilities',
      ({ put }) => put('src-tauri/capabilities/extra.json', '{}'),
      'capabilities/extra.json',
    ],
    ['의존성', ({ append }) => append('bin/tree', '1 reqwest v0.12.0\n'), 'moon-page → reqwest'],
    [
      'Rust 린트 예외',
      ({ put }) => put('src-tauri/src/os.rs', '#![allow(warnings)]\n'),
      'src-tauri/src/os.rs',
    ],
    [
      'Cargo.toml의 린트',
      ({ append }) => append('Cargo.toml', '[workspace.lints.clippy]\nall = "allow"\n'),
      'Cargo.toml',
    ],
    [
      'eslint-disable',
      ({ append }) => append('src/main.ts', '/* eslint-disable */\n'),
      'src/main.ts',
    ],
  ]) {
    test(`${name}: 어긋나면 1로 끝나고 어디인지 알린다`, () => {
      const { status, stderr } = run(change);
      assert.equal(status, 1, stderr);
      assert.ok(stderr.includes(found), stderr);
      assert.equal(stderr.match(/^- /gm).length, 1, stderr);
    });
  }

  for (const [name, change] of [
    ['cargo tree', ({ put }) => put('tree', 'process.exit(101);\n')],
    ['git ls-files', ({ dir }) => rmSync(join(dir, '.git'), { recursive: true })],
  ]) {
    test(`${name}가 실패하면 통과시키지 않고 2로 끝난다`, () => {
      const { status, stderr } = run(change);
      assert.equal(status, 2, stderr);
      assert.ok(stderr.includes(`${name} 실행에 실패했습니다.`), stderr);
    });
  }

  test('지우고 스테이징하지 않은 파일은 건너뛴다', () => {
    const result = run(({ dir }) => rmSync(join(dir, 'src/main.ts')));
    assert.deepEqual(result, { status: 0, stderr: '' });
  });
});
