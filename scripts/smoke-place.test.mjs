// 실제 입력 시험이 창이 다 바뀌기 전에 자리와 크기를 읽지 않는지 앱 없이 본다(#193, #198).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WebDriver } from 'selenium-webdriver';
import { putWindow, waitForPlace } from '../tests/smoke/place.mjs';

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

// 창을 옮긴 뒤에는 요청한 자리에 갔는지 본다(#198, #219). `outer`는 테두리를 포함한 창의 왼쪽, 위, 오른쪽, 아래다.
const before = { ...normal, outer: [0, 0, 976, 759] };
const moved = {
  ...{ left: 408, top: 231, right: 1392, bottom: 892, maximized: false },
  outer: [400, 200, 1400, 900],
};
const fitted = [984, 661, 1];

/** 창을 (400, 200)에 1000×700으로 옮기라고 하고, `steps`대로 바뀌는 앱을 기다린다. */
async function put(steps, timeout) {
  const [driver, input] = fakeApp(steps);
  const asked = [];
  input.put = async (...rect) => asked.push(rect);
  const place = await putWindow(driver, input, [400, 200, 1000, 700], timeout);
  assert.deepEqual(asked, [[400, 200, 1000, 700]]);
  return place;
}

test('창이 늦게 옮겨지고 웹뷰가 더 늦게 바뀌어도 다 옮긴 자리를 돌려준다', async () => {
  const steps = [
    [before, small],
    [moved, small],
    [moved, fitted],
  ];
  assert.deepEqual(await put(steps), moved);
});

const asked = '창을 왼쪽 400, 위 200, 1000×700으로 옮기지 못했다';
for (const [name, place, page, found] of [
  ['창이 옮겨지지 않으면', before, small, '"outer":[0,0,976,759]}, 웹뷰 960×720'],
  [
    '크기만 바뀌고 화면 왼쪽 끝에 남으면',
    { ...moved, left: 8, right: 992, outer: [0, 200, 1000, 900] },
    fitted,
    '"outer":[0,200,1000,900]}, 웹뷰 984×661',
  ],
  [
    '자리는 맞고 크기가 다르면',
    { ...moved, right: 1368, bottom: 912, outer: [400, 200, 1376, 920] },
    [960, 681, 1],
    '"outer":[400,200,1376,920]}, 웹뷰 960×681',
  ],
  [
    '웹뷰만 다른 크기로 남으면',
    moved,
    [1000, 700, 1],
    '"outer":[400,200,1400,900]}, 웹뷰 1000×700',
  ],
  ['최대화가 풀리지 않으면', { ...moved, maximized: true }, fitted, '"maximized":true'],
]) {
  test(`${name} 요청한 자리와 실제 자리를 알리며 실패한다`, async () => {
    await assert.rejects(put([[place, page]], 300), ({ message }) => {
      assert.ok(message.startsWith(`${asked}: 창 {`), message);
      assert.ok(message.includes(found), message);
      return true;
    });
  });
}
