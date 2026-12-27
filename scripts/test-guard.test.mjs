// scripts/test-guard.mjs 자체 테스트. 임시 git 저장소에 base·head 커밋을 만들어 판정한다.
// 실행: node --test scripts/test-guard.test.mjs

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, test } from 'node:test';
import { findExceptionReasons, findTests, main } from './test-guard.mjs';

const dirs = [];
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function write(cwd, files) {
  for (const [path, text] of Object.entries(files)) {
    const full = join(cwd, path);
    if (text === null) {
      rmSync(full);
      continue;
    }
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text);
  }
}

function commit(cwd, message) {
  git(cwd, 'add', '--all', '.');
  git(cwd, 'commit', '-q', '--allow-empty', '-m', message);
  return git(cwd, 'rev-parse', 'HEAD').trim();
}

/** base 파일로 커밋하고 바꾼 파일로 두 번째 커밋을 만들어 test-guard를 돌린다. */
function run(baseFiles, headFiles, { body = '' } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'test-guard-'));
  dirs.push(cwd);
  git(cwd, 'init', '-q', '-b', 'main');
  git(cwd, 'config', 'user.email', 'guard@example.invalid');
  git(cwd, 'config', 'user.name', 'guard');
  git(cwd, 'config', 'core.autocrlf', 'false');
  write(cwd, baseFiles);
  const base = commit(cwd, 'base');
  write(cwd, headFiles);
  const head = commit(cwd, 'head');
  const logs = [];
  const orig = console.log;
  const origErr = console.error;
  console.log = (...a) => logs.push(a.join(' '));
  console.error = (...a) => logs.push(a.join(' '));
  let code;
  try {
    code = main(['--base', base, '--head', head], { PR_BODY: body }, cwd);
  } finally {
    console.log = orig;
    console.error = origErr;
  }
  return { code, out: logs.join('\n') };
}

/** from을 to로 바꾼다. 바뀌지 않으면 시험 자체가 틀린 것이므로 실패한다. */
function replaced(text, from, to) {
  const out = text.replace(from, to);
  assert.notEqual(out, text, `바꿀 곳을 찾지 못했습니다: ${from}`);
  return out;
}

const RUST = `pub fn parse(s: &str) -> Option<u32> {
    s.parse().ok()
}

pub fn must(s: &str) -> u32 {
    parse(s).unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn helper() -> u32 {
        let v = parse("7").expect("숫자");
        assert!(v > 0);
        assert_ne!(v, 0);
        let w = parse("8").unwrap();
        if w == 0 {
            panic!("0이면 안 된다");
        }
        v
    }

    #[test]
    fn parses_number() {
        // 숫자를 읽는다
        assert_eq!(parse("42"), Some(42));
        assert_ne!(parse("1"), None);
    }

    #[test]
    fn rejects_text() {
        let s = r#"{"a": "}"}"#;
        assert_eq!(parse(s), None, "문자열 안의 }는 괄호가 아니다");
    }

    #[tokio::test]
    async fn async_case() {
        assert_eq!(helper(), 7);
    }

    #[rstest]
    fn param_case() {
        assert!(parse("x").is_none());
    }
}
`;

const TS = `import { describe, expect, it, test } from 'vitest';

describe('묶음', () => {
  it('더한다', () => {
    // 설명
    expect(1 + 1).toBe(2);
  });

  test('템플릿 \${x} 문자열', () => {
    const s = \`a \${'}'} b\`;
    expect(s).toContain('a');
  });

  it.each([1, 2])('값 %i', (n) => {
    expect(n).toBeGreaterThan(0);
  });
});
`;

