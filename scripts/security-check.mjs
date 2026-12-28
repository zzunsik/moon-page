#!/usr/bin/env node
// 보안 경계가 정한 값에서 벗어나지 않았는지 본다(#23). 근거: docs/architecture.md 7.2~7.5절, 7.7절
// - tauri.conf.json의 CSP와 보안 설정이 아래 SECURITY와 같다
// - 웹뷰에 앱 명령만 하나씩 허용한다. core·플러그인 권한과 원격 주소가 없다
// - 네트워크 크레이트는 moon-page가 의존하는 ureq 하나다
// - WebView2에 넘기는 인자가 정한 값과 같다. 이 인자가 WebView2가 스스로 하는 연결을 막는다
// - WebView2가 스스로 쓰는 단축키(찾기, 인쇄, 새로 고침)를 끈다(7.7절, #211)
// - 앱 화면은 묶은 파일과 개발 서버에서만 불러온다
// - 네트워크 금지 린트를 끄는 곳은 update.rs뿐이다. Cargo.toml의 [lints]와 src/의 eslint-disable로도 끄지 않는다
// 값을 바꾸려면 docs/architecture.md의 결정을 먼저 고치고 여기와 설정을 함께 바꾼다.
//
// 사용: node scripts/security-check.mjs
// 종료 코드: 0 통과, 1 검사 실패, 2 cargo·git 오류.

import './node-version.mjs';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

const csp = {
  'default-src': "'self'",
  'script-src': "'self'",
  'style-src': "'self'",
  'img-src': "'self' data:",
  'font-src': "'self'",
  // http://ipc.localhost는 Windows에서 쓰는 Tauri IPC 주소다. 네트워크로 나가지 않는다.
  'connect-src': 'ipc: http://ipc.localhost',
  'object-src': "'none'",
  'base-uri': "'none'",
  'form-action': "'none'",
  'frame-ancestors': "'none'",
};

/** tauri.conf.json의 `app.security` 전체. 여기 없는 설정(에셋 프로토콜 등)을 더해도 실패한다. */
const SECURITY = {
  csp,
  devCsp: {
    ...csp,
    'style-src': "'self' 'unsafe-inline'",
    'connect-src': "'self' ipc: http://ipc.localhost ws://localhost:1420",
  },
  capabilities: ['default'],
};

/** 앱 화면을 불러오는 곳. 원격 주소를 적으면 그 페이지가 앱 창에서 열린다. */
const BUILD = { frontendDist: '../dist', devUrl: 'http://localhost:1420' };

/**
 * WebView2에 넘기는 인자(docs/architecture.md 7.5절).
 *
 * 앞의 `--disable-features`는 wry의 기본값이다. 인자를 적으면 기본값이 빠지므로 함께 적는다.
 * `EXCLUDE localhost`는 개발 서버에 쓴다. 배포한 앱의 `tauri.localhost`에는 맞지 않는다.
 */
const BROWSER_ARGS = [
  '--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection',
  '--disable-background-networking',
  '--host-resolver-rules="MAP * ^NOTFOUND, EXCLUDE localhost"',
].join(' ');

/** 네트워크로 나가는 크레이트. 값은 의존해도 되는 크레이트다. */
const NETWORK_CRATES = {
  ureq: ['moon-page'],
  ...Object.fromEntries(
    [
      ...['reqwest', 'hyper', 'hyper-util', 'h2', 'h3', 'quinn', 'curl', 'isahc', 'surf'],
      ...['attohttpc', 'minreq', 'awc', 'tungstenite', 'tokio-tungstenite', 'native-tls'],
    ].map((name) => [name, []]),
  ),
};

const LINT_EXCEPTIONS = ['src-tauri/src/update.rs', 'src-tauri/tests/network_lints.rs'];

/** 네트워크 금지 린트(`disallowed_*`)와 그 린트가 든 묶음. */
const LINT_NAMES = String.raw`\b(disallowed[_-](methods|types)|style|all|warnings)\b`;
const RUST_LINT = /\bclippy\s*::\s*(disallowed_(methods|types)|style|all)\b|\bwarnings\b/;

