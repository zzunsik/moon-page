#!/usr/bin/env node
// 식별 정보 스캔(#4): 금지어(실명, 로컬 사용자 경로, 개인 파일명 등)가 공개 저장소에 올라가지 않게 막는다.
// 공개 저장소는 push한 순간 공개되므로 CI가 아니라 push 전(git pre-push 훅)에 막는다.
//
// 사용
//   node scripts/identifier-scan.mjs --pre-push [<원격 이름> [<원격 URL>]]
//     git pre-push 훅(.githooks/pre-push)이 부른다. 표준 입력의 `<로컬 ref> <로컬 sha> <원격 ref> <원격 sha>` 줄마다
//     ref 이름, annotated 태그 객체, push할 커밋(원격에 아직 없는 것)의 메시지·작성자·커미터·바뀐 파일 경로·더한 줄을 본다.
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
  // NFKC: 전각 영문·NFD로 쓴 한글 등을 같은 글자로 맞춘다.
  return text.normalize('NFKC').toLowerCase().replace(/\\+/g, '/');
}

/**
 * 목록 파일 바이트를 글자로 푼다. UTF-8(BOM 있어도 됨)과 BOM 있는 UTF-16(LE·BE)을 받는다.
 * 그 밖에 NUL이 있으면(BOM 없는 UTF-16 등) 조용히 통과하지 않도록 null을 돌려 push를 막게 한다.
 */
export function decodeDenylist(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe)
    return new TextDecoder('utf-16le').decode(buf.subarray(2));
  if (buf[0] === 0xfe && buf[1] === 0xff)
    return new TextDecoder('utf-16be').decode(buf.subarray(2));
  if (buf.includes(0)) return null;
  return new TextDecoder('utf-8').decode(buf);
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

/** pre-push 표준 입력의 줄: { localRef, localSha, remoteRef, remoteSha } */
export function parsePushLines(stdin) {
  const out = [];
  for (const line of String(stdin).split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 4) continue;
    const [localRef, localSha, remoteRef, remoteSha] = parts;
    out.push({ localRef, localSha, remoteRef, remoteSha });
  }
  return out;
}