describe('Rust', () => {
  const base = { 'src-tauri/src/lib.rs': RUST };
  const edit = (from, to) => ({ 'src-tauri/src/lib.rs': replaced(RUST, from, to) });

  test('#[test] 함수를 지우면 위반', () => {
    const r = run(base, edit(/ {4}#\[test\]\n {4}fn rejects_text[\s\S]*?\n {4}\}\n\n/, ''));
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /src-tauri\/src\/lib\.rs:\d+: 테스트 rejects_text/);
  });

  test('#[tokio::test]·#[rstest] 함수를 지우면 위반', () => {
    const r = run(
      base,
      edit(/\n {4}#\[tokio::test\][\s\S]*?fn param_case\(\) \{\n[^\n]*\n {4}\}\n/, '\n'),
    );
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /테스트 async_case/);
    assert.match(r.out, /테스트 param_case/);
  });

  test('테스트 함수 안의 줄을 바꾸면 위반', () => {
    const r = run(base, edit('Some(42)', 'Some(41)'));
    assert.equal(r.code, 1, r.out);
    assert.match(
      r.out,
      /테스트 parses_number의 줄을 지우거나 바꾸거나 더했습니다:\n\s+- \d+: assert_eq!\(parse\("42"\), Some\(42\)\);\n\s+\+ \d+: assert_eq!\(parse\("42"\), Some\(41\)\);/,
    );
  });

  test('테스트 함수 안의 assert_eq! 줄을 지우면 위반', () => {
    const r = run(base, edit('        assert_eq!(parse("42"), Some(42));\n', ''));
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /parses_number/);
  });

  for (const [what, line] of [
    ['assert!', '        assert!(v > 0);\n'],
    ['.expect(', '        let v = parse("7").expect("숫자");\n'],
    ['assert_ne!', '        assert_ne!(v, 0);\n'],
    ['.unwrap(', '        let w = parse("8").unwrap();\n'],
    ['panic!', '            panic!("0이면 안 된다");\n'],
  ]) {
    test(`#[cfg(test)] 모듈의 도우미에서 ${what} 줄을 지우면 위반`, () => {
      const r = run(base, edit(line, ''));
      assert.equal(r.code, 1, r.out);
      assert.match(r.out, /테스트 영역의 함수 helper의 줄을 지우거나 바꾸거나 더했습니다/);
    });
  }

  test('#[cfg(test)] 모듈의 도우미에 return을 끼워 넣으면 위반', () => {
    const r = run(
      base,
      edit('        assert!(v > 0);\n', '        return 7;\n        assert!(v > 0);\n'),
    );
    assert.equal(r.code, 1, r.out);
    assert.match(
      r.out,
      /테스트 영역의 함수 helper의 줄을 지우거나 바꾸거나 더했습니다:\n\s+\+ \d+: return 7;/,
    );
  });

  for (const [what, from, to] of [
    [
      'mod tests 안의 #![cfg(any())]',
      '    use super::*;\n',
      '    #![cfg(any())]\n    use super::*;\n',
    ],
    [
      '테스트 모듈 위의 #[cfg(unix)]',
      '#[cfg(test)]\nmod tests',
      '#[cfg(unix)]\n#[cfg(test)]\nmod tests',
    ],
    [
      '테스트 모듈 위의 #[cfg(not(windows))]',
      '#[cfg(test)]\nmod tests',
      '#[cfg(not(windows))]\n#[cfg(test)]\nmod tests',
    ],
    [
      'mod tests 안의 #![cfg_attr(…)]',
      '    use super::*;\n',
      '    #![cfg_attr(unix, allow(dead_code))]\n    use super::*;\n',
    ],
    [
      '주석을 사이에 둔 #[cfg(not(windows))]',
      '#[cfg(test)]\nmod tests',
      '#[cfg(not(windows))]\n// 설명\n\n#[cfg(test)]\nmod tests',
    ],
    ['#[cfg(test)]를 바꾸기', '#[cfg(test)]\nmod tests', '#[cfg(all(test, unix))]\nmod tests'],
    ['제품 함수 위의 #[cfg(windows)]', 'pub fn must(', '#[cfg(windows)]\npub fn must('],
    [
      '여러 줄 속성의 첫 줄',
      '#[cfg(test)]\nmod tests',
      '#[cfg(\n    unix\n)]\n#[cfg(test)]\nmod tests',
    ],
  ]) {
    test(`테스트가 있는 파일에 cfg 속성을 더하거나 바꾸면 위반: ${what}`, () => {
      const r = run(base, edit(from, to));
      assert.equal(r.code, 1, r.out);
      assert.match(
        r.out,
        /테스트가 있는 파일에 cfg·cfg_attr·ignore·should_panic 속성을 더하거나 바꿨습니다/,
      );
    });
  }

  test('mod tests; 선언 위에 #[cfg(unix)]를 더하면 위반(tests.rs는 그대로)', () => {
    const lib = 'pub fn one() -> u32 {\n    1\n}\n\n#[cfg(test)]\nmod tests;\n';
    const tests = 'use super::*;\n\n#[test]\nfn one_is_one() {\n    assert_eq!(one(), 1);\n}\n';
    const r = run(
      { 'src/lib.rs': lib, 'src/tests.rs': tests },
      {
        'src/lib.rs': lib.replace(
          '#[cfg(test)]\nmod tests;',
          '#[cfg(unix)]\n#[cfg(test)]\nmod tests;',
        ),
      },
    );
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /src\/lib\.rs:5: 테스트가 있는 파일에 cfg/);
  });

  test('테스트가 없는 기존 파일의 cfg 속성은 통과', () => {
    const r = run(
      { 'src/os.rs': 'pub fn a() {}\n' },
      { 'src/os.rs': '#[cfg(windows)]\npub fn a() {}\n' },
    );
    assert.equal(r.code, 0, r.out);
  });

  test('#[ignore]를 더하면 위반', () => {
    const r = run(
      base,
      edit('    #[test]\n    fn parses', '    #[test]\n    #[ignore]\n    fn parses'),
    );
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /건너뛰게 하는 줄을 더했습니다: #\[ignore\]/);
  });

  for (const [what, from, to] of [
    ['return', '        // 숫자를 읽는다\n', '        // 숫자를 읽는다\n        return;\n'],
    [
      'std::process::exit(0)',
      '        // 숫자를 읽는다\n',
      '        // 숫자를 읽는다\n        std::process::exit(0);\n',
    ],
    [
      'if false { … }로 감싸기',
      '        assert_eq!(parse("42"), Some(42));\n        assert_ne!(parse("1"), None);\n',
      '        if false {\n        assert_eq!(parse("42"), Some(42));\n        assert_ne!(parse("1"), None);\n        }\n',
    ],
    [
      '#[should_panic] 속성',
      '    #[test]\n    fn parses',
      '    #[test]\n    #[should_panic]\n    fn parses',
    ],
    [
      '#[test] 위의 #[cfg(any())]',
      '    #[test]\n    fn parses',
      '    #[cfg(any())]\n    #[test]\n    fn parses',
    ],
  ]) {
    test(`기존 테스트에 줄을 끼워 넣으면 위반: ${what}`, () => {
      const r = run(base, edit(from, to));
      assert.equal(r.code, 1, r.out);
      assert.match(r.out, /테스트 parses_number의 줄을 지우거나 바꾸거나 더했습니다/);
    });
  }

  for (const [what, from, to] of [
    [
      '#[cfg_attr(…, ignore)]',
      '    #[test]\n    fn parses',
      '    #[test]\n    #[cfg_attr(all(), ignore)]\n    fn parses',
    ],
    [
      '테스트 모듈의 #[cfg(any())]',
      '#[cfg(test)]\nmod tests',
      '#[cfg(test)]\n#[cfg(any())]\nmod tests',
    ],
    [
      '#[cfg(not(all()))]',
      '#[cfg(test)]\nmod tests',
      '#[cfg(test)]\n#[cfg(not(all()))]\nmod tests',
    ],
  ]) {
    test(`테스트를 끄는 속성을 더하면 위반: ${what}`, () => {
      const r = run(base, edit(from, to));
      assert.equal(r.code, 1, r.out);
      assert.match(r.out, /건너뛰게 하는 줄을 더했습니다/);
    });
  }

  test('#[cfg(test)]를 바꾸면 위반', () => {
    const r = run(base, edit('#[cfg(test)]\nmod tests', '#[cfg(all(test, unix))]\nmod tests'));
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /검증 줄을 지우거나 바꿨습니다: #\[cfg\(test\)\]/);
  });

  test('tests/ 폴더의 도우미 함수를 바꾸면 위반', () => {
    const t = 'fn common() {\n    assert!(true);\n}\n';
    const r = run(
      { 'src-tauri/tests/common.rs': t },
      { 'src-tauri/tests/common.rs': 'fn common() {\n}\n' },
    );
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /src-tauri\/tests\/common\.rs:1: 테스트 영역의 함수 common/);
  });

  test('테스트 영역에서 함수 밖의 검증 줄을 지우면 위반', () => {
    const t = 'const _: () = assert!(1 < 2);\n\nfn common() {}\n';
    const r = run(
      { 'src-tauri/tests/common.rs': t },
      { 'src-tauri/tests/common.rs': '\nfn common() {}\n' },
    );
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /src-tauri\/tests\/common\.rs:1: 검증 줄/);
  });

  test('새 테스트 파일의 조건부 컴파일 속성은 통과', () => {
    const r = run(base, {
      'src-tauri/tests/win.rs': '#![cfg(windows)]\n#[test]\nfn a() {\n    assert!(true);\n}\n',
    });
    assert.equal(r.code, 0, r.out);
  });

  test('테스트 밖 제품 코드의 .unwrap( 삭제는 통과', () => {
    const r = run(base, edit('parse(s).unwrap()', 'parse(s).unwrap_or(0)'));
    assert.equal(r.code, 0, r.out);
  });

  test('새 테스트를 더하면 통과', () => {
    const r = run(
      base,
      edit(
        '\n    #[rstest]',
        '\n    #[test]\n    fn new_case() {\n        assert!(true);\n    }\n\n    #[rstest]',
      ),
    );
    assert.equal(r.code, 0, r.out);
  });

  test('주석만 바꾸면 통과', () => {
    const r = run(base, edit('// 숫자를 읽는다', '// 10진수 숫자를 읽는다'));
    assert.equal(r.code, 0, r.out);
  });

  test('문자열 안의 괄호와 수명 표시가 범위를 깨지 않는다', () => {
    const src =
      "#[test]\nfn a<'x>() {\n    let s = \"}}\";\n    let c = '{';\n    assert_eq!(s.len(), 2);\n}\n\n#[test]\nfn b() {\n    assert!(true);\n}\n";
    const { tests } = findTests(src, 'rust', 'src/lib.rs');
    assert.deepEqual(
      tests.map((t) => [t.name, t.start, t.end]),
      [
        ['a', 1, 6],
        ['b', 8, 11],
      ],
    );
  });
});

