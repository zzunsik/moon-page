#!/usr/bin/env node
// 식별 정보 스캔(#4): 금지어(실명, 로컬 사용자 경로, 개인 파일명 등)가 공개 저장소에 올라가지 않게 막는다.
// 공개 저장소는 push한 순간 공개되므로 CI가 아니라 push 전(git pre-push 훅)에 막는다.
//
// 사용
//   node scripts/identifier-scan.mjs --pre-push [<원격 이름> [<원격 URL>]]
//     git pre-push 훅(.githooks/pre-push)이 부른다. 표준 입력의 `<로컬 ref> <로컬 sha> <원격 ref> <원격 sha>` 줄마다
//     push할 커밋(원격에 아직 없는 것)의 더한 줄, 파일 경로, 커밋 메시지를 본다.
//   node scripts/identifier-scan.mjs
//     작업 폴더의 추적 파일 전체(git ls-files)의 내용과 경로를 본다. 손으로 점검할 때 쓴다.
//   --denylist <파일>: 금지어 목록 파일. 없으면 환경 변수 MOON_PAGE_DENYLIST, 그것도 없으면
//     ~/.config/moon-page/identifier-denylist.txt (DEFAULT_DENYLIST)
// 목록 형식: 한 줄에 하나, 빈 줄과 #으로 시작하는 줄은 무시. 저장소에는 두지 않는다.
// 대소문자를 무시하고 경로 구분자 `\`(여러 개 포함)와 `/`를 같게 본다.
// 맞은 곳은 `파일:줄`과 커밋 해시만 찍는다. 맞은 단어와, 금지어가 든 파일 경로는 찍지 않는다.
// 종료 코드: 0 통과, 1 금지어 발견 또는 목록 파일 없음(push를 막는다), 2 사용법·git 오류.
//
// Node 내장 모듈만 쓴다. 자체 테스트는 scripts/identifier-scan.test.mjs다.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const DEFAULT_DENYLIST = join(homedir(), '.config', 'moon-page', 'identifier-denylist.txt');
const ZERO_RE = /^0+$/;

/** 비교용으로 고친 문자열: 소문자, 역슬래시 묶음은 `/` 하나. */
export function normalize(text) {
  return text.toLowerCase().replace(/\\+/g, '/');
}

export function parseDenylist(raw) {
  return String(raw ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('#'))
    .map(normalize);
}

const hasTerm = (text, terms) => {
  const n = normalize(text);
  return terms.some((t) => n.includes(t));
};

const isBinary = (buf) => buf.subarray(0, 8000).includes(0);

/** 텍스트에서 금지어가 나온 줄 번호(1부터) 목록. */
export function matchLines(text, terms) {
  const hits = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) if (hasTerm(lines[i], terms)) hits.push(i + 1);
  return hits;
}

function git(cwd, args) {
  return execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 256 * 1024 * 1024,
  });
}

/** 추적 파일 전체를 본다(손 점검용). */
export function scanTree({ cwd, terms }) {
  const findings = [];
  const files = git(cwd, ['ls-files', '-z']).split('\0').filter(Boolean);
  for (const [index, path] of files.entries()) {
    // 경로에 금지어가 있으면 경로를 찍을 수 없으므로 `git ls-files`의 순번으로 알린다.
    if (hasTerm(path, terms)) {
      findings.push(`git ls-files ${index + 1}번째 파일의 경로`);
      continue;
    }
    let buf;
    try {
      buf = readFileSync(join(cwd, path));
    } catch {
      continue; // 작업 폴더에서 지운 추적 파일
    }
    if (isBinary(buf)) continue;
    for (const line of matchLines(buf.toString('utf8'), terms)) findings.push(`${path}:${line}`);
  }
  return { findings, summary: `추적 파일 ${files.length}개` };
}

/** pre-push 표준 입력에서 push할 커밋(원격에 없는 것) 목록을 만든다. 오래된 것부터. */
export function commitsToPush({ cwd, stdin, remote }) {
  const commits = [];
  const seen = new Set();
  for (const line of String(stdin).split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 4) continue;
    const [, localSha, , remoteSha] = parts;
    if (ZERO_RE.test(localSha)) continue; // 원격 브랜치 삭제
    let range;
    let known = false;
    if (!ZERO_RE.test(remoteSha)) {
      try {
        git(cwd, ['cat-file', '-e', `${remoteSha}^{commit}`]);
        known = true;
      } catch {
        known = false;
      }
    }
    if (known) range = [`${remoteSha}..${localSha}`];
    else if (remote) range = [localSha, '--not', `--remotes=${remote}`];
    else range = [localSha];
    const out = git(cwd, ['rev-list', '--reverse', ...range]);
    for (const sha of out.split('\n').filter(Boolean)) {
      if (!seen.has(sha)) {
        seen.add(sha);
        commits.push(sha);
      }
    }
  }
  return commits;
}

