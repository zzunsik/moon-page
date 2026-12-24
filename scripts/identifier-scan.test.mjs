// scripts/identifier-scan.mjs와 .githooks/pre-push 자체 테스트.
// 임시 저장소와 임시 bare 원격만 쓰고, 금지어는 모두 지어낸 값이다.
// 실행: node --test scripts/identifier-scan.test.mjs

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, test } from 'node:test';
import { main, parseDenylist } from './identifier-scan.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// 지어낸 금지어. 실제 사람·경로와 관계없다.
const NAME = 'Qorvelin Tasp';
const PATH = 'C:\\Users\\qorvelin';
// 브랜치·파일 이름에 쓸 수 있는 모양(공백 없음)
const SLUG = 'qorvelin-tasp';
// 한글 금지어(NFC)
const HANGUL = '겨울숲고양이';
const DENYLIST = `# 주석 줄\n\n  ${NAME}  \n${PATH}\n${SLUG}\n${HANGUL}\n`;
const ZERO = '0'.repeat(40);

const dirs = [];
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function tmp(prefix) {
  const d = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(d);
  return d;
}

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function listFile(text = DENYLIST) {
  const p = join(tmp('denylist-'), 'list.txt');
  writeFileSync(p, text);
  return p;
}

function newRepo() {
  const cwd = tmp('identifier-scan-');
  git(cwd, 'init', '-q', '-b', 'main');
  git(cwd, 'config', 'user.email', 'scan@example.invalid');
  git(cwd, 'config', 'user.name', 'scan');
  git(cwd, 'config', 'core.autocrlf', 'false');
  return cwd;
}

function commit(cwd, files, message = 'change') {
  for (const [path, content] of Object.entries(files)) {
    const full = join(cwd, path);
    if (content === null) {
      rmSync(full);
      continue;
    }
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  git(cwd, 'add', '--all', '.');
  git(cwd, 'commit', '-q', '--allow-empty', '-m', message);
  return git(cwd, 'rev-parse', 'HEAD').trim();
}

function run(cwd, argv, { list = listFile(), stdin } = {}) {
  const logs = [];
  const orig = console.log;
  const origErr = console.error;
  console.log = (...a) => logs.push(a.join(' '));
  console.error = (...a) => logs.push(a.join(' '));
  let code;
  try {
    code = main(argv, { MOON_PAGE_DENYLIST: list }, cwd, stdin);
  } finally {
    console.log = orig;
    console.error = origErr;
  }
  return { code, out: logs.join('\n') };
}

/** 출력에 금지어(어떤 대소문자·구분자로도)가 없는지 본다. */
function assertNoTerm(out) {
  const n = out.toLowerCase().replace(/\\+/g, '/');
  for (const t of parseDenylist(DENYLIST)) assert.ok(!n.includes(t), '출력에 금지어가 찍혔습니다');
  assert.ok(!n.includes('qorvelin'), '출력에 금지어 일부가 찍혔습니다');
  assert.ok(!out.normalize('NFKC').includes(HANGUL), '출력에 한글 금지어가 찍혔습니다');
}

const pushLine = (local, remote = ZERO) => `refs/heads/main ${local} refs/heads/main ${remote}\n`;

describe('금지어 목록', () => {
  test('빈 줄·공백·주석 줄은 금지어가 아니고, 대소문자와 경로 구분자를 맞춘다', () => {
    assert.deepEqual(parseDenylist('\n   \n# 설명\n  가나  \nA\\\\B\n'), ['가나', 'a/b']);
  });

  test('목록 파일이 없으면 막고(종료 코드 1) 만드는 법을 알린다', () => {
    const cwd = newRepo();
    const sha = commit(cwd, { 'a.txt': '깨끗\n' });
    const missing = join(tmp('denylist-'), 'none.txt');
    const r = run(cwd, ['--pre-push', 'origin'], { list: missing, stdin: pushLine(sha) });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /금지어 목록 파일이 없습니다/);
    assert.match(r.out, /MOON_PAGE_DENYLIST/);
    assert.match(r.out, /push를 막습니다/);
  });

  test('BOM 있는 UTF-16 목록 파일도 읽는다', () => {
    const cwd = newRepo();
    const sha = commit(cwd, { 'a.txt': `${NAME}\n` });
    const p = join(tmp('denylist-'), 'utf16.txt');
    writeFileSync(
      p,
      Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`${NAME}\r\n`, 'utf16le')]),
    );
    const r = run(cwd, ['--pre-push'], { list: p, stdin: pushLine(sha) });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /금지어가 나온 곳 1건/);
  });

  test('BOM 없이 NUL이 있는 목록 파일은 조용히 통과하지 않고 막는다', () => {
    const cwd = newRepo();
    const sha = commit(cwd, { 'a.txt': '깨끗\n' });
    const p = join(tmp('denylist-'), 'nul.txt');
    writeFileSync(p, Buffer.from(`${NAME}\n`, 'utf16le'));
    const r = run(cwd, ['--pre-push'], { list: p, stdin: pushLine(sha) });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /인코딩을 읽을 수 없습니다/);
  });

  test('목록 파일에 금지어가 하나도 없으면 막는다', () => {
    const cwd = newRepo();
    const sha = commit(cwd, { 'a.txt': '깨끗\n' });
    const r = run(cwd, ['--pre-push'], { list: listFile('# 주석만\n\n'), stdin: pushLine(sha) });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /비었습니다/);
  });
});

