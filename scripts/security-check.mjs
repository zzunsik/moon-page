#!/usr/bin/env node
// 보안 경계가 정한 값에서 벗어나지 않았는지 본다(#23). 근거: docs/architecture.md 7.2~7.5절
// - tauri.conf.json의 CSP와 보안 설정이 아래 SECURITY와 같다
// - 웹뷰에 앱 명령만 하나씩 허용한다. core·플러그인 권한과 원격 주소가 없다
// - 네트워크 크레이트는 moon-page가 의존하는 ureq 하나다
// - 네트워크 금지 린트를 끄는 곳은 update.rs뿐이다
// 값을 바꾸려면 docs/architecture.md의 결정을 먼저 고치고 여기와 설정을 함께 바꾼다.
//
// 사용: node scripts/security-check.mjs
// 종료 코드: 0 통과, 1 검사 실패, 2 cargo·git 오류.

import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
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
  if (withGlobalTauri !== false) {
    problems.push('tauri.conf.json의 app.withGlobalTauri는 false여야 합니다');
  }
  if (windows.some((window) => window.url !== undefined)) {
    problems.push('tauri.conf.json의 창에 url을 적지 않습니다. 앱 화면만 엽니다');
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
    .filter(([, body]) => /clippy::(disallowed_(methods|types)|style|all)\b/.test(body))
    .map(([path]) => `${path}: 네트워크 금지 린트는 update.rs에서만 끕니다`);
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
  const rustFiles = output('git', [
    ...['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '*.rs'],
  ])
    .split('\0')
    .filter(Boolean);
  const problems = [
    ...configProblems(JSON.parse(read('src-tauri/tauri.conf.json'))),
    ...extraConfigProblems(readdirSync('src-tauri')),
    ...capabilityProblems(
      readdirSync('src-tauri/capabilities'),
      JSON.parse(read('src-tauri/capabilities/default.json')),
      commandNames(read('src-tauri/src/ipc/command_names.rs')),
    ),
    ...dependencyProblems(tree),
    ...lintExceptionProblems(rustFiles.map((path) => [path, read(path)])),
  ];
  if (problems.length > 0) {
    console.error('보안 경계가 정한 값과 다릅니다(docs/architecture.md 7장):');
    for (const problem of problems) console.error(`- ${problem}`);
    process.exit(1);
  }
  console.log('보안 경계 검사를 통과했습니다.');
}
