// scripts/release.mjs 자체 테스트(#12). 임시 저장소만 쓰고 GitHub에 요청하지 않는다.
// 실행: node --test scripts/release.test.mjs

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  assemble,
  notesProblems,
  prepare,
  readVersions,
  Refused,
  suggest,
  verify,
  versionOf,
  versionProblems,
  waitForCi,
} from './release.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const today = '2026-12-31';
const dirs = [];
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

function tmp() {
  const dir = mkdtempSync(join(tmpdir(), 'release-'));
  dirs.push(dir);
  return dir;
}

/** 저장소에서 릴리스가 읽고 쓰는 파일만 옮긴 폴더. 조각은 지어낸 것 하나다. */
function project() {
  const dir = tmp();
  const files = ['package.json', 'package-lock.json', 'Cargo.toml', 'Cargo.lock'];
  for (const path of [...files, 'src-tauri/tauri.conf.json', 'docs/releases/template.md']) {
    cpSync(join(root, path), join(dir, path));
  }
  writeFileSync(join(dir, 'CHANGELOG.md'), '# 변경 기록\n\n안내입니다.\n');
  fragment(dir, '7-moon.md', '### Added\n\n- 달이 $1번 뜹니다.\n');
  return dir;
}

function fragment(dir, name, text) {
  mkdirSync(join(dir, 'changelog.d'), { recursive: true });
  writeFileSync(join(dir, 'changelog.d', name), text);
}

const read = (dir, path) => readFileSync(join(dir, path), 'utf8');
const replace = (dir, path, from, to) => {
  const text = read(dir, path);
  assert.ok(text.includes(from), `${path}에 ${from}이 없다`);
  writeFileSync(join(dir, path), text.replace(from, to));
};

describe('버전', () => {
  test('저장소의 버전이 모든 자리에서 같다', () => {
    const versions = readVersions(root);
    assert.equal(versions.length, 8);
    assert.deepEqual(versionProblems(versions[0][1], root), []);
  });

  test('태그는 v1.2.3이나 v1.2.3-rc.1 모양만 받는다', () => {
    assert.equal(versionOf('v0.10.0'), '0.10.0');
    assert.equal(versionOf('v1.2.3-rc.12'), '1.2.3-rc.12');
    for (const tag of [
      ...['0.1.0', 'v0.1', 'v01.0.0', 'v0.1.0-beta', 'v0.1.0-rc', 'v0.1.0-rc.0', 'v0.1.0+1'],
      ...['V0.1.0', 'v0.1.0 ', 'v0.1.0\n', 'v0.1.0-rc.1.2', 'v'],
    ]) {
      assert.throws(() => versionOf(tag), Refused, JSON.stringify(tag));
    }
  });

  test('한 자리만 달라도 어디인지 알린다', () => {
    const current = readVersions(root)[0][1];
    const lock = `name = "moon-text"\nversion = "${current}"`;
    for (const [path, from] of [
      ['package.json', `"version": "${current}"`],
      ['package-lock.json', `  "version": "${current}",\n  "lockfileVersion"`],
      ['package-lock.json', `      "version": "${current}",\n      "license"`],
      ['src-tauri/tauri.conf.json', `"version": "${current}"`],
      ['Cargo.toml', `version = "${current}"\nedition`],
      ['Cargo.lock', lock],
    ]) {
      const dir = project();
      replace(dir, path, from, from.replace(current, '9.9.9'));
      assert.deepEqual(versionProblems(current, dir), [
        `${path}의 버전이 ${current}이 아닙니다: 9.9.9`,
      ]);
    }
  });
});

