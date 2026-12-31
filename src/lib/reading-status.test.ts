import { describe, expect, it } from 'vitest';
import { resumedMessage, statusText, timeText } from './reading-status';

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

describe('이어 읽는 자리', () => {
  const book = (last_opened_at?: number, left_at = last_opened_at, finished = false) => ({
    byte: 850,
    size: 1000,
    last_opened_at,
    resumed: left_at === undefined ? undefined : { left_at, finished },
  });
  const said = (...args: Parameters<typeof resumedMessage>) =>
    resumedMessage(...args)
      ?.map(({ text }) => text)
      .join('') ?? null;
  const night = at(2026, 12, 22, 23, 42);
  const minutes = (count: number) => now - count * 60_000;

  it.each([
    ['어제 밤 11:42 · 제3장 · 85%에서 이어 읽습니다', book(night), '제3장'],
    ['어제 밤 11:42 · 85%에서 이어 읽습니다', book(night), null],
    ['어제 밤 11:42 · 다 읽음 · 제3장에서 이어 읽습니다', book(night, night, true), '제3장'],
    ['어제 밤 11:42 · 다 읽음 · 읽던 곳에서 이어 읽습니다', book(night, night, true), null],
  ])('%s', (expected, ready, chapter) => {
    expect(said(ready, chapter, now)).toBe(expected);
  });

  it.each([
    ['처음 여는 책', book()],
    ['책의 처음에 있던 책', { ...book(night), resumed: undefined }],
    ['5분 전에 닫은 책', book(minutes(5))],
    ['오래 읽고 5분 전에 닫은 책', book(minutes(120), minutes(5))],
    ['9분 59초 전에 닫은 책', book(minutes(120), minutes(10) + 1_000)],
    ['방금 닫고 시계를 1분 뒤로 맞춘 책', book(minutes(-1))],
  ])('%s에는 알리지 않는다', (_, ready) => {
    expect(resumedMessage(ready, '제3장', now)).toBeNull();
  });

  it('닫은 지 10분이 되면 알린다', () => {
    expect(said(book(minutes(10)), null, now)).toBe('오늘 오전 8:50 · 85%에서 이어 읽습니다');
  });

  it('시계를 한참 뒤로 돌려 앞날에 읽은 것이 되면 때를 적지 않는다', () => {
    expect(said(book(minutes(-60)), '제3장', now)).toBe('제3장 · 85%에서 이어 읽습니다');
  });
});
