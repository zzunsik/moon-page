import { describe, expect, it } from 'vitest';
import { statusText, timeText } from './reading-status';

const at = (...date: [number, number, number, number?, number?]) => {
  const [year, month, day, hour = 12, minute = 0] = date;
  return new Date(year, month - 1, day, hour, minute).getTime();
};
const now = at(2026, 12, 23, 9);

describe('서재 상태 글', () => {
  it.each([
    ['오늘', at(2026, 12, 23, 0)],
    ['오늘', at(2026, 12, 25)],
    ['어제', at(2026, 12, 22, 0)],
    ['어제', at(2026, 12, 22, 23, 59)],
    ['2일 전', at(2026, 12, 21)],
    ['6일 전', at(2026, 12, 17)],
    ['지난주', at(2026, 12, 16)],
    ['지난주', at(2026, 12, 10)],
    ['12월 9일', at(2026, 12, 9)],
    ['2025년 11월 28일', at(2025, 11, 28)],
  ])('%s', (when, time) => {
    expect(statusText({ progress: 0.42, last_opened_at: time }, now)).toBe(`42% · ${when}`);
  });

  it.each([
    ['새 책', null, null],
    ['다 읽음', 1, now],
    ['99% · 오늘', 0.996, now],
    ['99% · 오늘', 0.994, now],
    ['0% · 오늘', 0, now],
    ['오늘', null, now],
  ])('%s: 진행률 %s', (status, progress, last_opened_at) => {
    expect(statusText({ progress, last_opened_at }, now)).toBe(status);
  });
});

it.each([
  ['어제 밤 11:42', at(2026, 12, 22, 23, 42)],
  ['오늘 새벽 12:05', at(2026, 12, 23, 0, 5)],
  ['어제 오전 6:00', at(2026, 12, 22, 6)],
  ['어제 오후 12:30', at(2026, 12, 22, 12, 30)],
  ['어제 저녁 8:59', at(2026, 12, 22, 20, 59)],
  ['2일 전', at(2026, 12, 21, 23)],
])('마지막으로 읽은 때: %s', (expected, time) => {
  expect(timeText(time, now)).toBe(expected);
});