describe('pre-push 범위', () => {
  test('더한 줄의 금지어는 막고 파일:줄과 커밋 해시만 찍는다', () => {
    const cwd = newRepo();
    const sha = commit(cwd, { 'docs/a.md': `첫 줄\n작성: ${NAME}\n` });
    const r = run(cwd, ['--pre-push', 'origin'], { stdin: pushLine(sha) });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, new RegExp(`docs/a\\.md:2 \\(커밋 ${sha.slice(0, 12)}\\)`));
    assertNoTerm(r.out);
  });

  for (const [what, text] of [
    ['대문자', NAME.toUpperCase()],
    ['슬래시 경로', 'C:/Users/qorvelin/books'],
    ['이스케이프된 역슬래시', JSON.stringify('C:\\Users\\qorvelin\\books')],
  ]) {
    test(`표기가 달라도(${what}) 잡는다`, () => {
      const cwd = newRepo();
      const sha = commit(cwd, { 'config.json': `{\n  "path": ${JSON.stringify(text)}\n}\n` });
      const r = run(cwd, ['--pre-push', 'origin'], { stdin: pushLine(sha) });
      assert.equal(r.code, 1, r.out);
      assert.match(r.out, /config\.json:2/);
      assertNoTerm(r.out);
    });
  }

  test('커밋 메시지에만 있으면 커밋 해시만 찍는다', () => {
    const cwd = newRepo();
    const sha = commit(cwd, { 'a.txt': '깨끗\n' }, `고침\n\n${NAME} 요청`);
    const r = run(cwd, ['--pre-push', 'origin'], { stdin: pushLine(sha) });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, new RegExp(`커밋 ${sha.slice(0, 12)} 메시지`));
    assertNoTerm(r.out);
  });

  test('파일 경로에 있으면 경로를 찍지 않고 커밋만 알린다', () => {
    const cwd = newRepo();
    const sha = commit(cwd, { 'notes/qorvelin tasp.txt': '내용\n' });
    const r = run(cwd, ['--pre-push', 'origin'], { stdin: pushLine(sha) });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /의 파일 경로/);
    assertNoTerm(r.out);
  });

  test('넣었다가 다음 커밋에서 지워도 기록에 남으므로 막는다', () => {
    const cwd = newRepo();
    const first = commit(cwd, { 'a.txt': `${NAME}\n` });
    const second = commit(cwd, { 'a.txt': '깨끗\n' });
    const r = run(cwd, ['--pre-push', 'origin'], { stdin: pushLine(second) });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, new RegExp(`a\\.txt:1 \\(커밋 ${first.slice(0, 12)}\\)`));
  });

  test('원격에 이미 있는 커밋은 다시 보지 않는다(원격 sha..로컬 sha)', () => {
    const cwd = newRepo();
    const old = commit(cwd, { 'a.txt': `${NAME}\n` });
    const next = commit(cwd, { 'b.txt': '깨끗\n' });
    const r = run(cwd, ['--pre-push', 'origin'], { stdin: pushLine(next, old) });
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /push할 커밋 1개/);
  });

  test('금지어가 든 줄을 지우는 커밋은 통과한다', () => {
    const cwd = newRepo();
    const old = commit(cwd, { 'a.txt': `${NAME}\n깨끗\n` });
    const next = commit(cwd, { 'a.txt': '깨끗\n' });
    assert.equal(run(cwd, ['--pre-push'], { stdin: pushLine(next, old) }).code, 0);
  });

  test('원격 브랜치 삭제는 볼 커밋이 없다', () => {
    const cwd = newRepo();
    commit(cwd, { 'a.txt': `${NAME}\n` });
    const r = run(cwd, ['--pre-push'], {
      stdin: `(delete) ${ZERO} refs/heads/x ${'1'.repeat(40)}\n`,
    });
    assert.equal(r.code, 0, r.out);
  });

  test('바이너리 파일의 내용은 보지 않는다', () => {
    const cwd = newRepo();
    const sha = commit(cwd, {
      'img.bin': Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from(NAME)]),
    });
    assert.equal(run(cwd, ['--pre-push'], { stdin: pushLine(sha) }).code, 0);
  });

  for (const [what, content] of [
    ['바이너리 파일', Buffer.from([0, 1, 2, 3])],
    ['빈 파일', ''],
  ]) {
    test(`이름에 금지어가 든 ${what}도 막는다(diff에 +++ 줄이 없는 경우)`, () => {
      const cwd = newRepo();
      const sha = commit(cwd, { 'books/Qorvelin-Tasp.epub': content });
      const r = run(cwd, ['--pre-push', 'origin'], { stdin: pushLine(sha) });
      assert.equal(r.code, 1, r.out);
      assert.match(r.out, new RegExp(`커밋 ${sha.slice(0, 12)}의 파일 경로 1개`));
      assertNoTerm(r.out);
    });
  }

  test('-text -diff 속성 파일(tests/fixtures)의 텍스트 내용도 본다', () => {
    const cwd = newRepo();
    const sha = commit(cwd, {
      '.gitattributes': 'tests/fixtures/** -text -diff\n*.dat binary\n',
      'tests/fixtures/s.txt': `첫 줄\n${NAME}\n`,
      'data/x.dat': `${SLUG}\n`,
    });
    const r = run(cwd, ['--pre-push', 'origin'], { stdin: pushLine(sha) });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /tests\/fixtures\/s\.txt:2 \(커밋/);
    assert.match(r.out, /data\/x\.dat:1 \(커밋/);
    assertNoTerm(r.out);
  });

  for (const [what, text] of [
    ['전각 영문', 'ＱＯＲＶＥＬＩＮ ＴＡＳＰ'],
    ['NFD 한글', HANGUL.normalize('NFD')],
  ]) {
    test(`유니코드 정규화(NFKC) 뒤 비교한다: ${what}`, () => {
      assert.notEqual(text, text.normalize('NFKC'));
      const cwd = newRepo();
      const sha = commit(cwd, { 'a.txt': `${text}\n` });
      const r = run(cwd, ['--pre-push', 'origin'], { stdin: pushLine(sha) });
      assert.equal(r.code, 1, r.out);
      assert.match(r.out, /a\.txt:1/);
    });
  }

  test('사용자 설정의 textconv가 있어도 원래 내용을 본다', () => {
    const cwd = newRepo();
    git(cwd, 'config', 'diff.broken.textconv', 'no-such-converter-command');
    const sha = commit(cwd, { '.gitattributes': '*.txt diff=broken\n', 'a.txt': `${NAME}\n` });
    const r = run(cwd, ['--pre-push', 'origin'], { stdin: pushLine(sha) });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /a\.txt:1 \(커밋/);
  });

  test('내용이 "++ /dev/null"인 줄 뒤의 금지어도 잡는다', () => {
    const cwd = newRepo();
    const sha = commit(cwd, { 'a.txt': `첫 줄\n++ /dev/null\n${NAME}\n` });
    const r = run(cwd, ['--pre-push', 'origin'], { stdin: pushLine(sha) });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /a\.txt:3 \(커밋/);
    assertNoTerm(r.out);
  });

  test('작성자·커미터 이름이나 이메일에 있으면 막는다', () => {
    const cwd = newRepo();
    writeFileSync(join(cwd, 'a.txt'), '깨끗\n');
    git(cwd, 'add', 'a.txt');
    git(cwd, '-c', `user.name=${NAME}`, 'commit', '-q', '-m', 'x');
    const sha = git(cwd, 'rev-parse', 'HEAD').trim();
    const r = run(cwd, ['--pre-push', 'origin'], { stdin: pushLine(sha) });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, new RegExp(`커밋 ${sha.slice(0, 12)} 작성자·커미터`));
    assertNoTerm(r.out);
  });

  test('annotated 태그 메시지에 있으면 막는다', () => {
    const cwd = newRepo();
    commit(cwd, { 'a.txt': '깨끗\n' });
    git(cwd, 'tag', '-a', 'v1', '-m', `릴리스 ${NAME}`);
    const tag = git(cwd, 'rev-parse', 'v1').trim();
    const r = run(cwd, ['--pre-push', 'origin'], {
      stdin: `refs/tags/v1 ${tag} refs/tags/v1 ${ZERO}\n`,
    });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, new RegExp(`태그 객체 ${tag.slice(0, 12)}`));
    assertNoTerm(r.out);
  });

  test('브랜치 이름에 있으면 막고 이름은 찍지 않는다', () => {
    const cwd = newRepo();
    const sha = commit(cwd, { 'a.txt': '깨끗\n' });
    const r = run(cwd, ['--pre-push', 'origin'], {
      stdin: `refs/heads/feat/qorvelin-tasp ${sha} refs/heads/feat/qorvelin-tasp ${ZERO}\n`,
    });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /push하는 ref 이름\(표준 입력 1번째 줄\)/);
    assertNoTerm(r.out);
  });
});