describe('TypeScript', () => {
  const base = { 'src/a.test.ts': TS };
  const edit = (from, to) => ({ 'src/a.test.ts': replaced(TS, from, to) });

  test('it(을 지우면 위반', () => {
    const r = run(base, edit(/ {2}it\('더한다'[\s\S]*?\n {2}\}\);\n\n/, ''));
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /테스트 더한다을\(를\) 지우거나/);
  });

  test('test( 본문의 줄을 바꾸면 위반', () => {
    const r = run(base, edit("toContain('a')", "toContain('b')"));
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /테스트 템플릿/);
  });

  test('expect( 줄을 지우면 위반', () => {
    const r = run(base, edit('    expect(1 + 1).toBe(2);\n', ''));
    assert.equal(r.code, 1, r.out);
  });

  test('expect( 줄을 if (false)로 감싸면 위반', () => {
    const r = run(
      base,
      edit('    expect(1 + 1).toBe(2);\n', '    if (false) {\n    expect(1 + 1).toBe(2);\n    }\n'),
    );
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /테스트 더한다의 줄을 지우거나 바꾸거나 더했습니다/);
  });

  for (const [what, from, to] of [
    ['.skip', "  it('더한다'", "  it.skip('더한다'"],
    ['.only', "  test('템플릿", "  test.only('템플릿"],
    ['xit', "  it('더한다'", "  xit('더한다'"],
    ['xtest', "  test('템플릿", "  xtest('템플릿"],
    ['xdescribe', "describe('묶음'", "xdescribe('묶음'"],
    ['describe.concurrent.skip', "describe('묶음'", "describe.concurrent.skip('묶음'"],
    ['it.sequential.only', "  it('더한다'", "  it.sequential.only('더한다'"],
    ['test.fails', "  test('템플릿", "  test.fails('템플릿"],
    ['it.todo', "  it('더한다'", "  it.todo('더한다'"],
    ['it.each([]).skip', '  it.each([1, 2])', '  it.each([1, 2]).skip'],
  ]) {
    test(`${what}를 더하면 위반`, () => {
      const r = run(base, edit(from, to));
      assert.equal(r.code, 1, r.out);
      assert.match(r.out, /건너뛰게 하는 줄을 더했습니다/);
    });
  }

  test('새 테스트를 더하면 통과', () => {
    const r = run(
      base,
      edit('});\n', "});\n\nit('새 테스트', () => {\n  expect(2).toBe(2);\n});\n"),
    );
    assert.equal(r.code, 0, r.out);
  });

  test('이름이 문자열이 아닌 테스트는 위에 줄을 더해도 통과하고, 지우거나 바꾸면 위반', () => {
    const named = 'test(JSON.stringify(body), () => {\n  expect(check(body)).toBe(1);\n});\n';
    const check = (head) => run({ 'src/a.test.ts': named }, { 'src/a.test.ts': head }).code;
    assert.equal(check(`import { check } from './check';\n\n${named}`), 0);
    assert.equal(check(replaced(named, 'toBe(1)', 'toBe(0)')), 1);
    assert.equal(check("import { check } from './check';\n"), 1);
  });

  test('테스트 파일이 아닌 TS의 expect 삭제는 보지 않는다', () => {
    const r = run({ 'src/x.ts': 'expect(1);\n' }, { 'src/x.ts': '\n' });
    assert.equal(r.code, 0, r.out);
  });
});

