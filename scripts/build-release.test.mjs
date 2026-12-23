// scripts/build-release.mjs 자체 테스트(#12). 지어낸 라이선스 글을 쓴다.
// 실행: node --test scripts/build-release.test.mjs

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderNotices } from './build-release.mjs';

const rust = {
  licenses: [
    {
      name: 'Moon License',
      text: '달의 전문\n',
      used_by: [
        { crate: { name: 'moon', version: '1.0.0', authors: ['달 <moon@example.invalid>'] } },
        { crate: { name: 'star', version: '2.0.0', authors: [] } },
      ],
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
