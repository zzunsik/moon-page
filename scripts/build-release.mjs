#!/usr/bin/env node
// 릴리스에 넣을 화면을 묶고 라이선스 고지를 만든다(#12, docs/release.md "라이선스 고지").
// 고지: dist/licenses/third-party.txt. 앱에서는 /licenses/third-party.txt로 읽는다(#44).
// 설치 파일을 만들 때 tauri가 부른다(src-tauri/windows/installer.conf.json). cargo-about이 필요하다.
//
// 사용: node scripts/build-release.mjs
// 종료 코드: 0 통과, 1 고지를 만들지 못함.

import './node-version.mjs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';

const LINE = '='.repeat(80);

/** 라이선스 전문에 있는 구절. 크레이트의 파일이 어느 라이선스인지 가린다. */
const PHRASES = {
  'Apache-2.0': /Apache License/i,
  'BSD-3-Clause': /Redistributions in binary form[^]*Neither the name/,
  ISC: /Permission to use, copy, modify, and(\/or)? distribute this software/,
  MIT: /Permission is hereby granted, free of charge, to any\s+person/,
};

/** 저작권자를 적지 않은 빈 틀. */
const BLANK =
  /[<[{](year|owner|copyright (holders?|owner)|name( of [a-z ]+)?|fullname|author)[>\]}]|\byyyy\b/i;
/** Apache-2.0 전문의 붙임에 있는 빈칸. 원래 글이라 채우지 않는다. */
const APPENDIX = /Copyright [[{]yyyy[\]}] [[{]name of copyright owner[\]}]/g;

/** W3C 라이선스가 표시하는 방법을 보인 예문. 이것도 원래 글이다. */
const W3C_EXAMPLE = /Copyright © \[YEAR\] W3C®/g;

function isBlank(text) {
  const own = PHRASES['Apache-2.0'].test(text) ? text.replace(APPENDIX, '') : text;
  return BLANK.test(own.replace(W3C_EXAMPLE, ''));
}

/** 라이선스나 저작권 표시가 든 파일의 이름과, 그런 파일을 모아 두는 폴더의 이름. */
const LICENSE_FILE = /licen[sc]e|copying|copyright|notice|third.?party|^(ofl|patents)\b/i;
const LICENSE_DIR = /(^|\/)licen[sc]es?\//i;

/** 줄바꿈과 들여쓰기만 다른 글을 같게 본다. */
const flat = (text) => text.replace(/\s+/g, ' ').trim();

const crateId = ({ name, version }) => `${name} ${version}`;

/** 크레이트 폴더 맨 위에 있는 파일 가운데 이름이 `pattern`에 맞는 것의 내용. */
function crateFiles(crate, pattern) {
  const dir = dirname(crate.manifest_path);
  return readdirSync(dir)
    .sort()
    .map((name) => [name, join(dir, name)])
    .filter(([name, path]) => pattern.test(name) && statSync(path).isFile())
    .map(([name, path]) => [name, readFileSync(path, 'utf8')]);
}