describe('준비', () => {
  test('정식 버전은 모든 자리를 고치고 조각을 노트와 CHANGELOG로 옮긴다', () => {
    const dir = project();
    prepare('0.2.0', { root: dir, today });
    assert.deepEqual(versionProblems('0.2.0', dir), []);
    assert.equal(
      read(dir, 'CHANGELOG.md'),
      '# 변경 기록\n\n안내입니다.\n\n## 0.2.0 - 2026-12-31\n\n### 새 기능\n\n- 달이 $1번 뜹니다.\n',
    );
    const notes = read(dir, 'docs/releases/v0.2.0.md');
    assert.ok(notes.startsWith('### 새 기능\n\n- 달이 $1번 뜹니다.\n'), notes);
    assert.match(notes, /Get-FileHash moon-page-v0\.2\.0-x64-setup\.exe/);
    assert.deepEqual(notesProblems('0.2.0', dir), []);
    assert.deepEqual(readdirSync(join(dir, 'changelog.d')), []);

    // 다음 릴리스는 앞 버전보다 위에 적는다.
    fragment(dir, '8-star.md', '### Fixed\n\n- 별이 보입니다.\n');
    assert.equal(suggest(dir), '0.2.1');
    prepare('0.2.1', { root: dir, today });
    assert.match(
      read(dir, 'CHANGELOG.md'),
      /안내입니다\.\n\n## 0\.2\.1 - [\d-]+\n\n### 고친 문제\n\n- 별이 보입니다\.\n\n## 0\.2\.0 - /,
    );
  });

  test('버전 말고는 바꾸지 않는다', () => {
    const dir = project();
    const current = readVersions(root)[0][1];
    prepare('7.8.9', { root: dir, today });
    for (const path of new Set(readVersions(dir).map(([path]) => path))) {
      const count = readVersions(root).filter(([place]) => place === path).length;
      const [before, now] = [read(root, path), read(dir, path)].map((text) => text.split('\n'));
      const changed = before.filter((line, i) => line !== now[i]);
      assert.equal(changed.length, count, path);
      assert.ok(changed.every((line) => line.includes(current)));
    }
  });

  test('시험판은 조각과 CHANGELOG를 그대로 둔다', () => {
    const dir = project();
    prepare('0.2.0-rc.1', { root: dir, today });
    assert.deepEqual(versionProblems('0.2.0-rc.1', dir), []);
    assert.deepEqual(notesProblems('0.2.0-rc.1', dir), []);
    assert.deepEqual(readdirSync(join(dir, 'changelog.d')), ['7-moon.md']);
    assert.equal(read(dir, 'CHANGELOG.md'), '# 변경 기록\n\n안내입니다.\n');
    prepare('0.2.0', { root: dir, today });
    assert.deepEqual(readdirSync(join(dir, 'changelog.d')), []);
  });

  test('첫 릴리스는 지금 적힌 버전을 제안한다', () => {
    const dir = project();
    assert.equal(suggest(dir), readVersions(root)[0][1].split('-')[0]);
  });

  test('틀린 것이 있으면 아무 파일도 바꾸지 않는다', () => {
    for (const [breakIt, reason] of [
      [(dir) => fragment(dir, '8-star.md', '별'), /8-star\.md/],
      [(dir) => rmSync(join(dir, 'changelog.d'), { recursive: true }), /조각이 없습니다/],
      [(dir) => writeFileSync(join(dir, 'docs/releases/v0.2.0.md'), ''), /v0\.2\.0\.md가 있습니다/],
      [(dir) => replace(dir, 'Cargo.toml', '[workspace.package]', '[workspace.x]'), /Cargo\.toml/],
    ]) {
      const dir = project();
      breakIt(dir);
      const before = [read(dir, 'package.json'), read(dir, 'CHANGELOG.md')];
      assert.throws(() => prepare('0.2.0', { root: dir, today }), reason);
      assert.deepEqual([read(dir, 'package.json'), read(dir, 'CHANGELOG.md')], before);
    }
  });
});

