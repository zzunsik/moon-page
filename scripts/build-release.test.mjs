// scripts/build-release.mjs 자체 테스트(#12). 지어낸 라이선스 글을 쓴다.
// 실행: node --test scripts/build-release.test.mjs

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, test } from 'node:test';
import * as builder from './build-release.mjs';

const registry = mkdtempSync(join(tmpdir(), 'notices-'));
after(() => rmSync(registry, { recursive: true, force: true }));

/** `files`가 든 폴더. */
function folder(name, files) {
  const dir = join(registry, name);
  mkdirSync(dir, { recursive: true });
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

/** crates.io에서 받은 크레이트. `files`는 크레이트 폴더에 든 파일이다. */
function crate(name, version, files = {}) {
  const dir = folder(`${name}-${version}`, files);
  return { name, version, source: 'registry', manifest_path: join(dir, 'Cargo.toml') };
}

const toolchain = { version: '1.2.3', commit: 'c'.repeat(40) };
/** 표준 라이브러리에서 옮겨 둔 글. */
const std = {
  std: toolchain.version,
  license: 'Moon Tables',
  source: `https://github.com/rust-lang/rust/blob/${toolchain.commit}/LICENSE`,
  text: 'Copyright 1999 표준 별의 글',
};
/** 설치 프로그램에 들어가는 것에서 옮겨 둔 글. */
const setup = {
  installer: '4.5.6',
  license: 'Moon Setup',
  source: 'https://example.invalid/setup',
  text: 'Copyright 1998 설치 별의 글',
};

const renderNotices = ({ copied = [], ...options }) =>
  builder.renderNotices({
    ...{ folders: [], omitted: [], toolchain, cli: '4.5.6', copied: [std, setup, ...copied] },
    ...options,
  });

/** `files`의 `path`를 고지에서 빼는 목록의 한 항목. */
const omit = (files, name, path) => ({
  reason: '고르지 않은 라이선스의 글이다',
  sha256: createHash('sha256').update(files[path].replace(/\s+/g, ' ').trim()).digest('hex'),
  files: [`${name} ${path}`],
});

const rust = {
  licenses: [
    {
      id: 'MIT',
      name: 'Moon License',
      text: '달의 전문\n',
      source_path: 'LICENSE',
      used_by: [{ crate: crate('moon', '1.0.0') }, { crate: crate('star', '2.0.0') }],
    },
  ],
};
const web = [{ name: '@sun/api', version: '3.0.0', identifier: 'MIT', text: '해의 전문' }];
const fonts = [['Font-OFL.txt', '글꼴의 전문']];

test('쓰는 것마다 이름, 버전, 소스 주소, 전문이 있다', () => {
  const notices = renderNotices({ rust, web, fonts });
  for (const part of [
    'Moon License\n- moon 1.0.0 (https://crates.io/crates/moon/1.0.0)\n- star 2.0.0 (https://crates.io/crates/star/2.0.0)\n',
    'MIT\n- @sun/api 3.0.0 (https://www.npmjs.com/package/@sun/api/v/3.0.0)\n',
    'Font-OFL.txt\n',
    '달의 전문',
    '해의 전문',
    '글꼴의 전문',
  ]) {
    assert.ok(notices.includes(part), part);
  }
});

test('전문이 없는 패키지가 있으면 만들지 않는다', () => {
  const missing = [{ ...web[0], text: null }];
  assert.throws(() => renderNotices({ rust, web: missing, fonts }), /@sun\/api의 라이선스 전문/);
});

test('패키지의 저작권 표시가 빈 틀이면 만들지 않는다', () => {
  const blank = [{ ...web[0], text: 'Copyright (c) <year> <copyright holders>' }];
  assert.throws(() => renderNotices({ rust, web: blank, fonts }), /@sun\/api 3\.0\.0/);
});

describe('크레이트의 저작권 표시', () => {
  const GRANT = 'Permission is hereby granted, free of charge, to any person';
  const blank = `Copyright (c) <year> <copyright holders>\n\n${GRANT}`;
  /** cargo-about이 라이선스 파일을 찾지 못해 빈 틀을 준 크레이트. */
  const fallback = (...crates) => ({
    licenses: [
      { id: 'MIT', name: 'MIT License', text: blank, used_by: crates.map((c) => ({ crate: c })) },
    ],
  });
  const render = (rust, copied = [], omitted = []) =>
    renderNotices({ rust, web, fonts, copied, omitted });

  test('cargo-about이 찾지 못한 라이선스 파일을 크레이트에서 읽는다', () => {
    const files = {
      'license-mit': `Copyright (c) 달 회사\n\n${GRANT}`,
      'license-apache-2.0': 'Apache License\nCopyright (c) 다른 표시',
    };
    const crates = [crate('win', '1.0.0', files), crate('win', '2.0.0', files)];
    const notices = render(fallback(...crates), [], [omit(files, 'win', 'license-apache-2.0')]);
    assert.ok(
      notices.includes(
        'MIT License\n- win 1.0.0 (https://crates.io/crates/win/1.0.0)\n- win 2.0.0 (https://crates.io/crates/win/2.0.0)\n',
      ),
      notices,
    );
    assert.equal(notices.split('Copyright (c) 달 회사').length, 2, '같은 글은 한 번만 적는다');
    assert.doesNotMatch(notices, /<year>|다른 표시/);
  });

  test('라이선스 파일이 없으면 저장소에서 옮겨 둔 글과 출처를 쓴다', () => {
    const copied = [
      {
        crates: ['bare 1.0.0'],
        license: 'MIT',
        source: 'https://example.invalid/LICENSE',
        text: `Copyright (c) 별 회사\n\n${GRANT}`,
      },
    ];
    const notices = render(fallback(crate('bare', '1.0.0')), copied);
    assert.match(notices, /Copyright \(c\) 별 회사/);
    assert.match(notices, /출처: https:\/\/example\.invalid\/LICENSE/);
    assert.doesNotMatch(notices, /<year>/);
  });

  test('빈 틀이 남으면 크레이트 이름을 알리고 만들지 않는다', () => {
    for (const [name, text] of [
      ['mit', blank],
      ['bsd', 'Copyright (c) <year> <owner>.'],
      ['isc', 'Copyright <YEAR> <OWNER>'],
      ['name', 'Copyright (c) [year] [fullname]'],
      ['brace', `Copyright (c) {year} {fullname}\n\n${GRANT}`],
      ['brace-yyyy', `Copyright {yyyy} {name of copyright owner}\n\n${GRANT}`],
      ['bracket-yyyy', `Copyright [yyyy] [name of copyright owner]\n\n${GRANT}`],
      ['bare-yyyy', `Copyright (c) YYYY by AUTHOR\n\n${GRANT}`],
      ['author', `Copyright (c) 2020 <name of author>\n\n${GRANT}`],
      ['both', `Copyright (c) {year} {fullname}\n\n${GRANT}\n\nApache License`],
    ]) {
      const rust = fallback(crate(name, '1.0.0'));
      rust.licenses[0].text = text;
      assert.throws(() => render(rust), new RegExp(`${name} 1\\.0\\.0`), text);
      // 크레이트에 든 파일이 빈 틀이어도 같다.
      rust.licenses[0].source_path = 'LICENSE';
      assert.throws(() => render(rust), new RegExp(`${name} 1\\.0\\.0`), text);
    }
  });

  test('Apache-2.0 전문의 붙임에 있는 빈칸은 원래 글이라 막지 않는다', () => {
    for (const blank of ['[yyyy] [name of copyright owner]', '{yyyy} {name of copyright owner}']) {
      const text = `Apache License\n\nCopyright ${blank}`;
      const used_by = [{ crate: crate('apache', '1.0.0') }];
      const notices = render({ licenses: [{ id: 'Apache-2.0', name: 'Apache', text, used_by }] });
      assert.ok(notices.includes('- apache 1.0.0 '));
    }
  });

  test('옮겨 둔 글의 버전이 쓰는 크레이트와 다르면 만들지 않는다', () => {
    const copied = [{ crates: ['moon 0.9.0'], license: 'MIT', source: 'x', text: '옛 글' }];
    assert.throws(() => render(rust, copied), /moon 0\.9\.0/);
  });

  test('옮겨 둔 글이 그 크레이트를 만든 커밋의 것이 아니면 만들지 않는다', () => {
    const [made, other] = ['a'.repeat(40), 'b'.repeat(40)];
    const info = { '.cargo_vcs_info.json': JSON.stringify({ git: { sha1: made } }) };
    const bare = {
      ...crate('commit', '1.0.0', info),
      repository: 'https://github.com/Moon/commit.git',
    };
    const from = (source) => [
      { crates: ['commit 1.0.0'], license: 'MIT', source, text: `Copyright (c) 별\n\n${GRANT}` },
    ];
    const url = (repo, commit) => `https://github.com/${repo}/blob/${commit}/LICENSE`;
    assert.throws(
      () => render(fallback(bare), from(url('moon/commit', other))),
      new RegExp(`commit 1\\.0\\.0.*${made}`),
    );
    assert.match(render(fallback(bare), from(url('moon/commit', made))), /Copyright \(c\) 별/);
    // 크레이트가 다른 프로젝트에서 가져온 코드의 라이선스는 그 프로젝트의 커밋을 적는다.
    assert.match(render(fallback(bare), from(url('sun/other', other))), /Copyright \(c\) 별/);
  });

  test('같은 글을 여러 커밋에서 옮겼으면 출처를 모두 적는다', () => {
    const text = `Copyright (c) 별\n\n${GRANT}`;
    const copied = ['one', 'two'].map((name) => ({
      ...{ crates: [`${name} 1.0.0`], license: 'MIT', text },
      source: `https://example.invalid/${name}`,
    }));
    const notices = render(fallback(crate('one', '1.0.0'), crate('two', '1.0.0')), copied);
    for (const { source } of copied) assert.ok(notices.includes(`출처: ${source}\n`), source);
  });

  test('라이선스 파일과 따로 있는 저작권 표시도 넣는다', () => {
    const text = 'Copyright 2020 달과 별';
    const used_by = ['COPYRIGHT', 'NOTICE.txt', 'COPYING', 'LICENSE-THIRD-PARTY'].map(
      (name, i) => ({
        crate: crate(`extra${i}`, '1.0.0', { [name]: `${text} ${name}` }),
      }),
    );
    const notices = render({ licenses: [{ ...rust.licenses[0], used_by }] });
    for (const name of ['COPYRIGHT', 'NOTICE.txt', 'COPYING', 'LICENSE-THIRD-PARTY']) {
      assert.ok(notices.includes(`${text} ${name}`), name);
    }
  });

  test('우리 크레이트는 다른 사람의 소프트웨어로 적지 않는다', () => {
    const own = { ...crate('moon-text', '0.1.0'), source: null };
    const mixed = fallback(own);
    mixed.licenses.push(...rust.licenses);
    const notices = render(mixed);
    assert.doesNotMatch(notices, /moon-text|<year>/);
    assert.ok(notices.includes('- moon 1.0.0 '));
  });

  test('저장소에 옮겨 둔 글마다 저작권 표시와 출처가 있다', () => {
    const dir = new URL('../licenses/', import.meta.url);
    const sources = JSON.parse(readFileSync(new URL('sources.json', dir), 'utf8'));
    assert.deepEqual(
      [...new Set(sources.map(({ file }) => file)), 'omitted.json', 'sources.json'].sort(),
      readdirSync(dir).sort(),
    );
    for (const { file, source, crates, packages, std, installer } of sources) {
      const text = readFileSync(new URL(file, dir), 'utf8');
      const notice =
        /^[\s/*#]*(It is )?Copyright (\(c\) |© )?(\d{4}|Microsoft |The Rust Project |Tomas Aparicio$)/im;
      assert.match(text, notice, file);
      assert.match(source, /^https:\/\/(github\.com\/.+\/blob\/[0-9a-f]{40}|www\.nuget\.org)\//);
      const users = [crates, packages, std, installer].filter((user) => user?.length > 0);
      assert.equal(users.length, 1, `${file}을 쓰는 것을 한 가지로 적는다`);
    }
  });
});

describe('Cargo.lock과 라이선스 파일에 드러나지 않는 것', () => {
  const root = new URL('../', import.meta.url);
  const read = (path) => readFileSync(new URL(path, root), 'utf8');
  const sources = JSON.parse(read('licenses/sources.json'));

  test('표준 라이브러리의 글을 버전, 출처와 함께 넣는다', () => {
    let notices = '';
    assert.doesNotThrow(() => (notices = renderNotices({ rust, web, fonts })));
    const url = `https://github.com/rust-lang/rust/tree/${toolchain.version}`;
    const head = `Moon Tables\n- Rust 표준 라이브러리 1.2.3 (${url})\n출처: ${std.source}\n`;
    assert.ok(notices.includes(head), notices);
    assert.ok(notices.includes(std.text));
  });

  test('표준 라이브러리의 글이 쓰는 툴체인의 것이 아니면 만들지 않는다', () => {
    const render = (...copied) =>
      builder.renderNotices({
        ...{ rust, web, fonts, folders: [], omitted: [], toolchain, cli: '4.5.6' },
        copied: [setup, ...copied],
      });
    assert.throws(() => render(std, { ...std, std: '1.2.2' }), /1\.2\.2.*1\.2\.3/);
    const source = std.source.replaceAll('c'.repeat(40), 'd'.repeat(40));
    assert.throws(() => render(std, { ...std, source }), new RegExp(toolchain.commit));
    assert.throws(() => render(), /표준 라이브러리/);
  });

  test('설치 프로그램에 들어가는 것의 글을 버전, 출처와 함께 넣는다', () => {
    const notices = renderNotices({ rust, web, fonts });
    const url = 'https://www.npmjs.com/package/@tauri-apps/cli/v/4.5.6';
    const head = `Moon Setup\n- @tauri-apps/cli 4.5.6 (${url})\n출처: ${setup.source}\n`;
    assert.ok(notices.includes(head), notices);
    assert.ok(notices.includes(setup.text));
  });

  test('설치 프로그램의 글이 쓰는 Tauri CLI의 것이 아니거나 없으면 만들지 않는다', () => {
    const render = (...copied) =>
      builder.renderNotices({
        ...{ rust, web, fonts, folders: [], omitted: [], toolchain, cli: '4.5.6' },
        copied: [std, ...copied],
      });
    const old = { ...setup, installer: '4.5.5', file: 'setup.txt' };
    assert.throws(() => render(setup, old), /4\.5\.5\(setup\.txt\).*4\.5\.6/);
    assert.throws(() => render(), /설치 프로그램의 글이 없습니다/);
  });

  test('저장소에 옮겨 둔 설치 프로그램의 버전은 package-lock.json의 Tauri CLI와 같다', () => {
    const { packages } = JSON.parse(read('package-lock.json'));
    const versions = sources.filter(({ installer }) => installer).map((entry) => entry.installer);
    const message =
      'Tauri CLI를 올렸으면 NSIS와 플러그인을 다시 본다(docs/release.md "설치 프로그램")';
    assert.deepEqual(
      [...new Set(versions)],
      [packages['node_modules/@tauri-apps/cli'].version],
      message,
    );
  });

  test('npm 패키지가 옮겨 온 코드의 글을 넣고, 쓰지 않는 패키지면 만들지 않는다', () => {
    const copied = (name) => [
      {
        ...{ packages: [name], license: 'Eclipse' },
        ...{ source: 'https://example.invalid/eclipse', text: 'Copyright 2001 일식' },
      },
    ];
    let notices = '';
    assert.doesNotThrow(
      () => (notices = renderNotices({ rust, web, fonts, copied: copied('@sun/api') })),
    );
    const url = 'https://www.npmjs.com/package/@sun/api/v/3.0.0';
    assert.ok(notices.includes(`Eclipse\n- @sun/api 3.0.0 (${url})\n출처: https://example`));
    assert.ok(notices.includes('Copyright 2001 일식'));
    assert.throws(
      () => renderNotices({ rust, web, fonts, copied: copied('@sun/other') }),
      /@sun\/other/,
    );
  });

  test('저장소에 옮겨 둔 표준 라이브러리의 버전은 rust-toolchain.toml과 같다', () => {
    const [, channel] = /^channel = "(.+)"$/m.exec(read('rust-toolchain.toml'));
    const versions = sources.filter(({ std }) => std).map(({ std }) => std);
    const message =
      'Rust를 올렸으면 표준 라이브러리의 글을 다시 옮긴다(docs/release.md "라이선스 고지")';
    assert.deepEqual([...new Set(versions)], [channel], message);
  });

  // 한 번 훑어 찾은 것(docs/release.md "라이선스 고지"). 자동으로 찾지 않으므로 빠지면 여기서만 드러난다.
  for (const [name, user, pattern] of [
    ['유니코드 표', 'std', /Copyright © 1991-2024 Unicode, Inc\.[^]*this copyright and permission/],
    ['Rust 프로젝트', 'std', /Copyright \(c\) The Rust Project Contributors\s+Permission is/],
    ['crossbeam', 'std', /Copyright \(c\) 2019 The Crossbeam Project Developers[^]*Permission is/],
    ['compiler-builtins', 'std', /Copyright \(c\) 2009-2016 by the contributors listed in CREDITS/],
    ['CloudFlare', 'aws-lc-sys', /Copyright \(c\) 2015, CloudFlare Ltd\.\n.*Identifier: ISC/],
    ['jitterentropy', 'aws-lc-sys', /Copyright \(C\) 2021 - 2025, Joshua E\. Hill/],
    ['fpfmt', 'libsqlite3-sys', /Copyright \(c\) 2009 The Go Authors[^]*Redistributions in binary/],
    ['eases', 'svelte', /Copyright \(c\) 2014 Matt DesLauriers\s+Permission is/],
    ['win32-custom-menubar', 'muda', /Copyright \(c\) 2021 adzm\s+Permission is/],
    ['win32-darkmode', 'muda', /Copyright \(c\) 2019 Richard Yu\s+Permission is/],
    ['vitaut/zmij', 'zmij', /Copyright \(c\) 2025 Victor Zverovich\s+Permission is/],
    ['filetype', 'infer', /Copyright \(c\) Tomas Aparicio\s+Permission is/],
    ['NSIS', 'installer', /1999-2026 Contributors[^]*COMMON PUBLIC LICENSE[^]*SPECIAL EXCEPTION/],
    ['NSISdl', 'installer', /2001-2002 Yaroslav Faybishenko & Justin Frankel\s+This software/],
    ['Modern UI', 'installer', /Copyright © 2002-2026 Joost Verburg\s+This software/],
    ['nsis-tauri-utils', 'installer', /2019 - 2022 Tauri Programme[^]*Permission is/],
    ['nsis-plugin', 'installer', /Copyright \(c\) 2026 Jan T\. Sott\s+Permission is/],
  ]) {
    test(`${name}의 저작권 표시가 있다`, () => {
      const texts = sources
        .filter(({ crates = [], packages = [], ...entry }) =>
          user === 'std' || user === 'installer'
            ? entry[user]
            : [...crates, ...packages].some((id) => id.split(' ')[0] === user),
        )
        .map(({ file }) => read(`licenses/${file}`));
      assert.ok(
        texts.some((text) => pattern.test(text)),
        `${user}에 ${pattern}이 없다`,
      );
    });
  }
});

describe('폴더에 든 라이선스 파일', () => {
  const text = 'Copyright 1999 달의 표\n\n이 글을 함께 배포한다.';
  const withCrate = (files) => ({
    rust: {
      licenses: [{ ...rust.licenses[0], used_by: [{ crate: crate('deep', '1.0.0', files) }] }],
    },
    ...{ web, fonts },
  });

  test('하위 폴더의 라이선스 파일이 고지에 없으면 자리를 알리고 만들지 않는다', () => {
    for (const [i, path] of [
      'src/tables/LICENSE-UNICODE',
      'vendor/COPYING',
      'vendor/zlib/NOTICE.txt',
      'c/licence.md',
      'src/ThirdPartyNotices.txt',
      'LICENSES/Moon-1.0.txt',
      'UNLICENSE',
      'fonts/OFL.txt',
    ].entries()) {
      const deep = crate(`deep${i}`, '1.0.0', { [path]: text });
      const used_by = [{ crate: deep }];
      const options = { rust: { licenses: [{ ...rust.licenses[0], used_by }] }, web, fonts };
      assert.throws(
        () => renderNotices(options),
        (error) => error.message.includes(`deep${i} 1.0.0의 ${path}`),
        path,
      );
    }
  });

  test('고지에 이미 있는 글이면 줄바꿈이 달라도 통과한다', () => {
    const options = withCrate({ 'src/LICENSE': '달의\r\n  전문' });
    assert.ok(renderNotices(options).includes('- deep 1.0.0 '));
  });

  test('라이선스 파일이 아닌 파일은 보지 않는다', () => {
    const options = withCrate({ 'src/LICENSE': '달의 전문', 'src/tables.rs': text, README: text });
    assert.ok(renderNotices(options).includes('- deep 1.0.0 '));
  });

  test('npm 패키지와 글꼴 폴더도 본다', () => {
    for (const [i, path] of ['LICENSE', 'dist/web/LICENSE.txt'].entries()) {
      const folders = [
        { name: '@sun/api', version: '3.0.0', dir: folder(`npm${i}`, { [path]: text }) },
      ];
      assert.throws(
        () => renderNotices({ rust, web, fonts, folders }),
        (error) => error.message.includes(`@sun/api 3.0.0의 ${path}`),
        path,
      );
    }
  });

  test('패키지 안에 따로 설치된 패키지는 그 패키지의 것으로 보지 않는다', () => {
    const dir = folder('npm-nested', { 'node_modules/other/LICENSE': text });
    const folders = [{ name: '@sun/api', version: '3.0.0', dir }];
    assert.ok(renderNotices({ rust, web, fonts, folders }).includes('해의 전문'));
  });

  test('이유와 함께 뺀 파일은 넣지 않아도 된다', () => {
    const files = { 'src/LICENSE-B': text };
    const options = { ...withCrate(files), omitted: [omit(files, 'deep', 'src/LICENSE-B')] };
    assert.doesNotMatch(renderNotices(options), /달의 표/);
  });

  test('뺀 파일의 글이나 자리가 바뀌면 만들지 않는다', () => {
    const files = { 'src/LICENSE-B': text };
    const entry = omit(files, 'deep', 'src/LICENSE-B');
    const changed = withCrate({ 'src/LICENSE-B': `${text} 바뀐 글` });
    assert.throws(() => renderNotices({ ...changed, omitted: [entry] }), /deep 1\.0\.0의 src/);
    const gone = { ...entry, files: ['deep src/LICENSE-C'] };
    const options = { ...withCrate(files), omitted: [entry, gone] };
    assert.throws(() => renderNotices(options), /omitted\.json의 deep src\/LICENSE-C/);
  });

  test('저장소의 뺀 파일 목록에는 모두 이유가 있다', () => {
    const url = new URL('../licenses/omitted.json', import.meta.url);
    const entries = JSON.parse(readFileSync(url, 'utf8'));
    assert.ok(entries.length > 0);
    for (const { reason, sha256, files } of entries) {
      assert.ok(reason.length >= 10, `이유가 짧다: ${files}`);
      assert.match(sha256, /^[0-9a-f]{64}$/);
      assert.ok(files.length > 0);
    }
  });
});

test('npm 패키지의 폴더를 잠금 파일의 버전으로 찾는다', () => {
  const lock = {
    packages: {
      '': { version: '0.1.0' },
      'node_modules/moon': { version: '2.0.0' },
      'node_modules/@sun/moon': { version: '1.0.0' },
      'node_modules/star/node_modules/moon': { version: '1.0.0' },
    },
  };
  const find = (version) => builder.npmFolder({ name: 'moon', version }, lock).dir;
  assert.equal(find('2.0.0'), 'node_modules/moon');
  assert.equal(find('1.0.0'), 'node_modules/star/node_modules/moon');
  assert.throws(() => find('3.0.0'), /moon 3\.0\.0/);
});