/** 폴더에 든 라이선스 파일의 자리. 하위 폴더까지 보고, 안에 따로 설치된 npm 패키지는 뺀다. */
function licenseFiles(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
    .filter((path) => LICENSE_FILE.test(basename(path)) || LICENSE_DIR.test(path))
    .filter((path) => !/(^|\/)node_modules\//.test(path))
    .sort();
}

/**
 * 폴더마다 든 라이선스 파일의 글이 고지에 있는지 본다. 빼도 되는 파일은 `omitted`(licenses/omitted.json)에
 * 있어야 한다. 글의 해시로 맞추므로 글이 바뀌면 다시 확인하게 된다.
 */
function folderProblems(folders, omitted, notices) {
  const text = flat(notices);
  const allowed = new Map();
  for (const { sha256, files } of omitted) {
    for (const file of files) allowed.set(`${file} ${sha256}`, file);
  }
  const unused = new Set(allowed.keys());
  const problems = [];
  for (const { name, version, dir } of folders) {
    for (const path of licenseFiles(dir)) {
      const content = flat(readFileSync(join(dir, path), 'utf8'));
      const sha256 = createHash('sha256').update(content).digest('hex');
      const key = `${name} ${path} ${sha256}`;
      unused.delete(key);
      if (!allowed.has(key) && !text.includes(content)) {
        problems.push(`고지에 없는 라이선스 파일입니다: ${name} ${version}의 ${path} (${sha256})`);
      }
    }
  }
  for (const key of unused) {
    problems.push(`licenses/omitted.json의 ${allowed.get(key)}이 없거나 글이 바뀌었습니다`);
  }
  return problems;
}

function check(problems) {
  if (problems.length === 0) return;
  throw new Error(
    `${problems.join('\n')}\n고치는 방법은 docs/release.md "라이선스 고지"에 있습니다.`,
  );
}

/** GitHub 주소의 `소유자/저장소`. */
const repository = (url) =>
  /github\.com\/([^/]+\/[^/]+?)(\.git)?(\/|$)/i.exec(url ?? '')?.[1].toLowerCase();

/** 옮겨 둔 글의 주소가 크레이트의 저장소인데 그 버전을 만든 커밋이 아니면 그 커밋을 돌려준다. */
function otherCommit(crate, source) {
  const [info] = crateFiles(crate, /^\.cargo_vcs_info\.json$/);
  const from = repository(source);
  if (!info || !from || from !== repository(crate.repository)) return undefined;
  const { sha1 } = JSON.parse(info[1]).git;
  return source.includes(`/${sha1}/`) ? undefined : sha1;
}

/**
 * 크레이트의 고지. cargo-about은 라이선스 파일을 찾지 못하면 저작권자가 빈 전문을 준다(`source_path`가
 * 없다). 그때는 크레이트의 파일을 쓰고, 파일도 없으면 저장소에서 옮겨 둔 글(`copied`)을 쓴다.
 */
function crateNotices(rust, copied) {
  const notices = new Map();
  const used = new Map();
  const add = (title, text, crate, source) => {
    const key = flat(text);
    if (!notices.has(key)) {
      notices.set(key, { titles: new Set(), crates: new Set(), sources: new Set(), text });
    }
    notices.get(key).titles.add(title);
    notices.get(key).crates.add(crateId(crate));
    if (source) notices.get(key).sources.add(source);
  };
  for (const { id, name, text, source_path, used_by } of rust.licenses) {
    for (const { crate } of used_by) {
      // 우리 크레이트는 내려받은 곳(source)이 없다.
      if (!crate.source) continue;
      used.set(crateId(crate), crate);
      const own = source_path
        ? [text]
        : crateFiles(crate, /^licen[sc]e/i)
            .map(([, content]) => content)
            .filter((content) => PHRASES[id]?.test(content));
      const isCopied = copied.some(
        ({ crates, license }) => license === id && crates.includes(crateId(crate)),
      );
      if (own.length === 0 && !isCopied) own.push(text);
      for (const content of own) add(name, content, crate);
    }
  }
  const problems = [];
  for (const { crates, license, text, source } of copied) {
    for (const id of crates) {
      if (!used.has(id)) {
        problems.push(`licenses/sources.json의 ${id}을 쓰지 않습니다. 버전이 바뀌었는지 봅니다`);
        continue;
      }
      const commit = otherCommit(used.get(id), source);
      if (commit) problems.push(`licenses/sources.json의 ${id}은 커밋 ${commit}에서 만들었습니다`);
      add(license, text, used.get(id), source);
    }
  }
  for (const crate of used.values()) {
    // 저작권 표시를 라이선스 파일이 아닌 곳에 적은 크레이트가 있다.
    for (const [name, text] of crateFiles(crate, /^(copyright|copying|notice)|third.?party/i)) {
      add(name, text, crate);
    }
  }
  for (const { text, crates } of notices.values()) {
    if (isBlank(text)) problems.push(`저작권 표시가 빈 틀입니다: ${[...crates].join(', ')}`);
  }
  check(problems);
  const blocks = [...notices.values()].map(({ titles, crates, sources, text }) => ({
    title: [...titles].join(', '),
    // MPL-2.0은 소스가 있는 곳을 알려야 한다. 고치지 않고 쓰므로 crates.io의 것이 그 소스다.
    users: [...crates].map((id) => `${id} (https://crates.io/crates/${id.replace(' ', '/')})`),
    text,
    sources: [...sources],
  }));
  const folders = [...used.values()].map(({ name, version, manifest_path }) => {
    return { name, version, dir: dirname(manifest_path) };
  });
  return { blocks, folders };
}

/**
 * 표준 라이브러리에서 옮겨 둔 글의 고지. Cargo.lock에 없어 cargo-about과 폴더 검사가 보지 않으므로,
 * 글의 버전과 커밋이 앱을 만드는 툴체인(`toolchain`)과 같은지 여기서 본다.
 */
function stdNotices(copied, toolchain) {
  const { version, commit } = toolchain;
  const own = copied.filter(({ std }) => std);
  const problems = own.flatMap(({ std, file, source }) => {
    if (std !== version) {
      return `licenses/sources.json의 표준 라이브러리 ${std}(${file})이 쓰는 버전 ${version}과 다릅니다`;
    }
    if (source.includes(`/${commit}/`)) return [];
    return `licenses/sources.json의 ${file}은 Rust ${version}을 만든 커밋 ${commit}의 글이 아닙니다`;
  });
  if (own.length === 0) problems.push('licenses/sources.json에 표준 라이브러리의 글이 없습니다');
  check(problems);
  const user = `Rust 표준 라이브러리 ${version} (https://github.com/rust-lang/rust/tree/${version})`;
  return own.map(({ license, text, source }) => {
    return { title: license, users: [user], text, sources: [source] };
  });
}

/**
 * 설치 프로그램과 지우는 프로그램에 들어가는 것(NSIS와 플러그인)의 고지. 어느 버전이 들어가는지는 설치 파일을
 * 만드는 Tauri CLI가 정하므로, 글을 확인한 CLI의 버전이 쓰는 것(`cli`)과 같은지 본다.
 */
function installerNotices(copied, cli) {
  const own = copied.filter(({ installer }) => installer);
  const problems = own
    .filter(({ installer }) => installer !== cli)
    .map(
      ({ installer, file }) =>
        `licenses/sources.json의 설치 프로그램 ${installer}(${file})이 쓰는 Tauri CLI ${cli}과 다릅니다`,
    );
  if (own.length === 0) problems.push('licenses/sources.json에 설치 프로그램의 글이 없습니다');
  check(problems);
  const users = [npmUser({ name: '@tauri-apps/cli', version: cli })];
  return own.map(({ license, text, source }) => {
    return { title: license, users, text, sources: [source] };
  });
}

/**
 * npm 패키지가 다른 프로젝트에서 옮겨 온 코드의 고지. 글이 패키지의 버전에 따라 달라지지 않아 이름으로만
 * 맞춘다. 버전까지 맞추면 매주 오는 의존성 갱신이 까닭 없이 막힌다.
 */
function packageNotices(web, copied) {
  const own = copied.filter((entry) => entry.packages);
  const isUsed = (name) => web.some((item) => item.name === name);
  check(
    own
      .flatMap(({ packages }) => packages)
      .filter((name) => !isUsed(name))
      .map((name) => `licenses/sources.json의 ${name}을 쓰지 않습니다`),
  );
  return own.map(({ packages, license, text, source }) => {
    const users = web.filter(({ name }) => packages.includes(name)).map(npmUser);
    return { title: license, users, text, sources: [source] };
  });
}

const npmUser = ({ name, version }) =>
  `${name} ${version} (https://www.npmjs.com/package/${name}/v/${version})`;

/**
 * 고지 전문. `rust`는 `cargo about --format json`의 출력, `web`은 Vite `build.license`의 JSON,
 * `fonts`는 글꼴 라이선스 파일의 [이름, 내용] 목록, `copied`는 licenses/sources.json에 글을 붙인 것이다.
 * `toolchain`은 앱을 만드는 Rust의 버전과 커밋, `cli`는 설치 파일을 만드는 Tauri CLI의 버전이다.
 * `folders`는 크레이트 말고 앱에 들어가는 것(npm 패키지, 글꼴)의 폴더, `omitted`는 licenses/omitted.json이다.
 */
export function renderNotices({ rust, web, fonts, copied, toolchain, cli, folders, omitted }) {
  const crates = crateNotices(
    rust,
    copied.filter((entry) => entry.crates),
  );
  const packages = web.map(({ name, version, identifier, text }) => {
    if (!text) throw new Error(`${name}의 라이선스 전문이 없습니다`);
    if (isBlank(text)) throw new Error(`저작권 표시가 빈 틀입니다: ${name} ${version}`);
    return { title: identifier, users: [npmUser({ name, version })], text };
  });
  const block = ({ title, users, text, sources = [] }) =>
    [
      ...[LINE, title, ...users.map((user) => `- ${user}`)],
      ...sources.map((source) => `출처: ${source}`),
      ...[LINE, '', text.trim(), ''],
    ].join('\n');
  const fontBlock = ([name, text]) => block({ title: name, users: [], text });
  const notices = [
    'Moon Page에 들어 있는 다른 사람의 소프트웨어와 글꼴의 라이선스입니다.\n',
    '글꼴\n',
    ...fonts.map(fontBlock),
    '화면(JavaScript)\n',
    ...[...packages, ...packageNotices(web, copied)].map(block),
    '앱(Rust)\n',
    ...stdNotices(copied, toolchain).map(block),
    ...crates.blocks.map(block),
    '설치 프로그램(NSIS)\n',
    'NSIS와 플러그인은 고치지 않고 씁니다. 소스는 출처에 적은 저장소의 그 커밋에서 받을 수 있습니다.\n',
    ...installerNotices(copied, cli).map(block),
  ].join('\n');
  check(folderProblems([...crates.folders, ...folders], omitted, notices));
  return notices;
}

/** npm 패키지가 설치된 폴더. 같은 이름이 여러 버전 있을 수 있어 잠금 파일(package-lock.json)에서 찾는다. */
export function npmFolder({ name, version }, lock) {
  const found = Object.entries(lock.packages).find(
    ([path, entry]) => `/${path}`.endsWith(`/node_modules/${name}`) && entry.version === version,
  );
  if (!found) throw new Error(`package-lock.json에 ${name} ${version}이 없습니다`);
  return { name, version, dir: found[0] };
}

function rustLicenses() {
  const args = ['about', 'generate', '--format', 'json', '--locked', '--fail'];
  const result = spawnSync(
    'cargo',
    [...args, '--manifest-path', 'src-tauri/Cargo.toml', '--config', 'about.toml'],
    { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 },
  );
  if (result.status !== 0) {
    throw new Error(
      `cargo about이 실패했습니다. 없으면 cargo install cargo-about --version 0.9.3 --locked로 설치합니다.\n${result.stderr ?? ''}`,
    );
  }
  return JSON.parse(result.stdout);
}

/** 앱을 만드는 Rust. 버전은 rust-toolchain.toml에 적힌 것, 커밋은 실제로 도는 컴파일러의 것이다. */
function rustToolchain() {
  const [, version] = /^channel = "(.+)"$/m.exec(readFileSync('rust-toolchain.toml', 'utf8'));
  const { stdout } = spawnSync('rustc', ['-vV'], { encoding: 'utf8' });
  const commit = /^commit-hash: ([0-9a-f]{40})$/m.exec(stdout ?? '')?.[1];
  if (!commit) throw new Error('rustc -vV에서 커밋을 읽지 못했습니다');
  return { version, commit };
}

async function main() {
  const { build } = await import('vite');
  await build({ build: { license: { fileName: 'licenses/web.json' } } });
  const web = JSON.parse(readFileSync('dist/licenses/web.json', 'utf8'));
  rmSync('dist/licenses/web.json');
  const fonts = readdirSync('public/licenses')
    .sort()
    .map((name) => [name, readFileSync(`public/licenses/${name}`, 'utf8')]);
  const copied = JSON.parse(readFileSync('licenses/sources.json', 'utf8')).map((entry) => ({
    ...entry,
    text: readFileSync(`licenses/${entry.file}`, 'utf8'),
  }));
  // 글꼴 패키지는 묶은 코드에 나오지 않아 dependencies에서 더한다. public/은 그대로 앱에 들어간다.
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
  const direct = Object.keys(lock.packages[''].dependencies).map((name) => {
    return { name, version: lock.packages[`node_modules/${name}`].version };
  });
  const npm = new Map([...web, ...direct].map((item) => [`${item.name} ${item.version}`, item]));
  const folders = [
    ...[...npm.values()].map((item) => npmFolder(item, lock)),
    { name: 'public', version: '', dir: 'public' },
  ];
  const omitted = JSON.parse(readFileSync('licenses/omitted.json', 'utf8'));
  const toolchain = rustToolchain();
  const cli = lock.packages['node_modules/@tauri-apps/cli'].version;
  const rust = rustLicenses();
  const notices = renderNotices({ rust, web, fonts, copied, toolchain, cli, folders, omitted });
  writeFileSync('dist/licenses/third-party.txt', notices);
  console.log(`라이선스 고지: dist/licenses/third-party.txt(${notices.length}자)`);
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