describe('고정 파일', () => {
  test('tests/fixtures 아래 파일을 바꾸면 위반', () => {
    const r = run({ 'tests/fixtures/a.txt': '가\n' }, { 'tests/fixtures/a.txt': '나\n' });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /tests\/fixtures\/a\.txt: 테스트 고정 파일을 바꿨습니다/);
  });

  test('tests/fixtures 아래 파일을 지우면 위반', () => {
    const r = run(
      { 'crates/x/tests/fixtures/a.txt': '가\n' },
      { 'crates/x/tests/fixtures/a.txt': null, 'keep.txt': '1\n' },
    );
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /고정 파일을 지웠습니다/);
  });

  test('새 고정 파일을 더하면 통과', () => {
    const r = run({ 'tests/fixtures/a.txt': '가\n' }, { 'tests/fixtures/b.txt': '나\n' });
    assert.equal(r.code, 0, r.out);
  });
});

describe('화면 시험', () => {
  const HELPER = 'tests/ui/screens.ts';
  const helper = `export function check(page) {
  const errors = [];
  expect(errors).toEqual([]);
}
`;

  test('기준 이미지를 바꾸거나 지우면 위반, 더하면 통과', () => {
    const base = { 'tests/ui/baseline/a.png': 'old', 'tests/ui/baseline/b.png': 'old' };
    const { code, out } = run(base, {
      'tests/ui/baseline/a.png': 'new',
      'tests/ui/baseline/b.png': null,
    });
    assert.equal(code, 1);
    assert.match(out, /a\.png: 스크린샷 기준 이미지를 바꿨습니다/);
    assert.match(out, /b\.png: 스크린샷 기준 이미지를 지웠습니다/);
    assert.equal(run(base, { 'tests/ui/baseline/c.png': 'new' }).code, 0);
  });

  test('이름에 .test.가 없는 도우미의 expect( 줄을 지워도 위반', () => {
    const changed = replaced(helper, '  expect(errors).toEqual([]);\n', '');
    assert.equal(run({ [HELPER]: helper }, { [HELPER]: changed }).code, 1);
  });

  test('시험용 페이지(tests/ui/pages/)는 보지 않는다', () => {
    const page = 'tests/ui/pages/app.ts';
    assert.equal(run({ [page]: helper }, { [page]: '' }).code, 0);
  });

  for (const line of [
    'await new AxeBuilder({ page }).disableRules(["color-contrast"]).analyze();',
    'await new AxeBuilder({ page }).exclude(".panel").analyze();',
    'test.fixme(true);',
  ]) {
    test(`검사를 빼는 줄을 더하면 위반: ${line}`, () => {
      const changed = replaced(helper, '}\n', `}\n${line}\n`);
      const { code, out } = run({ [HELPER]: helper }, { [HELPER]: changed });
      assert.equal(code, 1);
      assert.match(out, /건너뛰게 하는 줄/);
    });
  }
});

