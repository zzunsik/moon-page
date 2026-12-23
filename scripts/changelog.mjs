#!/usr/bin/env node
// 변경 기록 조각(changelog.d/)을 읽고, PR에 조각이 있는지 본다(#12). 형식은 changelog.d/README.md에 있다.
// 조각을 모아 CHANGELOG.md와 릴리스 노트를 만드는 일은 scripts/release.mjs가 한다.
//
// 사용: node scripts/changelog.mjs --base <base sha> --head <head sha> [--pr-json <파일>]
//   PR 제목은 --pr-json(GitHub API의 PR JSON)에서 먼저 읽고, 없으면 환경 변수 PR_TITLE에서 읽는다.
// 종료 코드: 0 통과, 1 규칙 위반, 2 사용법·git 오류.

import './node-version.mjs';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const FRAGMENT_DIR = 'changelog.d';

/** 조각에 쓰는 소제목과, 사용자가 읽는 글에 쓰는 이름. 이 차례로 적는다. */
export const SECTIONS = {
  Added: '새 기능',
  Changed: '달라진 점',
  Removed: '없앤 기능',
  Fixed: '고친 문제',
  Security: '보안',
};

/** 이 규칙이 생기기 전에 시작한 이슈. 조각이 없어도 경고만 한다. 두 PR이 모두 머지되면 지운다. */
const STARTED_BEFORE = [31, 121];

const NAME = /^([1-9]\d*)-[^\s/]+\.md$/;

/** 조각 하나를 소제목별 항목으로 읽는다. 틀린 곳은 `errors`에 담는다. */
export function parseFragment(text) {
  const items = {};
  const errors = [];
  let section;
  for (const line of text.split(/\r?\n/)) {
    const heading = /^### (\S+)\s*$/.exec(line)?.[1];
    if (heading && Object.hasOwn(SECTIONS, heading)) {
      if (items[heading]) errors.push(`"### ${heading}"가 두 번 나옵니다`);
      section = items[heading] ??= [];
    } else if (line.startsWith('#')) {
      const allowed = Object.keys(SECTIONS).map((name) => `### ${name}`);
      errors.push(`소제목은 ${allowed.join(', ')}만 씁니다: ${line}`);
    } else if (line.trim() === '') {
      continue;
    } else if (!section) {
      errors.push(`소제목보다 앞에 글이 있습니다: ${line}`);
    } else if (/^- \S/.test(line)) {
      section.push(line.trimEnd());
    } else if (/^ {2,}\S/.test(line) && section.length > 0) {
      section[section.length - 1] += `\n${line.trimEnd()}`;
    } else {
      errors.push(`목록(- …)으로 적습니다: ${line}`);
    }
  }
  if (Object.keys(items).length === 0) errors.push('소제목이 없습니다');
  for (const [name, list] of Object.entries(items)) {
    if (list.length === 0) errors.push(`"### ${name}" 아래에 항목이 없습니다`);
  }
  return { items, errors };
}

/** 조각을 모두 이슈 번호 차례로 읽는다. */
export function readFragments(root = '.') {
  const dir = join(root, FRAGMENT_DIR);
  const names = existsSync(dir) ? readdirSync(dir).filter((name) => name !== 'README.md') : [];
  return names
    .map((name) => {
      const path = `${FRAGMENT_DIR}/${name}`;
      const issue = Number(NAME.exec(name)?.[1] ?? NaN);
      if (Number.isNaN(issue)) {
        return { path, issue: 0, items: {}, errors: ['이름은 <이슈번호>-<요약>.md여야 합니다'] };
      }
      return { path, issue, ...parseFragment(readFileSync(join(dir, name), 'utf8')) };
    })
    .sort((a, b) => a.issue - b.issue || (a.path < b.path ? -1 : 1));
}

export function fragmentProblems(fragments) {
  return fragments.flatMap(({ path, errors }) => errors.map((error) => `${path}: ${error}`));
}

/** 조각을 사용자가 읽는 글로 모은다. */
export function renderChanges(fragments) {
  return Object.entries(SECTIONS)
    .map(([name, title]) => [title, fragments.flatMap(({ items }) => items[name] ?? [])])
    .filter(([, list]) => list.length > 0)
    .map(([title, list]) => `### ${title}\n\n${list.join('\n')}`)
    .join('\n\n');
}

/** 고친 것뿐이면 PATCH, 아니면 MINOR를 올린다. 당분간 0.x라 MAJOR는 제안하지 않는다. */
export function suggestVersion(latest, fragments) {
  const [major, minor, patch] = latest.split(/[.-]/).map(Number);
  const onlyFixes = fragments.every(({ items }) =>
    Object.keys(items).every((name) => name === 'Fixed' || name === 'Security'),
  );
  return onlyFixes ? `${major}.${minor}.${patch + 1}` : `${major}.${minor + 1}.0`;
}

/** `added`는 PR이 새로 더한 파일의 경로다. */
export function checkPr(title, added) {
  if (!/^(feat|fix)(\([^)]*\))?!?:/i.test(title)) {
    return { ok: true, message: '제목이 feat나 fix가 아니라서 조각이 없어도 됩니다.' };
  }
  const isFragment = (path) =>
    path.startsWith(`${FRAGMENT_DIR}/`) && NAME.test(path.slice(FRAGMENT_DIR.length + 1));
  // main으로 바로 보내는 핫픽스는 조각을 같은 PR에서 릴리스 노트로 모은다.
  const isNotes = (path) => /^docs\/releases\/v[^/]+\.md$/.test(path);
  const found = added.find((path) => isFragment(path) || isNotes(path));
  if (found) return { ok: true, message: `변경 기록: ${found}` };
  const message = `feat와 fix PR에는 변경 기록 조각을 더합니다: ${FRAGMENT_DIR}/<이슈번호>-<요약>.md(형식은 ${FRAGMENT_DIR}/README.md)`;
  const issue = Number(/\(#(\d+)\)\s*$/.exec(title)?.[1]);
  if (STARTED_BEFORE.includes(issue)) {
    return {
      ok: true,
      message: `::warning::${message}. 이 규칙보다 먼저 시작한 이슈라 막지 않습니다.`,
    };
  }
  return { ok: false, message: `::error::${message}` };
}

function addedFiles(base, head) {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
  const from = git('merge-base', base, head).trim();
  const diff = ['diff', '--name-only', '--no-renames', '--diff-filter=A', '-z'];
  return git(...diff, from, head)
    .split('\0')
    .filter(Boolean);
}

function main(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 2) args[argv[i]] = argv[i + 1];
  const { '--base': base, '--head': head, '--pr-json': prJson } = args;
  if (!base || !head) {
    console.error(
      '사용: node scripts/changelog.mjs --base <sha> --head <sha> [--pr-json <PR JSON>]',
    );
    return 2;
  }
  const title =
    prJson && existsSync(prJson)
      ? JSON.parse(readFileSync(prJson, 'utf8')).title
      : (process.env.PR_TITLE ?? '');
  const problems = fragmentProblems(readFragments());
  for (const problem of problems) console.log(`::error::${problem}`);
  const { ok, message } = checkPr(title, addedFiles(base, head));
  console.log(message);
  return ok && problems.length === 0 ? 0 : 1;
}

if (import.meta.main) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
