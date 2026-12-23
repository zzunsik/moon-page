#!/usr/bin/env node
// 릴리스에 넣을 화면을 묶고 라이선스 고지를 만든다(#12, docs/release.md "라이선스 고지").
// 고지: dist/licenses/third-party.txt. 앱에서는 /licenses/third-party.txt로 읽는다(#44).
// 설치 파일을 만들 때 tauri가 부른다(src-tauri/windows/installer.conf.json). cargo-about이 필요하다.
//
// 사용: node scripts/build-release.mjs
// 종료 코드: 0 통과, 1 고지를 만들지 못함.

import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const LINE = '='.repeat(80);

/**
 * 고지 전문. `rust`는 `cargo about --format json`의 출력, `web`은 Vite `build.license`의 JSON,
 * `fonts`는 글꼴 라이선스 파일의 [이름, 내용] 목록이다.
 */
export function renderNotices({ rust, web, fonts }) {
  const crates = rust.licenses.map(({ name, text, used_by }) => ({
    title: name,
    // MPL-2.0은 소스가 있는 곳을 알려야 한다. 고치지 않고 쓰므로 crates.io의 것이 그 소스다.
    users: used_by.map(
      ({ crate }) =>
        `${crate.name} ${crate.version} (https://crates.io/crates/${crate.name}/${crate.version})`,
    ),
    text,
  }));
  const packages = web.map(({ name, version, identifier, text }) => {
    if (!text) throw new Error(`${name}의 라이선스 전문이 없습니다`);
    const url = `https://www.npmjs.com/package/${name}/v/${version}`;
    return { title: identifier, users: [`${name} ${version} (${url})`], text };
  });
  const block = ({ title, users, text }) =>
    [LINE, title, ...users.map((user) => `- ${user}`), LINE, '', text.trim(), ''].join('\n');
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
  const notices = renderNotices({ rust: rustLicenses(), web, fonts });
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
