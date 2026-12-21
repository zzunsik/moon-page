// scripts/identifier-scan.mjs 자체 테스트. 금지어는 모두 지어낸 값이다.
// 실행: node --test scripts/identifier-scan.test.mjs

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, test } from 'node:test';
import { main, parseDenylist } from './identifier-scan.mjs';

// 지어낸 금지어. 실제 사람·경로와 관계없다.
const NAME = 'Qorvelin Tasp';
const PATH = 'C:\\Users\\qorvelin';
const DENYLIST = `# 주석 줄\n\n  ${NAME}  \n${PATH}\n`;

const dirs = [];
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function repo(files, { message = 'base' } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'identifier-scan-'));
  dirs.push(cwd);
  git(cwd, 'init', '-q', '-b', 'main');
  git(cwd, 'config', 'user.email', 'scan@example.invalid');
  git(cwd, 'config', 'user.name', 'scan');
  git(cwd, 'config', 'core.autocrlf', 'false');
  writeFileSync(join(cwd, 'README.md'), '처음\n');
  git(cwd, 'add', '--all', '.');
  git(cwd, 'commit', '-q', '-m', 'init');
  const base = git(cwd, 'rev-parse', 'HEAD').trim();
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), content);
  }
  git(cwd, 'add', '--all', '.');
  git(cwd, 'commit', '-q', '--allow-empty', '-m', message);
  const head = git(cwd, 'rev-parse', 'HEAD').trim();
  return { cwd, base, head };
}

function run(cwd, argv, env) {
  const logs = [];
  const orig = console.log;
  const origErr = console.error;
  console.log = (...a) => logs.push(a.join(' '));
  console.error = (...a) => logs.push(a.join(' '));
  let code;
  try {
    code = main(argv, env, cwd);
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
}

describe('identifier-scan', () => {
  test('금지어가 든 파일은 실패하고 파일:줄만 찍는다', () => {
    const { cwd } = repo({ 'docs/a.md': `첫 줄\n작성: ${NAME}\n` });
    const r = run(cwd, [], { IDENTIFIER_DENYLIST: DENYLIST });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /docs\/a\.md:2/);
    assertNoTerm(r.out);
  });

  test('대소문자가 달라도 잡는다', () => {
    const { cwd } = repo({ 'a.txt': NAME.toUpperCase() + '\n' });
    const r = run(cwd, [], { IDENTIFIER_DENYLIST: DENYLIST });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /a\.txt:1/);
  });

  for (const [what, text] of [
    ['슬래시', 'C:/Users/qorvelin/books'],
    ['이스케이프된 역슬래시', '"C:\\\\Users\\\\qorvelin\\\\books"'],
  ]) {
    test(`경로 구분자가 달라도(${what}) 잡는다`, () => {
      const { cwd } = repo({ 'config.json': `{\n  "path": ${JSON.stringify(text)}\n}\n` });
      const r = run(cwd, [], { IDENTIFIER_DENYLIST: DENYLIST });
      assert.equal(r.code, 1, r.out);
      assert.match(r.out, /config\.json:2/);
      assertNoTerm(r.out);
    });
  }

  test('파일 경로에 금지어가 있으면 잡는다', () => {
    const { cwd } = repo({ 'notes/qorvelin tasp.txt': '내용\n' });
    const r = run(cwd, [], { IDENTIFIER_DENYLIST: DENYLIST });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /git ls-files 2번째 파일의 경로/);
    assertNoTerm(r.out);
  });

  test('커밋 메시지에만 있으면 실패하고 커밋 SHA만 찍는다', () => {
    const { cwd, base, head } = repo({ 'a.txt': '깨끗\n' }, { message: `고침\n\n${NAME} 요청` });
    const r = run(cwd, ['--base', base, '--head', head], { IDENTIFIER_DENYLIST: DENYLIST });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, new RegExp(`커밋 ${head.slice(0, 12)} 메시지`));
    assertNoTerm(r.out);
  });

  test('범위를 주지 않으면 커밋 메시지는 보지 않는다', () => {
    const { cwd } = repo({ 'a.txt': '깨끗\n' }, { message: NAME });
    assert.equal(run(cwd, [], { IDENTIFIER_DENYLIST: DENYLIST }).code, 0);
  });

  test('금지어가 없으면 통과한다', () => {
    const { cwd, base, head } = repo({ 'a.txt': '지어낸 문장\n' });
    const r = run(cwd, ['--base', base, '--head', head], { IDENTIFIER_DENYLIST: DENYLIST });
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /금지어 2개/);
  });

  test('빈 줄·공백·주석 줄은 금지어가 아니다', () => {
    assert.deepEqual(parseDenylist('\n   \n# 설명\n  가나  \n'), ['가나']);
  });

  test('바이너리 파일은 건너뛴다', () => {
    const { cwd } = repo({ 'img.bin': Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from(NAME)]) });
    const r = run(cwd, [], { IDENTIFIER_DENYLIST: DENYLIST });
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /바이너리 1개 건너뜀/);
  });

  test('목록이 없고 --skip-if-missing이면 건너뜀으로 통과한다', () => {
    const { cwd } = repo({ 'a.txt': NAME });
    const r = run(cwd, ['--skip-if-missing'], { IDENTIFIER_DENYLIST: '' });
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /건너뜀/);
  });

  test('목록이 없으면(같은 저장소 PR·push) 실패한다', () => {
    const { cwd } = repo({ 'a.txt': '깨끗\n' });
    assert.equal(run(cwd, [], {}).code, 2);
    assert.equal(run(cwd, [], { IDENTIFIER_DENYLIST: '\n# 주석만\n' }).code, 2);
  });

  test('인자가 틀리면 종료 코드 2', () => {
    const { cwd } = repo({});
    assert.equal(run(cwd, ['--base', 'x'], { IDENTIFIER_DENYLIST: DENYLIST }).code, 2);
    assert.equal(run(cwd, ['--what'], { IDENTIFIER_DENYLIST: DENYLIST }).code, 2);
  });
});
