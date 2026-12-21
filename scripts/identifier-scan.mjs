#!/usr/bin/env node
// 식별 정보 스캔(#4): 추적 파일과 커밋 메시지에 금지어(실명, 로컬 사용자 경로, 개인 파일명 등)가 있는지 본다.
//
// 사용: node scripts/identifier-scan.mjs [--base <sha> --head <sha>] [--skip-if-missing]
//   금지어 목록은 환경 변수 IDENTIFIER_DENYLIST에서 읽는다(한 줄에 하나, 빈 줄과 #으로 시작하는 줄은 무시).
//   저장소에는 목록을 두지 않는다. CI는 GitHub Secrets의 IDENTIFIER_DENYLIST를 넘긴다.
//   - 파일: 작업 폴더의 추적 파일 전체(git ls-files)의 내용과 경로
//   - 커밋 메시지: --base와 --head를 주면 merge-base..head 범위, 없으면 보지 않는다
//   대소문자를 무시하고, 경로 구분자 `\`(여러 개 포함)와 `/`를 같게 본다.
//   맞은 곳은 `파일:줄`이나 커밋 SHA만 찍는다(경로에 있으면 `git ls-files` 순번). 맞은 단어는 어디에도 찍지 않는다.
//   --skip-if-missing: 목록이 비었으면 건너뜀으로 표시하고 통과한다(시크릿을 읽을 수 없는 포크 PR용).
// 종료 코드: 0 통과(또는 건너뜀), 1 금지어 발견, 2 사용법 오류·목록 없음·git 오류.
//
// Node 내장 모듈만 쓴다. 자체 테스트는 scripts/identifier-scan.test.mjs다.

import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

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

const isBinary = (buf) => buf.subarray(0, 8000).includes(0);

/** 텍스트에서 금지어가 나온 줄 번호(1부터) 목록. */
export function matchLines(text, terms) {
  const hits = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const n = normalize(lines[i]);
    if (terms.some((t) => n.includes(t))) hits.push(i + 1);
  }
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

export function scan({ cwd, terms, base, head }) {
  const findings = [];
  let binaries = 0;
  const files = git(cwd, ['ls-files', '-z']).split('\0').filter(Boolean);
  for (const [index, path] of files.entries()) {
    // 경로에 금지어가 있으면 경로를 찍을 수 없으므로 `git ls-files`의 순번으로 알린다.
    if (matchLines(path, terms).length) {
      findings.push(`git ls-files ${index + 1}번째 파일의 경로`);
      continue;
    }
    let buf;
    try {
      buf = readFileSync(join(cwd, path));
    } catch {
      continue; // 작업 폴더에서 지운 추적 파일
    }
    if (isBinary(buf)) {
      binaries++;
      continue;
    }
    for (const line of matchLines(buf.toString('utf8'), terms)) findings.push(`${path}:${line}`);
  }
  let commits = 0;
  if (base && head) {
    const mergeBase = git(cwd, ['merge-base', base, head]).trim();
    const log = git(cwd, ['log', '--format=%H%x00%B%x1e', `${mergeBase}..${head}`]);
    for (const entry of log.split('\x1e')) {
      const [sha, message] = entry.replace(/^\s+/, '').split('\0');
      if (!sha) continue;
      commits++;
      if (matchLines(message ?? '', terms).length) findings.push(`커밋 ${sha.slice(0, 12)} 메시지`);
    }
  }
  return { findings, files: files.length, binaries, commits };
}

function parseArgs(argv) {
  const args = { skipIfMissing: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--skip-if-missing') {
      args.skipIfMissing = true;
      continue;
    }
    const m = /^--(base|head)$/.exec(argv[i]);
    if (!m || i + 1 >= argv.length) throw new Error(`알 수 없는 인자: ${argv[i]}`);
    args[m[1]] = argv[++i];
  }
  if (Boolean(args.base) !== Boolean(args.head)) throw new Error('--base와 --head는 함께 줍니다');
  return args;
}

export function main(argv = process.argv.slice(2), env = process.env, cwd = process.cwd()) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    console.error(e.message);
    console.error(
      '사용: node scripts/identifier-scan.mjs [--base <sha> --head <sha>] [--skip-if-missing]',
    );
    return 2;
  }
  const terms = parseDenylist(env.IDENTIFIER_DENYLIST);
  if (terms.length === 0) {
    if (args.skipIfMissing) {
      report(
        [
          '건너뜀: 금지어 목록(IDENTIFIER_DENYLIST)을 읽을 수 없습니다(포크 PR). 머지 뒤 push CI에서 검사합니다.',
        ],
        env,
      );
      return 0;
    }
    console.error(
      '금지어 목록(IDENTIFIER_DENYLIST)이 비었습니다. 저장소 시크릿을 등록했는지 확인하세요.',
    );
    return 2;
  }
  let result;
  try {
    result = scan({ cwd, terms, base: args.base, head: args.head });
  } catch (e) {
    console.error(`git 조회에 실패했습니다: ${e.message}`);
    return 2;
  }
  const { findings, files, binaries, commits } = result;
  const out = [
    `금지어 ${terms.length}개로 추적 파일 ${files}개(바이너리 ${binaries}개 건너뜀)와 커밋 메시지 ${commits}개를 봤습니다.`,
  ];
  if (findings.length === 0) {
    out.push('금지어가 없습니다.');
    report(out, env);
    return 0;
  }
  out.push(`금지어가 나온 곳 ${findings.length}건(맞은 단어는 찍지 않습니다):`);
  for (const f of findings) out.push(`  - ${f}`);
  out.push('해당 줄을 지우거나 지어낸 값으로 바꾸세요. 커밋 메시지라면 소유자에게 알리세요.');
  report(out, env);
  return 1;
}

function report(lines, env) {
  const text = lines.join('\n');
  console.log(text);
  if (env.GITHUB_STEP_SUMMARY) {
    try {
      appendFileSync(env.GITHUB_STEP_SUMMARY, `### 식별 정보 스캔\n\n\`\`\`\n${text}\n\`\`\`\n`);
    } catch {
      // 요약은 보조 출력이다.
    }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exitCode = main();
}