describe('ci-passed', () => {
  const app = { slug: 'github-actions' };
  const done = (id, conclusion) => ({ id, app, status: 'completed', conclusion, html_url: 'url' });
  /** 물을 때마다 `answers`를 차례로 준다. 마지막 답은 되풀이한다. 한 번 기다리면 30초가 흐른다. */
  function ci(...answers) {
    let time = 0;
    let asked = 0;
    const getRuns = async () => {
      const answer = answers[Math.min(asked++, answers.length - 1)];
      if (answer instanceof Error) throw answer;
      return answer;
    };
    const options = { minutes: 1, now: () => time, wait: async () => (time += 30_000) };
    return { result: waitForCi(getRuns, options), asked: () => asked };
  }

  test('성공했으면 바로 넘어간다', async () => {
    const { result, asked } = ci([done(1, 'success')]);
    assert.equal(await result, 'url');
    assert.equal(asked(), 1);
  });

  test('실패나 취소는 기다리지 않고 멈춘다', async () => {
    for (const conclusion of ['failure', 'cancelled', 'skipped', 'neutral', null]) {
      const { result, asked } = ci([done(1, conclusion)]);
      await assert.rejects(result, Refused);
      assert.equal(asked(), 1);
    }
  });

  test('검사가 없으면 정한 시간만 기다리고 멈춘다', async () => {
    const { result, asked } = ci([]);
    await assert.rejects(result, /1분 동안 기다렸지만 끝나지 않았습니다\(상태: 없음\)/);
    assert.equal(asked(), 3);
  });

  test('도는 중이거나 조회가 실패하면 다시 본다', async () => {
    const running = [{ id: 1, app, status: 'in_progress', conclusion: null }];
    const { result } = ci(running, new Error('HTTP 502'), [done(1, 'success')]);
    assert.equal(await result, 'url');
  });

  test('가장 나중 실행을 보고, 다른 앱이 만든 검사는 믿지 않는다', async () => {
    await assert.rejects(ci([done(1, 'success'), done(2, 'failure')]).result, Refused);
    assert.equal(await ci([done(2, 'success'), done(1, 'failure')]).result, 'url');
    const other = { ...done(3, 'success'), app: { slug: 'other' } };
    await assert.rejects(ci([other]).result, /상태: 없음/);
  });
});

describe('태그 확인', () => {
  /** 릴리스를 준비한 커밋이 origin/main에 있는 저장소. */
  function released(version) {
    const dir = project();
    const git = (...args) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], {
        cwd: dir,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim();
    const commit = () => {
      git('add', '.');
      git('-c', 'core.hooksPath=', 'commit', '-q', '--allow-empty', '-m', '커밋');
      return git('rev-parse', 'HEAD');
    };
    prepare(version, { root: dir, today });
    git('init', '-q');
    const sha = commit();
    git('update-ref', 'refs/remotes/origin/main', sha);
    return { dir, git, commit, sha };
  }
  const passed = async () => [
    { id: 1, app: { slug: 'github-actions' }, status: 'completed', conclusion: 'success' },
  ];
  const check = (dir, tag, getRuns = passed) =>
    verify(tag, { root: dir, getRuns, minutes: 0, wait: async () => {} });

  test('모두 맞으면 커밋과 시험판인지를 돌려준다', async () => {
    const stable = released('0.2.0');
    stable.git('tag', '-a', 'v0.2.0', '-m', 'v0.2.0');
    assert.deepEqual(await check(stable.dir, 'v0.2.0'), { sha: stable.sha, prerelease: false });
    const candidate = released('0.2.0-rc.1');
    candidate.git('tag', 'v0.2.0-rc.1');
    assert.equal((await check(candidate.dir, 'v0.2.0-rc.1')).prerelease, true);
  });

  test('버전이 태그와 다르면 멈추고 CI를 묻지 않는다', async () => {
    const { dir, git } = released('0.2.0');
    git('tag', 'v0.2.0-rc.1');
    const never = () => assert.fail('CI를 물었다');
    await assert.rejects(check(dir, 'v0.2.0-rc.1', never), (error) => {
      assert.ok(error instanceof Refused);
      assert.match(error.message, /Cargo\.toml의 버전이 0\.2\.0-rc\.1이 아닙니다: 0\.2\.0/);
      assert.match(error.message, /릴리스 노트가 없습니다: docs\/releases\/v0\.2\.0-rc\.1\.md/);
      return true;
    });
  });

  test('main에 없는 커밋이면 멈춘다', async () => {
    const { dir, git, commit } = released('0.2.0');
    commit();
    git('tag', 'v0.2.0');
    await assert.rejects(check(dir, 'v0.2.0'), /main에 없습니다/);
  });

  test('main의 앞선 커밋에는 태그를 달 수 있다', async () => {
    const { dir, git, commit, sha } = released('0.2.0');
    git('update-ref', 'refs/remotes/origin/main', commit());
    git('checkout', '-q', sha);
    git('tag', 'v0.2.0');
    assert.equal((await check(dir, 'v0.2.0')).sha, sha);
  });

  test('체크아웃한 커밋이 태그의 커밋이 아니면 멈춘다', async () => {
    const { dir, git, commit } = released('0.2.0');
    git('tag', 'v0.2.0');
    git('update-ref', 'refs/remotes/origin/main', commit());
    await assert.rejects(check(dir, 'v0.2.0'), /체크아웃한 커밋이 태그의 커밋이 아닙니다/);
  });

  test('올리기 직전에 원격의 태그가 확인한 커밋을 가리키는지 다시 본다', () => {
    const { dir, git, commit, sha } = released('0.2.0');
    const remote = tmp();
    git('init', '-q', '--bare', remote);
    git('remote', 'add', 'origin', remote);
    // 이 PC의 pre-push 훅을 타지 않게, 원격이 가져가게 한다.
    const publish = () =>
      git('-C', remote, 'fetch', '-q', '--force', dir, 'refs/tags/*:refs/tags/*');
    const confirm = (commitSha) =>
      spawnSync(
        process.execPath,
        [join(root, 'scripts/release.mjs'), 'confirm', 'v0.2.0', commitSha],
        { cwd: dir, encoding: 'utf8' },
      );

    let result = confirm(sha);
    assert.equal(result.status, 1, '태그가 없으면 멈춘다');
    assert.match(result.stderr, /v0\.2\.0/);

    for (const annotated of [[], ['-a', '-m', '글']]) {
      git('tag', '-f', ...annotated, 'v0.2.0', sha);
      publish();
      assert.equal(confirm(sha).status, 0, annotated.join());
    }

    const moved = commit();
    git('tag', '-f', '-a', '-m', '글', 'v0.2.0', moved);
    publish();
    result = confirm(sha);
    assert.equal(result.status, 1, '옮긴 태그로 올린다');
    assert.ok(result.stderr.includes(moved), result.stderr);
  });

  test('ci-passed가 없으면 멈춘다', async () => {
    const { dir, git } = released('0.2.0');
    git('tag', 'v0.2.0');
    await assert.rejects(
      check(dir, 'v0.2.0', async () => []),
      /ci-passed/,
    );
  });

  test('노트에 채우지 않은 자리가 있거나 해시 자리가 없으면 멈춘다', async () => {
    const { dir, git, commit } = released('0.2.0');
    replace(dir, 'docs/releases/v0.2.0.md', '{{SHA256}}', '{{한 줄 소개}}');
    git('update-ref', 'refs/remotes/origin/main', commit());
    git('tag', 'v0.2.0');
    await assert.rejects(check(dir, 'v0.2.0'), (error) => {
      assert.match(error.message, /채우지 않은 자리가 있습니다: \{\{한 줄 소개\}\}/);
      assert.match(error.message, /해시를 적을 자리/);
      return true;
    });
  });
});