export function configProblems(conf) {
  const problems = [];
  const { security, withGlobalTauri, windows = [] } = conf.app;
  for (const key of new Set([...Object.keys(SECURITY), ...Object.keys(security)])) {
    if (!isDeepStrictEqual(security[key], SECURITY[key])) {
      problems.push(
        `tauri.conf.json의 app.security.${key}가 정한 값과 다릅니다: ${JSON.stringify(security[key])}`,
      );
    }
  }
  for (const [key, value] of Object.entries(BUILD)) {
    if (conf.build?.[key] !== value) {
      problems.push(`tauri.conf.json의 build.${key}가 정한 값(${value})과 다릅니다`);
    }
  }
  if (withGlobalTauri !== false) {
    problems.push('tauri.conf.json의 app.withGlobalTauri는 false여야 합니다');
  }
  if (windows.some((window) => window.url !== undefined)) {
    problems.push('tauri.conf.json의 창에 url을 적지 않습니다. 앱 화면만 엽니다');
  }
  if (windows.some((window) => window.additionalBrowserArgs !== BROWSER_ARGS)) {
    problems.push(`tauri.conf.json의 창마다 additionalBrowserArgs는 ${BROWSER_ARGS}여야 합니다`);
  }
  if (windows.some((window) => window.browserAcceleratorKeys !== false)) {
    problems.push('tauri.conf.json의 창마다 browserAcceleratorKeys는 false여야 합니다');
  }
  return problems;
}

/** `srcTauriFiles`는 src-tauri 바로 아래의 파일 이름이다. */
export function extraConfigProblems(srcTauriFiles) {
  return srcTauriFiles
    .filter((name) => /^tauri\..*(json5?|toml)$/i.test(name) && name !== 'tauri.conf.json')
    .map((name) => `src-tauri/${name}: tauri.conf.json을 덮어쓰는 설정 파일은 두지 않습니다`);
}

/** `files`는 capabilities 폴더의 파일 이름, `commands`는 앱 명령 이름이다. */
export function capabilityProblems(files, capability, commands) {
  const problems = files
    .filter((name) => name !== 'default.json')
    .map((name) => `capabilities/${name}: default.json 하나만 둡니다`);
  const known = ['$schema', 'identifier', 'description', 'windows', 'permissions'];
  for (const key of Object.keys(capability).filter((key) => !known.includes(key))) {
    problems.push(`capabilities/default.json에 ${key}를 쓰지 않습니다`);
  }
  if (!isDeepStrictEqual(capability.windows, ['main'])) {
    problems.push('capabilities/default.json은 main 창에만 허용합니다');
  }
  const allowed = commands.map((name) => `allow-${name.replaceAll('_', '-')}`);
  for (const permission of capability.permissions) {
    if (!allowed.includes(permission)) {
      problems.push(`앱 명령이 아닌 권한입니다: ${JSON.stringify(permission)}`);
    }
  }
  for (const name of allowed.filter((name) => !capability.permissions.includes(name))) {
    problems.push(`capabilities/default.json에 ${name}이 없습니다`);
  }
  return problems;
}

/** command_names.rs의 COMMAND_NAMES. */
export function commandNames(source) {
  const list = /COMMAND_NAMES[^=]*=\s*&\[([^\]]*)\]/.exec(source)?.[1] ?? '';
  return [...list.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
}

/** `tree`는 `cargo tree --prefix depth --format " {p}"`의 출력이다. 줄마다 깊이와 크레이트 이름이 있다. */
export function dependencyProblems(tree) {
  const problems = new Set();
  const parents = [];
  const seen = new Set();
  for (const [, depth, name] of tree.matchAll(/^(\d+) (\S+)/gm)) {
    parents[Number(depth)] = name;
    seen.add(name);
    const parent = parents[Number(depth) - 1];
    const allowed = NETWORK_CRATES[name];
    if (allowed && parent && !allowed.includes(parent)) {
      problems.add(`네트워크 크레이트를 의존합니다: ${parent} → ${name}`);
    }
  }
  if (!seen.has('moon-page')) problems.add('의존성 목록에 moon-page가 없습니다');
  return [...problems];
}

/** `sources`는 [경로, 내용]의 목록이다. */
export function lintExceptionProblems(sources) {
  return sources
    .filter(([path]) => !LINT_EXCEPTIONS.includes(path))
    .filter(([, body]) => rustAttributes(body).some(turnsOffNetworkLint))
    .map(([path]) => `${path}: 네트워크 금지 린트는 update.rs에서만 끕니다`);
}

const turnsOffNetworkLint = (attribute) =>
  [...attribute.matchAll(/\b(?:allow|expect)\s*\(([^)]*)\)/g)].some(([, lints]) =>
    RUST_LINT.test(lints),
  );

