// scripts/build-release.mjs 자체 테스트(#12). 지어낸 라이선스 글을 쓴다.
// 실행: node --test scripts/build-release.test.mjs

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { renderNotices } from './build-release.mjs';

const registry = mkdtempSync(join(tmpdir(), 'notices-'));
after(() => rmSync(registry, { recursive: true, force: true }));

/** crates.io에서 받은 크레이트. `files`는 크레이트 폴더에 든 파일이다. */
function crate(name, version, files = {}) {
  const dir = join(registry, `${name}-${version}`);
  mkdirSync(dir, { recursive: true });
  for (const [path, text] of Object.entries(files)) writeFileSync(join(dir, path), text);
  return { name, version, source: 'registry', manifest_path: join(dir, 'Cargo.toml') };
}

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
  const render = (rust, copied = []) => renderNotices({ rust, web, fonts, copied });

  test('cargo-about이 찾지 못한 라이선스 파일을 크레이트에서 읽는다', () => {
    const files = {
      'license-mit': `Copyright (c) 달 회사\n\n${GRANT}`,
      'license-apache-2.0': 'Apache License\nCopyright (c) 다른 표시',
    };
    const notices = render(fallback(crate('win', '1.0.0', files), crate('win', '2.0.0', files)));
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
    const text = 'Apache License\n\nCopyright [yyyy] [name of copyright owner]';
    const used_by = [{ crate: crate('apache', '1.0.0') }];
    const notices = render({ licenses: [{ id: 'Apache-2.0', name: 'Apache', text, used_by }] });
    assert.ok(notices.includes('- apache 1.0.0 '));
  });

  test('옮겨 둔 글의 버전이 쓰는 크레이트와 다르면 만들지 않는다', () => {
    const copied = [{ crates: ['moon 0.9.0'], license: 'MIT', source: 'x', text: '옛 글' }];
    assert.throws(() => render(rust, copied), /moon 0\.9\.0/);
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
      [...sources.map(({ file }) => file), 'sources.json'].sort(),
      readdirSync(dir).sort(),
    );
    for (const { file, source, crates } of sources) {
      const text = readFileSync(new URL(file, dir), 'utf8');
      assert.match(text, /^Copyright \(c\) (\d{4} |Microsoft )/im, file);
      assert.match(source, /^https:\/\/(github\.com\/.+\/blob\/[0-9a-f]{40}|www\.nuget\.org)\//);
      assert.ok(crates.length > 0);
    }
  });
});
