#!/usr/bin/env node
// test-guard: PR이 기존 테스트를 지우거나 약하게 바꾸지 않았는지 본다(#4).
// next-set의 scripts/test-guard.mjs를 Rust와 TypeScript에 맞게 옮겼다.
//
// 사용: node scripts/test-guard.mjs --base <base sha> --head <head sha> [--pr-json <파일>]
//   두 커밋의 merge-base와 head를 비교한다. PR 본문은 --pr-json(GitHub API의 PR JSON)에서 먼저 읽고,
//   없으면 환경 변수 PR_BODY에서 읽는다.
// 종료 코드: 0 통과(위반 없음 또는 예외 표기 있음), 1 위반, 2 사용법·git 오류.
//
// Node 내장 모듈만 쓴다. 자체 테스트는 scripts/test-guard.test.mjs다.
// 판정 규칙은 AGENTS.md "테스트"와 docs/testing.md에 있다.

import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const EXCEPTION_PREFIX = '테스트 기대값 변경';

const RUST_RE = /\.rs$/;
// 화면 시험과 연기 시험 폴더는 도우미(열기, 오류 검사)도 시험의 일부라 이름과 상관없이 본다.
const TS_TEST_RE =
  /\.(?:test|spec)\.(?:[cm]?[jt]s|tsx|jsx)$|^tests\/(?:ui|smoke)\/(?!pages\/).*\.[cm]?[jt]s$/;
// 스크린샷 기준 이미지. 화면을 일부러 바꾼 PR에서만 바꾼다.
const BASELINE_RE = /^tests\/ui\/baseline\/.*\.png$/;
// 고정 파일(fixtures). 더하는 것은 괜찮고 바꾸거나 지우면 위반이다.
const FIXTURE_RE = /(?:^|\/)(?:tests\/fixtures|__fixtures__)\//;
// Rust 통합 테스트 폴더(`tests/`)와 `#[cfg(test)] mod tests;`로 뺀 `tests.rs`. 파일 전체가 테스트 영역이다.
const RUST_TESTS_DIR_RE = /(?:^|\/)tests(?:\/|\.rs$)/;