/** push할 커밋(원격에 없는 것) 목록. 오래된 것부터. 태그 객체는 rev-list가 가리키는 커밋으로 푼다. */
export function commitsToPush({ cwd, lines, remote }) {
  const commits = [];
  const seen = new Set();
  for (const { localSha, remoteSha } of lines) {
    if (ZERO_RE.test(localSha)) continue; // 원격 ref 삭제
    let known = false;
    if (!ZERO_RE.test(remoteSha)) {
      try {
        git(cwd, ['cat-file', '-e', `${remoteSha}^{commit}`]);
        known = true;
      } catch {
        known = false;
      }
    }
    let range;
    if (known) range = [`^${remoteSha}`, localSha];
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

/** 커밋이 더하거나 바꾼 파일 경로(지운 파일은 뺀다). 병합 커밋은 첫 부모와 비교한다. */
function changedPaths(cwd, sha) {
  const parents = git(cwd, ['rev-list', '--parents', '-n', '1', sha]).trim().split(' ').slice(1);
  const range = parents.length ? [`${sha}^1`, sha] : ['--root', sha];
  const out = git(cwd, [
    'diff-tree',
    '-r',
    '-z',
    '--no-renames',
    '--name-only',
    '--diff-filter=d',
    ...range,
  ]);
  return out.split('\0').filter(Boolean);
}

/**
 * -U0 diff에서 파일별로 더한 줄과 그 줄 번호를 꺼낸다. 머리줄(+++ 등)은 헝크 밖에서만 읽고,
 * 헝크 안에서는 @@ 머리의 줄 수만큼 세므로 내용이 "++ …"인 줄도 더한 줄로 본다.
 */
export function addedLines(diffText) {
  const out = [];
  let path = null;
  let oldLeft = 0;
  let newLeft = 0;
  let line = 0;
  for (const raw of diffText.split('\n')) {
    if (oldLeft > 0 || newLeft > 0) {
      if (raw.startsWith('+')) {
        if (path) out.push({ path, line, text: raw.slice(1) });
        line++;
        newLeft--;
      } else if (raw.startsWith('-')) {
        oldLeft--;
      } else if (raw.startsWith(' ')) {
        line++;
        oldLeft--;
        newLeft--;
      }
      continue;
    }
    if (raw.startsWith('diff --git ')) {
      path = null;
      continue;
    }
    if (raw.startsWith('+++ ')) {
      const p = raw.slice(4).replace(/^"(.*)"$/, '$1');
      path = p === '/dev/null' ? null : p.replace(/^b\//, '');
      continue;
    }
    const h = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(raw);
    if (h) {
      oldLeft = h[1] === undefined ? 1 : Number(h[1]);
      line = Number(h[2]);
      newLeft = h[3] === undefined ? 1 : Number(h[3]);
    }
  }
  return out;
}

/** 커밋 하나의 메시지, 작성자·커미터, 바뀐 파일 경로, 더한 줄을 본다. */
export function scanCommit({ cwd, sha, terms }) {
  const findings = [];
  const short = sha.slice(0, 12);
  if (hasTerm(git(cwd, ['log', '-1', '--format=%B', sha]), terms)) {
    findings.push(`커밋 ${short} 메시지`);
  }
  if (hasTerm(git(cwd, ['log', '-1', '--format=%an%n%ae%n%cn%n%ce', sha]), terms)) {
    findings.push(`커밋 ${short} 작성자·커미터(이름이나 이메일)`);
  }
  // 경로는 diff 본문이 아니라 diff-tree로 받는다. 바이너리·빈 파일은 diff에 +++ 줄이 없다.
  const badPaths = new Set();
  for (const path of changedPaths(cwd, sha)) {
    if (hasTerm(path, terms)) badPaths.add(path);
  }
  if (badPaths.size) findings.push(`커밋 ${short}의 파일 경로 ${badPaths.size}개`);
  const diff = git(cwd, [
    'show',
    '--format=',
    '-U0',
    '--no-color',
    '--no-ext-diff',
    '--no-textconv', // 사용자 설정의 textconv(pdf 등 변환기)를 쓰지 않는다
    // -diff·binary 속성 파일(예: tests/fixtures/**)도 내용을 내게 한다. 바이너리 판정은 아래에서 직접 한다.
    '--text',
    '--no-renames',
    '--diff-merges=first-parent',
    sha,
  ]);
  const binary = new Map();
  const isBinaryAt = (path) => {
    if (!binary.has(path)) {
      let buf;
      try {
        buf = execFileSync('git', ['cat-file', 'blob', `${sha}:${path}`], {
          cwd,
          stdio: ['ignore', 'pipe', 'ignore'],
          maxBuffer: 256 * 1024 * 1024,
        });
      } catch {
        buf = Buffer.alloc(0); // 서브모듈·심볼릭 링크 등: diff에 나온 글자를 그대로 본다
      }
      binary.set(path, isBinary(buf));
    }
    return binary.get(path);
  };
  for (const a of addedLines(diff)) {
    if (hasTerm(a.path, terms)) continue; // 경로를 찍을 수 없으므로 위에서 커밋만 알렸다
    if (!hasTerm(a.text, terms) || isBinaryAt(a.path)) continue;
    findings.push(`${a.path}:${a.line} (커밋 ${short})`);
  }
  return findings;
}

/** push하는 ref 이름과 annotated 태그 객체(메시지, 태거)를 본다. */
function scanRefs({ cwd, lines, terms }) {
  const findings = [];
  lines.forEach(({ localRef, localSha, remoteRef }, i) => {
    if (hasTerm(localRef, terms) || hasTerm(remoteRef, terms)) {
      findings.push(`push하는 ref 이름(표준 입력 ${i + 1}번째 줄)`);
    }
    if (ZERO_RE.test(localSha)) return;
    // 태그가 태그를 가리킬 수도 있으므로 커밋이 나올 때까지 푼다.
    let obj = localSha;
    for (let depth = 0; depth < 10; depth++) {
      if (git(cwd, ['cat-file', '-t', obj]).trim() !== 'tag') break;
      const body = git(cwd, ['cat-file', 'tag', obj]);
      if (hasTerm(body, terms)) findings.push(`태그 객체 ${obj.slice(0, 12)}(이름·태거·메시지)`);
      obj = /^object ([0-9a-f]+)/m.exec(body)?.[1];
      if (!obj) break;
    }
  });
  return findings;
}

export function scanPush({ cwd, terms, stdin, remote }) {
  const lines = parsePushLines(stdin);
  const commits = commitsToPush({ cwd, lines, remote });
  const findings = scanRefs({ cwd, lines, terms });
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
  const decoded = existsSync(listPath) ? decodeDenylist(readFileSync(listPath)) : undefined;
  if (decoded === null) {
    console.error(
      [
        '식별 정보 스캔: 금지어 목록 파일의 인코딩을 읽을 수 없습니다(BOM 없이 NUL 바이트가 있음).',
        `  찾은 곳: ${listPath}`,
        '  UTF-8로 다시 저장하세요. 예: PowerShell은 Set-Content -Encoding utf8. 목록 없이는 push를 막습니다.',
      ].join('\n'),
    );
    return 1;
  }
  const terms = decoded === undefined ? null : parseDenylist(decoded);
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
    // git 오류 메시지에는 파일 경로나 ref 이름(금지어가 섞일 수 있음)이 들어가므로 찍지 않는다.
    console.error(
      `식별 정보 스캔: git 조회에 실패해 push를 막습니다(종료 코드 ${e.status ?? '?'}). 금지어가 섞일 수 있어 git 메시지는 찍지 않습니다.`,
    );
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