/** Rust 소스의 속성(`#[…]`, `#![…]`). 주석과 문자열 안의 것은 뺀다. */
function rustAttributes(body) {
  const skipped =
    /\/\/.*|\/\*[\s\S]*?\*\/|r(#*)"[\s\S]*?"\1|"(?:\\[\s\S]|[^"\\])*"|'(?:\\.|[^'\\])'/g;
  const code = body.replace(skipped, ' ');
  return [...code.matchAll(/#\s*!?\s*\[/g)].map(({ index }) => {
    let depth = 0;
    for (let at = code.indexOf('[', index); at < code.length; at++) {
      if (code[at] === '[') depth++;
      if (code[at] === ']' && --depth === 0) return code.slice(index, at + 1);
    }
    return code.slice(index);
  });
}

/** `manifests`는 Cargo.toml의 [경로, 내용] 목록이다. `[lints]`로 끄면 update.rs 밖에서도 꺼진다. */
export function cargoLintProblems(manifests) {
  return manifests
    .filter(([, body]) => lintSettings(body).some(setsNetworkLint))
    .map(([path]) => `${path}: 네트워크 금지 린트의 수준을 [lints]에서 정하지 않습니다`);
}

/** 절 이름이나 키가 네트워크 금지 린트인 줄. 값에만 나오는 이름은 린트가 아니다. */
const setsNetworkLint = (line) =>
  new RegExp(line.trimStart().startsWith('[') ? LINT_NAMES : String.raw`${LINT_NAMES}\s*[=.]`).test(
    line,
  );

/**
 * Cargo.toml에서 `[lints]`에 속하는 줄. 절 이름(`[lints.clippy.all]`)과 점 표기(`lints.clippy.all`)도 넣는다.
 * 주석은 지우고, 문자열은 이름 하나면 따옴표만 벗기고 아니면 비운다.
 */
function lintSettings(body) {
  const plain = body.replace(/"((?:\\.|[^"\\\n])*)"|'([^'\n]*)'|#.*/g, (_, double, single) => {
    const text = double ?? single ?? '';
    return /^[\w-]+$/.test(text) ? text : '';
  });
  let header = '';
  return plain.split('\n').filter((line) => {
    if (/^\s*\[[^\]]+\]+\s*$/.test(line)) header = line;
    return /\blints\b/.test(header) || /\blints\b/.test(line);
  });
}

/** `sources`는 src/ 파일의 [경로, 내용] 목록이다. 규칙 이름이 없는 eslint-disable은 모든 규칙을 끈다. */
export function eslintDisableProblems(sources) {
  const comments =
    /\/\/\s*eslint-disable(?:-next-line|-line)?\b(.*)|(?:\/\*|<!--)\s*eslint-disable(?:-next-line|-line)?\b([\s\S]*?)(?:\*\/|-->)/g;
  const disablesNetworkRule = ([, line, block]) => {
    const rules = (line ?? block).split(/\s-{2,}\s/)[0].trim();
    return rules === '' || /\bno-restricted-(globals|properties)\b/.test(rules);
  };
  return sources
    .filter(([, body]) => [...body.matchAll(comments)].some(disablesNetworkRule))
    .map(([path]) => `${path}: 네트워크 금지 규칙은 eslint-disable로 끄지 않습니다`);
}

function output(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (result.status !== 0) {
    console.error(`${command} ${args[0]} 실행에 실패했습니다.\n${result.stderr ?? ''}`);
    process.exit(2);
  }
  return result.stdout;
}

if (import.meta.main) {
  const read = (path) => readFileSync(path, 'utf8');
  // 정식 지원 OS인 Windows 기준으로 본다. 다른 OS에서만 쓰는 의존성은 앱에 들어가지 않는다.
  const tree = output('cargo', [
    ...['tree', '--workspace', '--locked', '--edges', 'normal'],
    ...['--target', 'x86_64-pc-windows-msvc', '--prefix', 'depth', '--format', ' {p}'],
  ]);
  /** 추적하는 파일과 아직 커밋하지 않은 새 파일의 [경로, 내용]. 지우고 스테이징하지 않은 파일은 뺀다. */
  const sources = (pattern) =>
    output('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', pattern])
      .split('\0')
      .filter((path) => path && existsSync(path))
      .map((path) => [path, read(path)]);
  const problems = [
    ...configProblems(JSON.parse(read('src-tauri/tauri.conf.json'))),
    ...extraConfigProblems(readdirSync('src-tauri')),
    ...capabilityProblems(
      readdirSync('src-tauri/capabilities'),
      JSON.parse(read('src-tauri/capabilities/default.json')),
      commandNames(read('src-tauri/src/ipc/command_names.rs')),
    ),
    ...dependencyProblems(tree),
    ...lintExceptionProblems(sources('*.rs')),
    ...cargoLintProblems(sources('*Cargo.toml')),
    ...eslintDisableProblems(sources('src')),
  ];
  if (problems.length > 0) {
    console.error('보안 경계가 정한 값과 다릅니다(docs/architecture.md 7장):');
    for (const problem of problems) console.error(`- ${problem}`);
    process.exit(1);
  }
  console.log('보안 경계 검사를 통과했습니다.');
}
