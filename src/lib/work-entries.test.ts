import { expect, it } from 'vitest';
import type { LibraryItem } from './ipc/types/LibraryItem';
import type { Volume } from './ipc/types/Volume';
import { moved, suggestTitle, volumeStatus, workStatus } from './work-entries';

const item = (progress: number | null, last_opened_at: number | null): LibraryItem => ({
  book: 1,
  title: '달',
  author: null,
  progress,
  last_opened_at,
  missing: false,
});
const volume = (item: LibraryItem, size: number | null): Volume => ({
  item,
  file_name: '달',
  size,
});

it.each([
  ['소금바람 연대기', ['소금바람 연대기 1-100화', '소금바람 연대기 101-200화']],
  ['달빛', ['달빛 제1권', '달빛 제2권']],
  ['등대', ['등대 (상)', '등대 (하)']],
  ['등대', ['등대', '등대 외전']],
  ['바람', ['바람', '달빛']],
  ['1권', ['1권', '2권']],
  ['달빛 정류장', ['달빛 정류장 1'.normalize('NFD'), '달빛 정류장 2']],
])('작품 제목의 처음 값: %s', (expected, titles) => {
  expect(suggestTitle(titles)).toBe(expected);
});

it.each([
  ['2/3 파일 · 41%', 0.414, 5],
  ['2/3 파일', null, 5],
  ['파일 3개 · 새 책', null, null],
])('작품의 상태: %s', (expected, progress, opened) => {
  const volumes = Array.from({ length: 3 }, () => volume(item(null, null), 1));
  const work = { work: 1, title: '달', position: 2, progress, volumes };
  expect(workStatus({ ...item(0.1, opened), work })).toBe(expected);
});

it.each([
  ['2.1MB · 다 읽음', 1, 5, 2_202_010],
  ['640KB · 읽는 중 · 28%', 0.28, 5, 655_360],
  ['1KB · 안 읽음', null, null, 14],
  ['안 읽음', null, null, null],
])('파일의 상태: %s', (expected, progress, opened, size) => {
  expect(volumeStatus(volume(item(progress, opened), size))).toBe(expected);
});

it('한 칸을 옮기면 나머지는 차례를 지킨다', () => {
  expect(moved(['가', '나', '다', '라'], 3, 1)).toEqual(['가', '라', '나', '다']);
  expect(moved(['가', '나', '다', '라'], 0, 2)).toEqual(['나', '다', '가', '라']);
});