describe('예외 표기', () => {
  const base = { 'src/a.test.ts': TS };
  const head = { 'src/a.test.ts': replaced(TS, '    expect(1 + 1).toBe(2);\n', '') };

  test('줄 맨 앞의 예외 표기와 사유가 있으면 통과하고 사유를 남긴다', () => {
    const r = run(base, head, { body: '변경\n\n테스트 기대값 변경: 덧셈 규칙을 바꿨다' });
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /테스트 기대값 변경: 덧셈 규칙을 바꿨다/);
  });

  test('목록 기호 뒤의 예외 표기도 인정한다', () => {
    const r = run(base, head, { body: '- 테스트 기대값 변경: 사유' });
    assert.equal(r.code, 0, r.out);
  });

  test('사유가 비었거나 자리표시면 위반', () => {
    assert.equal(run(base, head, { body: '테스트 기대값 변경:' }).code, 1);
    assert.equal(run(base, head, { body: '테스트 기대값 변경: <사유>' }).code, 1);
  });

  test('줄 중간에 있거나 HTML 주석 안에 있으면 세지 않는다', () => {
    assert.deepEqual(findExceptionReasons('설명 중 테스트 기대값 변경: 사유'), []);
    assert.deepEqual(findExceptionReasons('<!-- 테스트 기대값 변경: 사유 -->'), []);
  });
});

describe('사용법', () => {
  test('인자가 틀리면 종료 코드 2', () => {
    const logs = [];
    const orig = console.error;
    console.error = (...a) => logs.push(a.join(' '));
    try {
      assert.equal(main(['--base', 'x'], {}, process.cwd()), 2);
      assert.equal(main(['--what'], {}, process.cwd()), 2);
    } finally {
      console.error = orig;
    }
  });

  test('없는 커밋이면 종료 코드 2', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'test-guard-'));
    dirs.push(cwd);
    git(cwd, 'init', '-q');
    const orig = console.error;
    console.error = () => {};
    try {
      assert.equal(main(['--base', 'deadbeef', '--head', 'cafebabe'], {}, cwd), 2);
    } finally {
      console.error = orig;
    }
  });
});