describe('올릴 파일', () => {
  function built(...names) {
    const dir = project();
    prepare('0.2.0', { root: dir, today });
    const from = join(dir, 'installer');
    mkdirSync(from);
    for (const name of names) writeFileSync(join(from, name), 'moon');
    return [dir, from, join(dir, 'out')];
  }

  test('이름을 바꾸고 해시를 SHA256SUMS와 본문에 적는다', () => {
    const [dir, from, to] = built('Moon Page_0.2.0_x64-setup.exe');
    assemble('v0.2.0', from, to, dir);
    const name = 'moon-page-v0.2.0-x64-setup.exe';
    assert.deepEqual(readdirSync(to).sort(), ['SHA256SUMS', name, 'notes.md']);
    assert.equal(read(to, name), 'moon');
    // printf moon | shasum -a 256
    const hash = '9e78b43ea00edcac8299e0cc8df7f6f913078171335f733a21d5d911b6999132';
    assert.equal(read(to, 'SHA256SUMS'), `${hash}  ${name}\n`);
    assert.ok(read(to, 'notes.md').includes(`SHA-256: \`${hash}\``));
    assert.doesNotMatch(read(to, 'notes.md'), /\{\{/);
  });

  test('설치 파일이 하나가 아니거나 버전이 다르면 멈춘다', () => {
    for (const names of [
      [],
      ['Moon Page_0.1.0_x64-setup.exe'],
      ['Moon Page_0.2.0-rc.1_x64-setup.exe'],
      ['Moon Page_0.2.0_x64-setup.exe', 'other.exe'],
    ]) {
      const [dir, from, to] = built(...names);
      assert.throws(() => assemble('v0.2.0', from, to, dir), Refused, names.join());
      assert.equal(existsSync(to), false);
    }
  });
});
