#!/usr/bin/env node
// 릴리스에 넣을 화면을 묶고 라이선스 고지를 만든다(#12, docs/release.md "라이선스 고지").
// 고지: dist/licenses/third-party.txt. 앱에서는 /licenses/third-party.txt로 읽는다(#44).
// 설치 파일을 만들 때 tauri가 부른다(src-tauri/windows/installer.conf.json). cargo-about이 필요하다.
//
// 사용: node scripts/build-release.mjs
// 종료 코드: 0 통과, 1 고지를 만들지 못함.

import './node-version.mjs';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const LINE = '='.repeat(80);

/** 라이선스 전문에 있는 구절. 크레이트의 파일이 어느 라이선스인지 가린다. */
const PHRASES = {
  'Apache-2.0': /Apache License/i,
  'BSD-3-Clause': /Redistributions in binary form[^]*Neither the name/,
  ISC: /Permission to use, copy, modify, and(\/or)? distribute this software/,
  MIT: /Permission is hereby granted, free of charge, to any\s+person/,
};

/** 저작권자를 적지 않은 빈 틀. Apache-2.0 전문의 붙임에 있는 `[yyyy]`는 원래 글이라 보지 않는다. */
const BLANK = /<(year|owner|copyright holders?|name)>|\[(year|fullname)\]/i;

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

/**
 * 크레이트의 고지. cargo-about은 라이선스 파일을 찾지 못하면 저작권자가 빈 전문을 준다(`source_path`가
 * 없다). 그때는 크레이트의 파일을 쓰고, 파일도 없으면 저장소에서 옮겨 둔 글(`copied`)을 쓴다.
 */
function crateNotices(rust, copied) {
  const notices = new Map();
  const used = new Map();
  const add = (title, text, crate, source) => {
    const key = text.replace(/\s+/g, ' ').trim();
    if (!notices.has(key)) {
      notices.set(key, { titles: new Set(), crates: new Set(), text, source });
    }
    notices.get(key).titles.add(title);
    notices.get(key).crates.add(crateId(crate));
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
      if (used.has(id)) add(license, text, used.get(id), source);
      else problems.push(`licenses/sources.json의 ${id}을 쓰지 않습니다. 버전이 바뀌었는지 봅니다`);
    }
  }
  for (const crate of used.values()) {
    // 저작권 표시를 라이선스 파일이 아닌 곳에 적은 크레이트가 있다.
    for (const [name, text] of crateFiles(crate, /^(copyright|copying|notice)|third.?party/i)) {
      add(name, text, crate);
    }
  }
  for (const { text, crates } of notices.values()) {
    if (BLANK.test(text)) problems.push(`저작권 표시가 빈 틀입니다: ${[...crates].join(', ')}`);
  }
  if (problems.length > 0) {
    throw new Error(
      `${problems.join('\n')}\n고치는 방법은 docs/release.md "라이선스 고지"에 있습니다.`,
    );
  }
  return [...notices.values()].map(({ titles, crates, text, source }) => ({
    title: [...titles].join(', '),
    // MPL-2.0은 소스가 있는 곳을 알려야 한다. 고치지 않고 쓰므로 crates.io의 것이 그 소스다.
    users: [...crates].map((id) => `${id} (https://crates.io/crates/${id.replace(' ', '/')})`),
    text,
    source,
  }));
}

/**
 * 고지 전문. `rust`는 `cargo about --format json`의 출력, `web`은 Vite `build.license`의 JSON,
 * `fonts`는 글꼴 라이선스 파일의 [이름, 내용] 목록, `copied`는 licenses/sources.json에 글을 붙인 것이다.
 */
export function renderNotices({ rust, web, fonts, copied = [] }) {
  const crates = crateNotices(rust, copied);
  const packages = web.map(({ name, version, identifier, text }) => {
    if (!text) throw new Error(`${name}의 라이선스 전문이 없습니다`);
    if (BLANK.test(text)) throw new Error(`저작권 표시가 빈 틀입니다: ${name} ${version}`);
    const url = `https://www.npmjs.com/package/${name}/v/${version}`;
    return { title: identifier, users: [`${name} ${version} (${url})`], text };
  });
  const block = ({ title, users, text, source }) =>
    [
      ...[LINE, title, ...users.map((user) => `- ${user}`)],
      ...(source ? [`출처: ${source}`] : []),
      ...[LINE, '', text.trim(), ''],
    ].join('\n');
  const fontBlock = ([name, text]) => block({ title: name, users: [], text });
  return [
    'Moon Page에 들어 있는 다른 사람의 소프트웨어와 글꼴의 라이선스입니다.\n',
    '글꼴\n',
    ...fonts.map(fontBlock),
    '화면(JavaScript)\n',
    ...packages.map(block),
    '앱(Rust)\n',
    ...crates.map(block),
  ].join('\n');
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
  const notices = renderNotices({ rust: rustLicenses(), web, fonts, copied });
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