/** 커밋 하나의 메시지, 바뀐 파일 경로, 더한 줄을 본다. */
export function scanCommit({ cwd, sha, terms }) {
  const findings = [];
  const short = sha.slice(0, 12);
  if (hasTerm(git(cwd, ['log', '-1', '--format=%B', sha]), terms)) {
    findings.push(`커밋 ${short} 메시지`);
  }
  // 병합 커밋은 첫 부모와 비교한다. 줄 번호는 이 커밋의 파일 기준이다.
  const diff = git(cwd, [
    'show',
    '--format=',
    '-U0',
    '--no-color',
    '--no-ext-diff',
    '--no-renames',
    '--diff-merges=first-parent',
    sha,
  ]);
  let path = null;
  let line = 0;
  for (const raw of diff.split('\n')) {
    if (raw.startsWith('diff --git ')) {
      path = null;
      continue;
    }
    if (raw.startsWith('+++ ')) {
      const p = raw.slice(4).replace(/^"(.*)"$/, '$1');
      path = p === '/dev/null' ? null : p.replace(/^b\//, '');
      if (path && hasTerm(path, terms)) {
        findings.push(`커밋 ${short}의 파일 경로`);
        path = null; // 경로를 찍을 수 없으므로 내용은 따로 보고하지 않는다
      }
      continue;
    }
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (h) {
      line = Number(h[1]);
      continue;
    }
    if (!path) continue;
    if (raw.startsWith('+')) {
      if (hasTerm(raw.slice(1), terms)) findings.push(`${path}:${line} (커밋 ${short})`);
      line++;
    }
  }
  return findings;
}

export function scanPush({ cwd, terms, stdin, remote }) {
  const commits = commitsToPush({ cwd, stdin, remote });
  const findings = [];
  for (const sha of commits) findings.push(...scanCommit({ cwd, sha, terms }));
  return { findings, summary: `push할 커밋 ${commits.length}개` };
}

function parseArgs(argv) {
  const args = { prePush: false, rest: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--pre-push') args.prePush = true;
    else if (argv[i] === '--denylist') {
      if (i + 1 >= argv.length) throw new Error('--denylist 뒤에 파일이 필요합니다');
      args.denylist = argv[++i];
    } else if (argv[i].startsWith('--')) throw new Error(`알 수 없는 인자: ${argv[i]}`);
    else if (args.prePush) args.rest.push(argv[i]);
    else throw new Error(`알 수 없는 인자: ${argv[i]}`);
  }
  return args;
}

function readStdin() {
  try {
    return readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

export function main(
  argv = process.argv.slice(2),
  env = process.env,
  cwd = process.cwd(),
  stdin = undefined,
) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    console.error(e.message);
    console.error(
      '사용: node scripts/identifier-scan.mjs [--pre-push [<원격> [<URL>]]] [--denylist <파일>]',
    );
    return 2;
  }
  const listPath = args.denylist || env.MOON_PAGE_DENYLIST || DEFAULT_DENYLIST;
  const terms = existsSync(listPath) ? parseDenylist(readFileSync(listPath, 'utf8')) : null;
  if (!terms || terms.length === 0) {
    console.error(
      [
        terms
          ? '식별 정보 스캔: 금지어 목록 파일이 비었습니다.'
          : '식별 정보 스캔: 금지어 목록 파일이 없습니다.',
        `  찾은 곳: ${listPath}`,
        '  이 파일(저장소 밖)에 금지어를 한 줄에 하나씩 적으세요. 빈 줄과 #으로 시작하는 줄은 무시합니다.',
        '  다른 곳에 두려면 환경 변수 MOON_PAGE_DENYLIST에 경로를 적습니다. 자세한 것은 AGENTS.md "식별 정보 스캔".',
        args.prePush ? '  목록 없이는 push를 막습니다.' : '',
      ]
        .filter(Boolean)
        .join('\n'),
    );
    return 1;
  }
  let result;
  try {
    result = args.prePush
      ? scanPush({ cwd, terms, stdin: stdin ?? readStdin(), remote: args.rest[0] })
      : scanTree({ cwd, terms });
  } catch (e) {
    console.error(`식별 정보 스캔: git 조회에 실패했습니다: ${e.message}`);
    return 2;
  }
  const { findings, summary } = result;
  if (findings.length === 0) {
    console.log(`식별 정보 스캔: 금지어 ${terms.length}개, ${summary}. 금지어가 없습니다.`);
    return 0;
  }
  const out = [
    `식별 정보 스캔: ${summary}에서 금지어가 나온 곳 ${findings.length}건(맞은 단어는 찍지 않습니다):`,
    ...findings.map((f) => `  - ${f}`),
  ];
  if (args.prePush) {
    out.push('push를 막았습니다. 해당 줄을 지우거나 지어낸 값으로 바꾸세요.');
    out.push(
      '이미 커밋한 것이면 push하기 전에 그 커밋을 고쳐야 합니다(git rebase 등). 모르면 소유자에게 묻습니다.',
    );
  }
  console.error(out.join('\n'));
  return 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exitCode = main();
}
