// scripts/changelog.mjs 자체 테스트(#12).
// 실행: node --test scripts/changelog.test.mjs

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  checkPr,
  fragmentProblems,
  parseFragment,
  readFragments,
  renderChanges,
  suggestVersion,
} from './changelog.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const dirs = [];
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

function folder(files) {
  const dir = mkdtempSync(join(tmpdir(), 'changelog-'));
  dirs.push(dir);
  mkdirSync(join(dir, 'changelog.d'));
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(join(dir, 'changelog.d', name), text);
  }
  return dir;
}

test('저장소의 조각은 모두 형식이 맞다', () => {
  assert.deepEqual(fragmentProblems(readFragments(root)), []);
});

test('소제목마다 항목을 읽고 들여쓴 줄은 앞 항목에 붙인다', () => {
  const { items, errors } = parseFragment(
    '### Added\r\n\r\n- 달\r\n  - 보름달\r\n- 별\r\n\r\n### Fixed\r\n\r\n- 해\r\n',
  );
  assert.deepEqual(errors, []);
  assert.deepEqual(items, { Added: ['- 달\n  - 보름달', '- 별'], Fixed: ['- 해'] });
});

test('형식이 틀린 조각마다 까닭을 알린다', () => {
  for (const [text, reason] of [
    ['', /소제목이 없습니다/],
    ['- 달\n', /소제목보다 앞/],
    ['### Added\n', /항목이 없습니다/],
    ['### 추가\n\n- 달\n', /소제목은/],
    ['## Added\n\n- 달\n', /소제목은/],
    ['### toString\n\n- 달\n', /소제목은/],
    ['### Added\n\n달이 떴다\n', /목록/],
    ['### Added\n\n- 달\n\n### Added\n\n- 별\n', /두 번/],
  ]) {
    assert.match(parseFragment(text).errors.join('\n'), reason, JSON.stringify(text));
  }
});

test('조각을 이슈 번호 차례로 모으고 이름이 틀린 파일을 알린다', () => {
  const dir = folder({
    '10-star.md': '### Fixed\n\n- 별\n',
    '9-moon.md': '### Fixed\n\n- 달\n\n### Added\n\n- 해\n',
    'README.md': '안내',
  });
  const fragments = readFragments(dir);
  assert.equal(renderChanges(fragments), '### 새 기능\n\n- 해\n\n### 고친 문제\n\n- 달\n- 별');
  writeFileSync(join(dir, 'changelog.d', 'moon.md'), '### Added\n\n- 달\n');
  assert.deepEqual(fragmentProblems(readFragments(dir)), [
    'changelog.d/moon.md: 이름은 <이슈번호>-<요약>.md여야 합니다',
  ]);
});

test('고친 것뿐이면 PATCH를, 기능이 있으면 MINOR를 올린다', () => {
  const fixed = { items: { Fixed: ['- 달'], Security: ['- 별'] } };
  const added = { items: { Added: ['- 해'] } };
  assert.equal(suggestVersion('0.9.3', [fixed]), '0.9.4');
  assert.equal(suggestVersion('0.9.3', [fixed, added]), '0.10.0');
  assert.equal(suggestVersion('1.2.3', [{ items: { Removed: ['- 해'] } }]), '1.3.0');
});

test('feat와 fix PR에만 새 조각을 요구한다', () => {
  const fragment = ['src/App.svelte', 'changelog.d/7-moon.md'];
  for (const [title, added, ok] of [
    ['feat: 달 (#7)', fragment, true],
    ['feat: 달 (#7)', ['src/App.svelte'], false],
    ['fix(reader): 달 (#7)', [], false],
    ['feat!: 달 (#7)', [], false],
    ['Fix: 달 (#7)', [], false],
    ['feat: 달 (#7)', ['changelog.d/README.md'], false],
    ['feat: 달 (#7)', ['changelog.d/moon.md'], false],
    ['feat: 달 (#7)', ['docs/changelog.d/7-moon.md'], false],
    ['fix: 핫픽스 (#7)', ['docs/releases/v0.1.1.md'], true],
    ['chore: 달 (#7)', [], true],
    ['docs: 달 (#7)', [], true],
    ['test: 달 (#7)', [], true],
    ['feature 이야기', [], true],
  ]) {
    assert.equal(checkPr(title, added).ok, ok, `${title} ${added}`);
  }
});

test('이 규칙보다 먼저 시작한 이슈는 경고만 한다', () => {
  const { ok, message } = checkPr('feat: 달 (#121)', []);
  assert.equal(ok, true);
  assert.match(message, /^::warning::/);
  assert.equal(checkPr('feat: 달 (#3)', []).ok, false);
  // 이미 머지됐다.
  assert.equal(checkPr('feat: 달 (#31)', []).ok, false);
  assert.equal(checkPr('feat: #31 다음 일 (#131)', []).ok, false);
});

test('명령은 PR이 더한 파일만 본다', () => {
  const dir = folder({ '1-old.md': '### Added\n\n- 옛것\n' });
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], {
      cwd: dir,
      encoding: 'utf8',
    }).trim();
  const commit = (message) => {
    git('add', '.');
    git('-c', 'core.hooksPath=', 'commit', '-q', '-m', message);
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q');
  const base = commit('처음');
  // 있던 조각을 고친 것은 새 조각이 아니다.
  writeFileSync(join(dir, 'changelog.d', '1-old.md'), '### Added\n\n- 고친 것\n');
  const edited = commit('고침');
  writeFileSync(join(dir, 'changelog.d', '2-new.md'), '### Added\n\n- 새것\n');
  const added = commit('더함');
  writeFileSync(join(dir, 'changelog.d', '2-new.md'), '새것\n');
  const broken = commit('망가뜨림');

  const run = (head, title, args = []) => {
    git('checkout', '-q', head);
    const script = join(root, 'scripts/changelog.mjs');
    return spawnSync(process.execPath, [script, '--base', base, '--head', head, ...args], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...process.env, PR_TITLE: title },
    }).status;
  };
  assert.equal(run(edited, 'feat: 달 (#2)'), 1);
  assert.equal(run(edited, 'chore: 달 (#2)'), 0);
  assert.equal(run(added, 'feat: 달 (#2)'), 0);
  assert.equal(run(broken, 'chore: 달 (#2)'), 1, '형식은 모든 PR에서 본다');
  // 이벤트 값보다 API로 읽은 지금 제목을 쓴다.
  const json = join(dir, 'pr.json');
  writeFileSync(json, JSON.stringify({ title: 'chore: 달 (#2)' }));
  assert.equal(run(edited, 'feat: 달 (#2)', ['--pr-json', json]), 0);
  assert.equal(run(base, '', ['--head', 'missing']), 2);
});
