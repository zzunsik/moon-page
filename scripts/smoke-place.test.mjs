// 실제 입력 시험이 최대화가 끝나기 전에 창의 크기를 읽지 않는지 앱 없이 본다(#193).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WebDriver } from 'selenium-webdriver';
import { waitForPlace } from '../tests/smoke/place.mjs';

const normal = { left: 0, top: 31, right: 960, bottom: 751, maximized: false };
const full = { left: 0, top: 23, right: 1920, bottom: 1032, maximized: true };
const [small, large] = [
  [960, 720, 1],
  [1920, 1009, 1],
];

/** 한 번 볼 때마다 `steps`의 다음 `[창, 웹뷰]`가 되고 마지막에 머무는 가짜 앱. */
function fakeApp(steps) {
  const left = [...steps];
  const input = { place: async () => left[0][0] };
  const execute = async () => (left.length > 1 ? left.shift() : left[0])[1];
  return [new WebDriver('fake', { execute }), input];
}
const maximized = (steps, timeout) =>
  waitForPlace(
    ...fakeApp(steps),
    (now) => now.maximized && now.right === 1920,
    '최대화하지 못했다',
    timeout,
  );

test('창이 늦게 최대화되고 웹뷰가 더 늦게 커져도 다 커진 자리를 돌려준다', async () => {
  const steps = [
    [normal, small],
    [full, small], // 실패한 실행이 읽은 때: 위쪽 23, 오른쪽 960
    [full, large],
  ];
  assert.deepEqual(await maximized(steps), full);
});

test('끝내 최대화되지 않으면 창과 웹뷰의 크기를 알리며 실패한다', async () => {
  await assert.rejects(
    maximized([[normal, small]], 300),
    /최대화하지 못했다: 창 .*"right":960.*"maximized":false.*, 웹뷰 960×720/,
  );
});

test('창만 최대화되고 웹뷰가 끝내 커지지 않아도 실패한다', async () => {
  await assert.rejects(
    maximized([[full, small]], 300),
    /최대화하지 못했다: 창 .*"right":1920.*"maximized":true.*, 웹뷰 960×720/,
  );
});
