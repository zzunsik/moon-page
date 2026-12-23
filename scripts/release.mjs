#!/usr/bin/env node
// 릴리스를 준비하고 확인한다(#12). 절차는 AGENTS.md "릴리스"에 있다.
//
// 사용:
//   node scripts/release.mjs prepare [<버전>]
//     버전을 적는 파일을 모두 고치고, 조각을 모아 릴리스 노트(docs/releases/v<버전>.md)를 만든다.
//     정식 버전이면 CHANGELOG.md에도 적고 조각을 지운다. 버전을 빼면 다음 버전을 제안하고 끝난다.
//   node scripts/release.mjs verify <태그>
//     태그의 커밋을 릴리스해도 되는지 본다. release.yml이 빌드 전에 부른다. GH_TOKEN과 GITHUB_REPOSITORY를
//     읽고, sha=와 prerelease=를 표준 출력에 적는다($GITHUB_OUTPUT에 붙여 쓴다).
//   node scripts/release.mjs assemble <태그> <설치 파일이 있는 폴더> <결과 폴더>
//     올릴 파일(설치 파일, SHA256SUMS)과 릴리스 본문(notes.md)을 만든다.
//   node scripts/release.mjs confirm <태그> <커밋>
//     원격(origin)의 태그가 아직 그 커밋을 가리키는지 본다. release.yml이 올리기 직전에 부른다.
// 종료 코드: 0 통과, 1 규칙 위반, 2 사용법·git 오류.

import './node-version.mjs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fragmentProblems, readFragments, renderChanges, suggestVersion } from './changelog.mjs';

const NOTES_DIR = 'docs/releases';
const NUMBER = '(?:0|[1-9]\\d*)';
const VERSION = new RegExp(`^${NUMBER}\\.${NUMBER}\\.${NUMBER}(-rc\\.[1-9]\\d*)?$`);
/** CI가 실행 파일의 해시로 채우는 자리. */
const HASH = '{{SHA256}}';

/** 규칙에 맞지 않아 멈춘다. */
export class Refused extends Error {}

export const isPrerelease = (version) => version.includes('-');
export const installerName = (version) => `moon-page-v${version}-x64-setup.exe`;

function checkVersion(version) {
  if (!VERSION.test(version)) {
    throw new Refused(`버전은 1.2.3이나 1.2.3-rc.1 모양이어야 합니다: ${version}`);
  }
  return version;
}

export function versionOf(tag) {
  if (!tag.startsWith('v')) throw new Refused(`태그는 v로 시작해야 합니다: ${tag}`);
  return checkVersion(tag.slice(1));
}

