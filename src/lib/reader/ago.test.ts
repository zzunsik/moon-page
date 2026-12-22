import { expect, it } from 'vitest';
import { ago } from './ago';

const now = new Date(2026, 11, 23, 0, 30).getTime();

it.each([
  [new Date(2026, 11, 23, 0, 10), '오늘'],
  // 지난 시간이 하루가 안 돼도 날짜가 바뀌었으면 어제다.
  [new Date(2026, 11, 22, 23, 50), '어제'],
  [new Date(2026, 11, 18), '5일 전'],
  [new Date(2026, 10, 2), '11월 2일'],
  [new Date(2025, 10, 2), '2025년 11월 2일'],
  // PC 시계를 뒤로 돌린 때
  [new Date(2026, 11, 30), '오늘'],
])('%s', (time, expected) => {
  expect(ago(time.getTime(), now)).toBe(expected);
});