describe('추적 파일 전체(손 점검)', () => {
  test('금지어가 든 줄은 파일:줄로 찍는다', () => {
    const cwd = newRepo();
    commit(cwd, { 'docs/a.md': `첫 줄\n${NAME}\n`, 'b.md': '깨끗\n' });
    const r = run(cwd, []);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /docs\/a\.md:2/);
    assertNoTerm(r.out);
  });

  test('금지어가 없으면 통과한다', () => {
    const cwd = newRepo();
    commit(cwd, { 'a.md': '지어낸 문장\n' });
    const r = run(cwd, []);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /금지어 4개/);
  });

  test('인자가 틀리면 종료 코드 2', () => {
    const cwd = newRepo();
    assert.equal(run(cwd, ['--what']).code, 2);
    assert.equal(run(cwd, ['extra']).code, 2);
    assert.equal(run(cwd, ['--denylist']).code, 2);
  });
});

describe('실제 pre-push 훅', () => {
  /** 저장소 .githooks를 훅 폴더로 쓰는 임시 저장소와 임시 bare 원격. */
  function setup() {
    const remote = tmp('identifier-remote-');
    git(remote, 'init', '-q', '--bare');
    const cwd = newRepo();
    git(cwd, 'config', 'core.hooksPath', join(ROOT, '.githooks').replace(/\\/g, '/'));
    git(cwd, 'remote', 'add', 'origin', remote);
    return { cwd, remote };
  }

  function push(cwd, list, ...refs) {
    const env = { ...process.env, MOON_PAGE_DENYLIST: list };
    const args = ['push', 'origin', ...(refs.length ? refs : ['main'])];
    const r = spawnSync('git', args, { cwd, env, encoding: 'utf8' });
    return { status: r.status, out: `${r.stdout}\n${r.stderr}` };
  }

  const remoteHas = (remote) =>
    spawnSync('git', ['rev-parse', '--verify', '--quiet', 'refs/heads/main'], { cwd: remote })
      .status === 0;

  test('금지어 커밋은 push가 막히고 원격에 아무것도 가지 않는다', () => {
    const { cwd, remote } = setup();
    commit(cwd, { 'a.md': `${NAME}\n` });
    const r = push(cwd, listFile());
    assert.notEqual(r.status, 0, r.out);
    assert.match(r.out, /a\.md:1/);
    assertNoTerm(r.out);
    assert.equal(remoteHas(remote), false);
  });

  test('깨끗한 커밋은 push되고, 다음 push는 새 커밋만 본다', () => {
    const { cwd, remote } = setup();
    commit(cwd, { 'a.md': '깨끗\n' });
    const list = listFile();
    const first = push(cwd, list);
    assert.equal(first.status, 0, first.out);
    assert.equal(remoteHas(remote), true);
    commit(cwd, { 'b.md': '또 깨끗\n' });
    const second = push(cwd, list);
    assert.equal(second.status, 0, second.out);
    assert.match(second.out, /push할 커밋 1개/);
  });

  const remoteRefs = (remote) => git(remote, 'for-each-ref', '--format=%(refname)').trim();

  test('이름에 금지어가 든 바이너리 파일은 push가 막힌다', () => {
    const { cwd, remote } = setup();
    commit(cwd, { 'Qorvelin Tasp.pdf': Buffer.from([0, 1, 2]) });
    const r = push(cwd, listFile());
    assert.notEqual(r.status, 0, r.out);
    assertNoTerm(r.out);
    assert.equal(remoteRefs(remote), '');
  });

  test('금지어가 든 브랜치 이름과 태그 메시지는 push가 막힌다', () => {
    const { cwd, remote } = setup();
    commit(cwd, { 'a.md': '깨끗\n' });
    git(cwd, 'branch', 'feat/qorvelin-tasp');
    git(cwd, 'tag', '-a', 'v1', '-m', NAME);
    const list = listFile();
    const branch = push(cwd, list, 'feat/qorvelin-tasp');
    assert.notEqual(branch.status, 0, branch.out);
    assertNoTerm(branch.out);
    const tag = push(cwd, list, 'v1');
    assert.notEqual(tag.status, 0, tag.out);
    assertNoTerm(tag.out);
    assert.equal(remoteRefs(remote), '');
  });

  test('목록 파일이 없으면 push가 막힌다', () => {
    const { cwd, remote } = setup();
    commit(cwd, { 'a.md': '깨끗\n' });
    const r = push(cwd, join(tmp('denylist-'), 'none.txt'));
    assert.notEqual(r.status, 0, r.out);
    assert.match(r.out, /금지어 목록 파일이 없습니다/);
    assert.equal(remoteHas(remote), false);
  });

  test('npm install(prepare)이 core.hooksPath를 .githooks로 맞춘다', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    assert.equal(pkg.scripts.prepare, 'node scripts/install-hooks.mjs');
    const cwd = newRepo();
    execFileSync(process.execPath, [join(ROOT, 'scripts', 'install-hooks.mjs')], {
      cwd,
      stdio: 'pipe',
    });
    assert.equal(git(cwd, 'config', '--get', 'core.hooksPath').trim(), '.githooks');
  });
});
