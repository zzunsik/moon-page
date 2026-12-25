import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describe, describeFrames, missing, percentile } from './perf-stats.mjs';

test('백분위는 잰 값 가운데 하나다', () => {
  const values = [30, 10, 20, 40];
  assert.equal(percentile(values, 0.5), 20);
  assert.equal(percentile(values, 0.95), 40);
  assert.equal(percentile(values, 1), 40);
  assert.equal(percentile([7], 0.5), 7);
  assert.deepEqual(values, [30, 10, 20, 40], '넘긴 값의 차례를 바꿨다');
});

test('값이 없으면 숫자를 지어내지 않는다', () => {
  assert.equal(describe('쪽 넘김', []), '쪽 넘김: 잰 값이 없다');
});

test('잰 값이 비어 있는 것의 이름만 모은다', () => {
  assert.deepEqual(missing({ '장 안': [12.5], '장 경계': [], 스크롤: [] }), ['장 경계', '스크롤']);
  assert.deepEqual(missing({ '장 안': [0] }), []);
});

test('33ms를 넘은 프레임만 세고 가장 긴 것부터 긴 작업과 함께 적는다', () => {
  const frames = [16, 33, 34, 1050].map((gap) => ({ gap, task: gap === 1050 ? 900 : 0 }));
  const [all, slow, worst] = describeFrames('', frames);
  assert.match(all, /4번, 중앙값 33\.0ms, p95 1050\.0ms, 최대 1050\.0ms/);
  assert.equal(slow, '33ms를 넘은 프레임: 2개(50.00%)');
  assert.match(worst, /: 1050\(900\), 34\(0\)$/);
  assert.equal(describeFrames('', [{ gap: 16, task: 0 }]).length, 2);
});