/** 버전을 적는 자리. 정규식의 가운데 묶음이 버전이다. */
const crate = (name) => [
  'Cargo.lock',
  new RegExp(`(\\[\\[package\\]\\]\\nname = "${name}"\\nversion = ")([^"]+)(")`),
];
const PLACES = [
  ['package.json', /^(\{\n {2}"name": "moon-page",\n {2}"version": ")([^"]+)(")/],
  ['package-lock.json', /^(\{\n {2}"name": "moon-page",\n {2}"version": ")([^"]+)(")/],
  [
    'package-lock.json',
    /("packages": \{\n {4}"": \{\n {6}"name": "moon-page",\n {6}"version": ")([^"]+)(")/,
  ],
  ['src-tauri/tauri.conf.json', /^(\{\n(?: {2}"[^\n]*\n)*? {2}"version": ")([^"]+)(")/],
  ['Cargo.toml', /(\[workspace\.package\]\nversion = ")([^"]+)(")/],
  crate('moon-library'),
  crate('moon-page'),
  crate('moon-text'),
];

const read = (root, path) => readFileSync(join(root, path), 'utf8').replaceAll('\r\n', '\n');

/** 자리마다 적힌 버전. 찾지 못하면 undefined다. */
export function readVersions(root = '.') {
  return PLACES.map(([path, pattern]) => [path, pattern.exec(read(root, path))?.[2]]);
}

/** 모든 자리의 버전이 `expected`와 같은지 본다. */
export function versionProblems(expected, root = '.') {
  return readVersions(root)
    .filter(([, version]) => version !== expected)
    .map(([path, version]) => `${path}의 버전이 ${expected}이 아닙니다: ${version ?? '찾지 못함'}`);
}

function writeVersions(version, root) {
  for (const [path, pattern] of PLACES) {
    writeFileSync(join(root, path), read(root, path).replace(pattern, `$1${version}$3`));
  }
}

const notesPath = (version) => `${NOTES_DIR}/v${version}.md`;

/** 가장 최근에 낸 정식 버전. 없으면 undefined다. */
const latestRelease = (changelog) => /^## (\d+\.\d+\.\d+) /m.exec(changelog)?.[1];

export function suggest(root = '.') {
  const latest = latestRelease(read(root, 'CHANGELOG.md'));
  // 첫 릴리스는 지금 적혀 있는 버전으로 낸다.
  if (!latest) return readVersions(root)[0][1].split('-')[0];
  return suggestVersion(latest, readFragments(root));
}

export function prepare(version, { root = '.', today }) {
  checkVersion(version);
  const fragments = readFragments(root);
  const problems = fragmentProblems(fragments);
  if (fragments.length === 0) problems.push('모을 변경 기록 조각이 없습니다');
  if (existsSync(join(root, notesPath(version)))) problems.push(`${notesPath(version)}가 있습니다`);
  problems.push(
    ...readVersions(root)
      .filter(([, found]) => !found)
      .map(([path]) => `${path}에서 버전을 찾지 못했습니다`),
  );
  if (problems.length > 0) throw new Refused(problems.join('\n'));

  const changes = renderChanges(fragments);
  const values = { VERSION: version, INSTALLER: installerName(version), CHANGES: changes };
  const notes = read(root, `${NOTES_DIR}/template.md`).replace(
    /\{\{(VERSION|INSTALLER|CHANGES)\}\}/g,
    (_, name) => values[name],
  );
  writeVersions(version, root);
  writeFileSync(join(root, notesPath(version)), notes);
  if (isPrerelease(version)) return;
  // 가장 새 버전을 맨 위에 적는다.
  const changelog = read(root, 'CHANGELOG.md');
  const at = /^## /m.exec(changelog)?.index ?? changelog.length;
  const entry = `## ${version} - ${today}\n\n${changes}\n`;
  const [before, after] = [changelog.slice(0, at).trimEnd(), changelog.slice(at)];
  writeFileSync(
    join(root, 'CHANGELOG.md'),
    `${before}\n\n${entry}${after === '' ? '' : `\n${after}`}`,
  );
  for (const { path } of fragments) rmSync(join(root, path));
}

export function notesProblems(version, root = '.') {
  const path = notesPath(version);
  if (!existsSync(join(root, path))) {
    return [`릴리스 노트가 없습니다: ${path}. release.mjs prepare로 만듭니다`];
  }
  const notes = read(root, path);
  const left = [...notes.matchAll(/\{\{.*?\}\}/g)].map(([place]) => place);
  const problems = left
    .filter((place) => place !== HASH)
    .map((place) => `${path}에 채우지 않은 자리가 있습니다: ${place}`);
  if (!left.includes(HASH)) problems.push(`${path}에 해시를 적을 자리(${HASH})가 없습니다`);
  if (!notes.includes(installerName(version))) {
    problems.push(`${path}에 설치 파일 이름(${installerName(version)})이 없습니다`);
  }
  return problems;
}

/**
 * 커밋의 `ci-passed`가 성공할 때까지 기다린다. 실패했거나 `minutes`분 안에 끝나지 않으면 멈춘다.
 * main에 머지한 직후 태그를 달면 CI가 아직 돌고 있다. `getRuns`는 그 이름의 check run 목록을 준다.
 */
export async function waitForCi(getRuns, { minutes, wait, now = Date.now }) {
  const deadline = now() + minutes * 60_000;
  for (;;) {
    let state = '없음';
    try {
      // 다시 돌린 실행이 있으면 가장 나중 것을 본다. 다른 앱이 같은 이름으로 만든 것은 보지 않는다.
      const run = (await getRuns())
        .filter(({ app }) => app?.slug === 'github-actions')
        .sort((a, b) => b.id - a.id)[0];
      if (run?.status === 'completed') {
        if (run.conclusion === 'success') return run.html_url;
        throw new Refused(
          `태그 커밋의 ci-passed가 성공하지 않았습니다(${run.conclusion}): ${run.html_url}`,
        );
      }
      state = run?.status ?? state;
    } catch (error) {
      if (error instanceof Refused) throw error;
      // 조회가 잠깐 실패한 것은 다음에 다시 본다.
      state = `조회 실패(${error.message})`;
    }
    if (now() >= deadline) {
      throw new Refused(
        `태그 커밋의 ci-passed를 ${minutes}분 동안 기다렸지만 끝나지 않았습니다(상태: ${state})`,
      );
    }
    console.error(`ci-passed를 기다립니다(상태: ${state})`);
    await wait();
  }
}

export async function verify(tag, { root = '.', getRuns, minutes, wait }) {
  const version = versionOf(tag);
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const sha = git('rev-parse', `refs/tags/${tag}^{commit}`);
  const problems = [];
  if (git('rev-parse', 'HEAD') !== sha) problems.push('체크아웃한 커밋이 태그의 커밋이 아닙니다');
  if (git('rev-list', '--max-count=1', sha, '--not', 'refs/remotes/origin/main') !== '') {
    problems.push(`태그의 커밋 ${sha}가 main에 없습니다. 릴리스 PR의 머지 커밋에 태그를 답니다`);
  }
  problems.push(...versionProblems(version, root), ...notesProblems(version, root));
  if (problems.length > 0) throw new Refused(problems.join('\n'));
  await waitForCi(() => getRuns(sha), { minutes, wait });
  return { sha, prerelease: isPrerelease(version) };
}

export function assemble(tag, from, to, root = '.') {
  const version = versionOf(tag);
  const found = readdirSync(from).filter((name) => name.endsWith('.exe'));
  if (found.length !== 1 || !found[0].includes(`_${version}_x64-setup`)) {
    throw new Refused(`${version} 설치 파일 하나가 있어야 합니다: ${found.join(', ') || '없음'}`);
  }
  const problems = notesProblems(version, root);
  if (problems.length > 0) throw new Refused(problems.join('\n'));
  const name = installerName(version);
  mkdirSync(to, { recursive: true });
  copyFileSync(join(from, found[0]), join(to, name));
  const hash = createHash('sha256')
    .update(readFileSync(join(to, name)))
    .digest('hex');
  writeFileSync(join(to, 'SHA256SUMS'), `${hash}  ${name}\n`);
  writeFileSync(join(to, 'notes.md'), read(root, notesPath(version)).replaceAll(HASH, hash));
}

/** verify 뒤에 태그를 옮기면 확인하지 않은 커밋의 이름으로 올라간다. 원격의 태그를 다시 본다. */
export function confirm(tag, sha, root = '.') {
  versionOf(tag);
  const ref = `refs/tags/${tag}`;
  const lines = execFileSync('git', ['ls-remote', 'origin', ref, `${ref}^{}`], {
    cwd: root,
    encoding: 'utf8',
  });
  const found = Object.fromEntries(
    lines
      .split('\n')
      .filter(Boolean)
      .map((line) => line.split('\t').reverse()),
  );
  // annotated 태그는 태그 객체와, 그것이 가리키는 커밋(^{})이 함께 나온다.
  const now = found[`${ref}^{}`] ?? found[ref];
  if (now !== sha) {
    throw new Refused(`태그 ${tag}가 확인한 커밋 ${sha}가 아니라 ${now ?? '없는 것'}을 가리킵니다`);
  }
}

/** GitHub에서 커밋의 `ci-passed` check run을 읽는다. */
async function ciRuns(sha) {
  const repo = process.env.GITHUB_REPOSITORY ?? 'zzunsik/moon-page';
  const query = 'check_name=ci-passed&filter=all&per_page=100';
  const token = process.env.GH_TOKEN;
  const response = await fetch(
    `https://api.github.com/repos/${repo}/commits/${sha}/check-runs?${query}`,
    {
      headers: {
        Accept: 'application/vnd.github+json',
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      signal: AbortSignal.timeout(30_000),
    },
  );
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return (await response.json()).check_runs;
}

async function main([command, ...args]) {
  if (command === 'prepare' && args.length === 0) {
    console.log(`제안하는 다음 버전: ${suggest()}`);
    return 0;
  }
  if (command === 'prepare' && args.length === 1) {
    // 릴리스하는 사람의 날짜로 적는다.
    prepare(args[0], { today: new Date().toLocaleDateString('sv-SE') });
    console.log(`${notesPath(args[0])}를 읽어 보고 문장을 다듬은 뒤 커밋하세요.`);
    return 0;
  }
  if (command === 'verify' && args.length === 1) {
    const { sha, prerelease } = await verify(args[0], {
      getRuns: ciRuns,
      minutes: Number(process.env.WAIT_MINUTES ?? 0),
      wait: () => new Promise((resolve) => setTimeout(resolve, 30_000)),
    });
    console.log(`sha=${sha}\nprerelease=${prerelease}`);
    return 0;
  }
  if (command === 'assemble' && args.length === 3) {
    assemble(...args);
    return 0;
  }
  if (command === 'confirm' && args.length === 2) {
    confirm(...args);
    return 0;
  }
  console.error(
    '사용: node scripts/release.mjs prepare [<버전>] | verify <태그> | assemble <태그> <폴더> <결과 폴더> | confirm <태그> <커밋>',
  );
  return 2;
}

if (import.meta.main) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    const refused = error instanceof Refused;
    // 표준 출력은 $GITHUB_OUTPUT으로 간다.
    for (const line of error.message.split('\n')) {
      console.error(refused ? `::error::${line}` : line);
    }
    process.exitCode = refused ? 1 : 2;
  }
}