// Rust 테스트 함수에 붙는 속성.
const RUST_TEST_ATTR_RE = /#\[\s*(?:test|tokio::test|rstest)\b/;
const RUST_CFG_TEST_RE = /#\[\s*cfg\s*\(\s*test\s*\)\s*\]/;
const RUST_VERIFY_RES = [
  RUST_CFG_TEST_RE, // #[cfg(test)]를 지우거나 바꾸면 모듈의 테스트가 빠진다
  /\b(?:debug_)?assert(?:_eq|_ne|_matches)?\s*!/,
  /\bpanic\s*!/,
  /\.expect\s*\(/,
  /\.unwrap\s*\(/,
];
// 테스트를 끄거나 컴파일에서 빼는 속성. 어디에 더해도 위반이다.
// 바깥 속성 #[…]과 안쪽 속성 #![…] 모두 본다.
const RUST_SKIP_RES = [
  /#!?\[\s*ignore\b/,
  /#!?\[\s*cfg_attr\s*\(.*\bignore\b/,
  // 항상 거짓인 cfg: #[cfg(any())], #[cfg(not(all()))], #[cfg(false)]
  /#!?\[\s*cfg\s*\(\s*(?:any\s*\(\s*\)|not\s*\(\s*all\s*\(\s*\)\s*\)|false\b)/,
];
// 기존 테스트가 있는 .rs 파일에서 더하거나 바꾸면 위치와 상관없이 위반인 속성 줄(rustfmt가 정리한 한 줄 속성).
// #[cfg(unix)]처럼 CI(Windows)에서 거짓인 조건, 주석을 사이에 둔 속성, mod tests; 선언 위의 속성 등
// 막는다. 잡지 못하는 모양은 AGENTS.md "test-guard"의 한계에 있다.
// 의도한 변경이면 예외 표기로 넘긴다. 새 파일에는 적용하지 않는다.
const RUST_ATTR_RE = /#!?\[[^\]]*\b(?:cfg|cfg_attr|ignore|should_panic)\b/;
const RUST_ATTR_START_RE = /#!?\[\s*(?:cfg|cfg_attr|ignore|should_panic)\b/;

// TS 테스트 호출. it(…), test(…), it.each(…)(…) 등.
const TS_TEST_CALL_RE =
  /^\s*(?:it|test)(?:\.each\s*(?:\(|`))?[\s\S]*?\(\s*(['"`])((?:\\.|(?!\1).)*)\1/;
const TS_TEST_START_RE = /^\s*(?:it|test)\s*(?:\.\s*\w+\s*)?[(`]/;
const TS_VERIFY_RES = [/\bexpect\s*[.(]/, /\bassert(?:\.\w+)?\s*\(/];
// 점 표기로 쓴 수식어 체인의 어디에 붙어도 잡는다: describe.concurrent.skip, it.sequential.only, test.each([]).skip 등.
const TS_SKIP_RES = [
  /\b(?:it|test|describe|suite|bench)(?:\s*\.\s*\w+(?:\s*\([^)]*\))?)*\s*\.\s*(?:skip|only|todo|fails|fixme|skipIf|runIf)\b/,
  // axe 규칙이나 화면 일부를 검사에서 빼는 것(AGENTS.md "화면 작업"의 접근성 예외 절차)
  /\.\s*(?:disableRules|exclude)\s*\(/,
  /\bx(?:it|test|describe|suite)\b/,
  /\bf(?:it|describe)\s*\(/,
  /\b(?:skip|only|todo)\s*:\s*(?:true|['"`])/,
  /\b(?:t|ctx|context)\s*\.\s*(?:skip|todo)\s*\(/,
];

export function kindOf(path) {
  if (FIXTURE_RE.test(path)) return 'fixture';
  if (BASELINE_RE.test(path)) return 'baseline';
  if (RUST_RE.test(path)) return 'rust';
  if (TS_TEST_RE.test(path)) return 'ts';
  return null;
}

/**
 * 소스의 각 줄에서 주석과 문자열 내용을 공백으로 지운 "코드" 줄을 만든다.
 * 여러 줄에 걸친 블록 주석·문자열도 다룬다. 괄호 짝 찾기와 검사 대상 판정에 쓴다.
 * 문자열 따옴표 자체는 남겨 `it('이름'` 같은 모양은 유지한다.
 */
export function maskSource(text, lang) {
  const lines = text.split(/\r?\n/);
  const out = [];
  // state: null | 'block' | {q: '"'|"'"|'`', raw: n} ; 블록 주석은 중첩(Rust) 깊이를 센다.
  let state = null;
  let blockDepth = 0;
  const tmplStack = []; // TS 템플릿 안 ${ } 깊이
  for (const line of lines) {
    let res = '';
    let i = 0;
    while (i < line.length) {
      const c = line[i];
      const n = line[i + 1];
      if (state === 'block') {
        if (c === '*' && n === '/') {
          blockDepth--;
          res += '  ';
          i += 2;
          if (blockDepth === 0) state = null;
        } else if (lang === 'rust' && c === '/' && n === '*') {
          blockDepth++;
          res += '  ';
          i += 2;
        } else {
          res += ' ';
          i++;
        }
        continue;
      }
      if (state && typeof state === 'object') {
        if (state.raw !== undefined) {
          const close = '"' + '#'.repeat(state.raw);
          if (line.startsWith(close, i)) {
            res += close;
            i += close.length;
            state = null;
          } else {
            res += ' ';
            i++;
          }
          continue;
        }
        if (c === '\\') {
          res += '  ';
          i += 2;
          continue;
        }
        if (state.q === '`' && c === '$' && n === '{') {
          tmplStack.push(0);
          res += '${';
          i += 2;
          state = null;
          continue;
        }
        if (c === state.q) {
          res += c;
          i++;
          state = null;
          continue;
        }
        res += ' ';
        i++;
        continue;
      }
      // 코드 상태
      if (c === '/' && n === '/') break;
      if (c === '/' && n === '*') {
        state = 'block';
        blockDepth = 1;
        res += '  ';
        i += 2;
        continue;
      }
      if (lang === 'rust') {
        const raw = /^b?r(#*)"/.exec(line.slice(i));
        if (raw && !/\w/.test(line[i - 1] ?? '')) {
          res += raw[0];
          i += raw[0].length;
          state = { raw: raw[1].length };
          continue;
        }
        if (c === "'") {
          // 문자 리터럴이면 건너뛰고, 아니면 수명(lifetime) 표시로 본다.
          const ch = /^'(?:\\(?:u\{[0-9a-fA-F]+\}|x[0-9a-fA-F]{2}|.)|[^\\'])'/.exec(line.slice(i));
          if (ch) {
            res += "'" + ' '.repeat(ch[0].length - 2) + "'";
            i += ch[0].length;
          } else {
            res += c;
            i++;
          }
          continue;
        }
        if (c === '"') {
          state = { q: '"' };
          res += c;
          i++;
          continue;
        }
      } else {
        if (c === '"' || c === "'" || c === '`') {
          state = { q: c };
          res += c;
          i++;
          continue;
        }
        if (tmplStack.length) {
          if (c === '{') tmplStack[tmplStack.length - 1]++;
          else if (c === '}') {
            if (tmplStack[tmplStack.length - 1] === 0) {
              tmplStack.pop();
              state = { q: '`' };
              res += c;
              i++;
              continue;
            }
            tmplStack[tmplStack.length - 1]--;
          }
        }
      }
      res += c;
      i++;
    }
    // 끝나지 않은 일반 문자열(Rust의 여러 줄 문자열, TS 템플릿)은 다음 줄로 이어진다.
    if (state && typeof state === 'object' && state.q && state.q !== '`' && lang !== 'rust')
      state = null;
    out.push(res);
  }
  return out;
}

/** masked 줄 배열에서 (row, col)부터 처음 여는 `open` 괄호의 짝이 닫히는 줄 번호(0부터)를 찾는다. */
function findBlockEnd(masked, row, col, open, close) {
  let depth = 0;
  let started = false;
  for (let r = row; r < masked.length; r++) {
    const s = masked[r];
    for (let c = r === row ? col : 0; c < s.length; c++) {
      if (s[c] === open) {
        depth++;
        started = true;
      } else if (s[c] === close && started) {
        depth--;
        if (depth === 0) return r;
      }
    }
  }
  return masked.length - 1;
}

/** 이름 목록에 같은 이름이 또 나오면 `이름#2`처럼 순번을 붙인다. */
function uniqueNames(items) {
  const seen = new Map();
  for (const it of items) {
    const n = (seen.get(it.name) ?? 0) + 1;
    seen.set(it.name, n);
    if (n > 1) it.name = `${it.name}#${n}`;
  }
  return items;
}

/**
 * 테스트 함수와 테스트 영역을 찾는다. 줄 번호는 1부터.
 * tests: [{ name, start, end }], regions: [{ start, end }] (검증 줄 삭제를 보는 범위)
 */
export function findTests(text, lang, path = '') {
  const masked = maskSource(text, lang);
  const tests = [];
  const regions = [];
  if (lang === 'rust') {
    if (RUST_TESTS_DIR_RE.test(path)) regions.push({ start: 1, end: masked.length });
    for (let i = 0; i < masked.length; i++) {
      const code = masked[i];
      if (RUST_CFG_TEST_RE.test(code)) {
        for (let j = i; j < Math.min(masked.length, i + 10); j++) {
          const m = /\bmod\s+\w+/.exec(masked[j]);
          if (!m) continue;
          const rest = masked[j].slice(m.index);
          if (/^mod\s+\w+\s*;/.test(rest)) break;
          const end = findBlockEnd(masked, j, m.index, '{', '}');
          // 모듈 위에 붙은 다른 속성 줄(#[cfg(unix)] 등)도 영역에 넣는다.
          let start = i;
          while (start > 0 && /^\s*#\[/.test(masked[start - 1])) start--;
          regions.push({ start: start + 1, end: end + 1 });
          break;
        }
      }
      if (RUST_TEST_ATTR_RE.test(code)) {
        for (let j = i; j < Math.min(masked.length, i + 15); j++) {
          const m = /\bfn\s+(\w+)/.exec(masked[j]);
          if (!m) continue;
          const end = findBlockEnd(masked, j, m.index, '{', '}');
          // 범위는 바로 위에 붙은 속성 줄(#[should_panic], #[cfg(…)] 등)부터 잡는다.
          let start = i;
          while (start > 0 && /^\s*#\[/.test(masked[start - 1])) start--;
          tests.push({ name: m[1], start: start + 1, end: end + 1 });
          i = j;
          break;
        }
      }
    }
    // 테스트 영역 안의 다른 함수(도우미)도 테스트처럼 통째로 비교한다. 도우미에 return을 끼워
    // 검증을 건너뛰게 하는 것을 막는다.
    for (let i = 0; i < masked.length; i++) {
      if (!within(regions, i + 1) || within(tests, i + 1)) continue;
      const m = /\bfn\s+(\w+)/.exec(masked[i]);
      if (!m) continue;
      const end = findBlockEnd(masked, i, m.index, '{', '}');
      let start = i;
      while (start > 0 && /^\s*#\[/.test(masked[start - 1])) start--;
      tests.push({ name: m[1], start: start + 1, end: end + 1, helper: true });
      i = end;
    }
  } else {
    regions.push({ start: 1, end: masked.length });
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < masked.length; i++) {
      if (!TS_TEST_START_RE.test(masked[i])) continue;
      const m = TS_TEST_CALL_RE.exec(lines.slice(i, i + 3).join('\n'));
      // 이름이 문자열이 아니면 그 줄을 이름으로 쓴다. 줄 번호를 쓰면 위에 줄을 더했을 때 지운 것으로 본다.
      const name = m ? m[2] : lines[i].trim();
      const col = masked[i].search(/[(`]/);
      // it.each`…`(이름, fn) 처럼 괄호가 둘 이상인 경우 마지막 여는 괄호의 짝까지 본다.
      let end = findBlockEnd(masked, i, col, '(', ')');
      for (;;) {
        const after = masked[end].slice(masked[end].lastIndexOf(')') + 1);
        if (!/^\s*\(/.test(after)) break;
        end = findBlockEnd(masked, end, masked[end].lastIndexOf(')') + 1, '(', ')');
      }
      tests.push({ name, start: i + 1, end: end + 1 });
    }
  }
  return { tests: uniqueNames(tests), regions, masked };
}

function rules(lang) {
  return lang === 'rust'
    ? { verify: RUST_VERIFY_RES, skip: RUST_SKIP_RES }
    : { verify: TS_VERIFY_RES, skip: TS_SKIP_RES };
}

/** `git diff -U0` 출력에서 지운 줄(base 줄 번호)과 더한 줄(head 줄 번호, 끼워 넣기만 했으면 base에서 앞 줄 번호)을 꺼낸다. */
export function parseUnifiedDiff(diffText) {
  const removed = [];
  const added = [];
  let oldLine = 0;
  let newLine = 0;
  let anchor = 0;
  let inHunk = false;
  for (const raw of diffText.split('\n')) {
    const h = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(raw);
    if (h) {
      oldLine = Number(h[1]);
      const oldCount = h[2] === undefined ? 1 : Number(h[2]);
      newLine = Number(h[3]);
      anchor = oldCount === 0 ? oldLine : null;
      inHunk = true;
      continue;
    }
    if (!inHunk) continue;
    if (raw.startsWith('-') && !raw.startsWith('---')) {
      removed.push({ line: oldLine, text: raw.slice(1) });
      oldLine++;
    } else if (raw.startsWith('+') && !raw.startsWith('+++')) {
      added.push({ line: newLine, after: anchor, text: raw.slice(1) });
      newLine++;
    } else if (raw.startsWith('diff ')) {
      inHunk = false;
    }
  }
  return { removed, added };
}

/** PR 본문에서 예외 사유를 찾는다. HTML 주석 안의 안내 문구와 `<사유>` 같은 자리표시는 세지 않는다. */
export function findExceptionReasons(body) {
  const reasons = [];
  const clean = String(body ?? '').replace(/<!--[\s\S]*?-->/g, '');
  const re = new RegExp(
    `^\\s*(?:[-*]\\s+)?(?:\\*\\*)?${EXCEPTION_PREFIX}(?:\\*\\*)?\\s*[:：]\\s*(.*)$`,
  );
  for (const line of clean.split(/\r?\n/)) {
    const m = re.exec(line);
    if (!m) continue;
    const reason = m[1].trim();
    if (!reason || /^<[^>]*>$/.test(reason)) continue;
    reasons.push(reason);
  }
  return reasons;
}

function git(cwd, args) {
  return execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 256 * 1024 * 1024,
  });
}

/** 빈 줄이거나 주석만 있는 줄. 여러 줄 문자열의 안쪽 줄은 주석이 아니므로 세지 않는다. */
function isBlankOrComment(raw, code) {
  const t = raw.trim();
  return t === '' || (!code.trim() && /^(?:\/\/|\/\*|\*)/.test(t));
}

/** 테스트 범위의 줄 중 빈 줄·주석 줄을 빼고 공백을 하나로 모은 목록. */
function bodyOf(text, info, t) {
  const lines = text.split(/\r?\n/);
  const out = [];
  for (let k = t.start - 1; k < t.end; k++) {
    const raw = lines[k] ?? '';
    if (isBlankOrComment(raw, info.masked[k] ?? '')) continue;
    out.push({ line: k + 1, text: raw.trim().replace(/\s+/g, ' ') });
  }
  return out;
}

/** 두 줄 목록에서 한쪽에만 있는 줄을 최대 5줄 보여 준다(-는 base 줄 번호, +는 head 줄 번호). */
function diffLines(before, after) {
  const count = (list) => {
    const m = new Map();
    for (const x of list) m.set(x.text, (m.get(x.text) ?? 0) + 1);
    return m;
  };
  const left = count(after);
  const right = count(before);
  const shown = [];
  for (const x of before) {
    if ((left.get(x.text) ?? 0) > 0) left.set(x.text, left.get(x.text) - 1);
    else shown.push(`- ${x.line}: ${x.text}`);
  }
  for (const x of after) {
    if ((right.get(x.text) ?? 0) > 0) right.set(x.text, right.get(x.text) - 1);
    else shown.push(`+ ${x.line}: ${x.text}`);
  }
  if (shown.length === 0) shown.push('(줄 순서가 바뀌었습니다)');
  const more = shown.length > 5 ? `\n      … 외 ${shown.length - 5}줄` : '';
  return (
    shown
      .slice(0, 5)
      .map((x) => `\n      ${x}`)
      .join('') + more
  );
}

const label = (t) => (t.helper ? `테스트 영역의 함수 ${t.name}` : `테스트 ${t.name}`);

const show = (cwd, rev, path) => git(cwd, ['show', `${rev}:${path}`]);
const within = (items, n) => items.find((t) => t.start <= n && n <= t.end);

/** base(merge-base)와 head를 비교해 위반 목록을 돌려준다. */
export function analyze({ cwd = process.cwd(), base, head }) {
  const mergeBase = git(cwd, ['merge-base', base, head]).trim();
  const raw = git(cwd, ['diff', '--name-status', '--no-renames', '-z', mergeBase, head]);
  const parts = raw.split('\0').filter((p) => p !== '');
  const violations = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const status = parts[i][0];
    const path = parts[i + 1];
    if (path.startsWith('node_modules/')) continue;
    const lang = kindOf(path);
    if (!lang) continue;
    if (lang === 'fixture' || lang === 'baseline') {
      const what = lang === 'fixture' ? '테스트 고정 파일을' : '스크린샷 기준 이미지를';
      if (status === 'D') violations.push({ path, detail: `${what} 지웠습니다` });
      else if (status !== 'A') violations.push({ path, detail: `${what} 바꿨습니다` });
      continue;
    }
    const r = rules(lang);
    const diff = git(cwd, [
      'diff',
      '-U0',
      '-b',
      '--no-renames',
      '--no-color',
      '--no-ext-diff',
      '--no-textconv',
      mergeBase,
      head,
      '--',
      path,
    ]);
    const { removed, added } = parseUnifiedDiff(diff);
    const headText = status === 'D' ? '' : show(cwd, head, path);
    const headInfo = findTests(headText, lang, path);
    for (const a of added) {
      const code = headInfo.masked[a.line - 1] ?? '';
      if (r.skip.some((re) => re.test(code))) {
        violations.push({
          path,
          line: a.line,
          detail: `테스트를 건너뛰게 하는 줄을 더했습니다: ${a.text.trim()}`,
        });
      }
    }
    if (status === 'A') continue;
    const baseText = show(cwd, mergeBase, path);
    const baseInfo = findTests(baseText, lang, path);
    if (lang === 'rust') {
      // 기존 테스트가 있는 파일: 테스트 함수, 테스트 영역, #[cfg(test)] 표시(mod tests; 선언 포함)가 있다.
      const hadTests =
        baseInfo.tests.length > 0 ||
        baseInfo.regions.length > 0 ||
        baseInfo.masked.some((l) => RUST_CFG_TEST_RE.test(l));
      for (const a of added) {
        const code = headInfo.masked[a.line - 1] ?? '';
        if (hadTests && (RUST_ATTR_RE.test(code) || RUST_ATTR_START_RE.test(code))) {
          violations.push({
            path,
            line: a.line,
            detail: `테스트가 있는 파일에 cfg·cfg_attr·ignore·should_panic 속성을 더하거나 바꿨습니다: ${a.text.trim()}`,
          });
        }
      }
    }
    const headNames = new Set(headInfo.tests.map((t) => t.name));
    for (const t of baseInfo.tests) {
      if (!headNames.has(t.name)) {
        violations.push({
          path,
          line: t.start,
          detail: `${label(t)}을(를) 지우거나 이름을 바꿨습니다`,
        });
      }
    }
    // 남은 기존 테스트는 속성 줄과 본문을 통째로 비교한다. 줄을 지우거나 바꾸는 것뿐 아니라
    // 끼워 넣는 것(if false { … }, process::exit, 속성 추가 등)도 "내부 줄 변경"으로 본다.
    const headTests = new Map(headInfo.tests.map((t) => [t.name, t]));
    for (const t of baseInfo.tests) {
      const h = headTests.get(t.name);
      if (!h) continue; // 위에서 함수째 보고했다
      const before = bodyOf(baseText, baseInfo, t);
      const after = bodyOf(headText, headInfo, h);
      if (before.map((x) => x.text).join('\n') === after.map((x) => x.text).join('\n')) continue;
      const shown = diffLines(before, after);
      violations.push({
        path,
        line: h.start,
        detail: `${label(t)}의 줄을 지우거나 바꾸거나 더했습니다:${shown}`,
      });
    }
    for (const rm of removed) {
      const code = baseInfo.masked[rm.line - 1] ?? '';
      if (isBlankOrComment(rm.text, code)) continue;
      if (within(baseInfo.tests, rm.line)) continue; // 테스트 함수는 위에서 통째로 비교했다
      if (within(baseInfo.regions, rm.line) && r.verify.some((re) => re.test(code))) {
        violations.push({
          path,
          line: rm.line,
          detail: `검증 줄을 지우거나 바꿨습니다: ${rm.text.trim()}`,
        });
      }
    }
  }
  return { mergeBase, violations };
}

function readBody({ prJson, env }) {
  if (prJson && existsSync(prJson)) {
    try {
      const pr = JSON.parse(readFileSync(prJson, 'utf8'));
      return { body: pr.body ?? '', source: 'GitHub API(현재 PR)' };
    } catch (e) {
      console.log(`PR JSON을 읽지 못해 이벤트 값을 씁니다: ${e.message}`);
    }
  }
  return { body: env.PR_BODY ?? '', source: '이벤트 페이로드' };
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const m = /^--(base|head|pr-json)$/.exec(argv[i]);
    if (!m || i + 1 >= argv.length) throw new Error(`알 수 없는 인자: ${argv[i]}`);
    args[m[1]] = argv[++i];
  }
  if (!args.base || !args.head) throw new Error('--base와 --head가 필요합니다');
  return args;
}

export function main(argv = process.argv.slice(2), env = process.env, cwd = process.cwd()) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    console.error(e.message);
    console.error('사용: node scripts/test-guard.mjs --base <sha> --head <sha> [--pr-json <파일>]');
    return 2;
  }
  let result;
  try {
    result = analyze({ cwd, base: args.base, head: args.head });
  } catch (e) {
    console.error(`git 비교에 실패했습니다: ${e.message}`);
    return 2;
  }
  const { mergeBase, violations } = result;
  const out = [`비교: merge-base ${mergeBase.slice(0, 12)} → head ${args.head.slice(0, 12)}`];
  if (violations.length === 0) {
    out.push('기존 테스트를 지우거나 약하게 바꾼 곳이 없습니다.');
    report(out, env);
    return 0;
  }
  out.push(`기존 테스트를 지우거나 바꾼 곳 ${violations.length}건:`);
  for (const v of violations) out.push(`  - ${v.path}${v.line ? `:${v.line}` : ''}: ${v.detail}`);
  const pr = readBody({ prJson: args['pr-json'], env });
  const reasons = findExceptionReasons(pr.body);
  if (reasons.length) {
    out.push(`PR 본문에 예외 표기가 있어 통과합니다(${pr.source}):`);
    for (const r of reasons) out.push(`  - ${EXCEPTION_PREFIX}: ${r}`);
    report(out, env);
    return 0;
  }
  out.push('');
  out.push(
    '의도한 변경이면 PR 본문에 줄 맨 앞부터 한 줄을 더하세요(본문을 고치면 CI가 다시 돕니다):',
  );
  out.push(`  ${EXCEPTION_PREFIX}: <왜 바꿨는지>`);
  out.push('의도하지 않았다면 테스트를 되돌리세요.');
  report(out, env);
  return 1;
}

function report(lines, env) {
  const text = lines.join('\n');
  console.log(text);
  if (env.GITHUB_STEP_SUMMARY) {
    try {
      appendFileSync(env.GITHUB_STEP_SUMMARY, `### test-guard\n\n\`\`\`\n${text}\n\`\`\`\n`);
    } catch {
      // 요약은 보조 출력이다.
    }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exitCode = main();
}
