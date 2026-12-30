import { expect, it } from 'vitest';
import { actionName, keyAsMeans, keyAsObject, keyAsTopic, text } from './ko';

it('키 이름을 읽을 때의 받침에 맞는 조사를 붙인다', () => {
  const both = (key: string) => [keyAsObject(key), keyAsMeans(key)];
  for (const key of [
    'Enter',
    'Ctrl+B',
    'Ctrl+Shift+D',
    'F2',
    'F12',
    'Ctrl++',
    'Alt+↑↓',
    'Alt+End',
  ]) {
    expect(both(key)).toEqual([`${key}를`, `${key}로`]);
  }
  for (const key of ['F1', 'F8', 'F11', 'Ctrl+L', 'Ctrl+R']) {
    expect(both(key)).toEqual([`${key}을`, `${key}로`]);
  }
  for (const key of ['F3', 'Ctrl+0', 'Ctrl+M', 'Ctrl+N', 'Ctrl+PgUp', 'Alt+PgDn', 'Alt+Home']) {
    expect(both(key)).toEqual([`${key}을`, `${key}으로`]);
  }
});

it('기본 키의 안내 문장은 그대로다', () => {
  expect(text('reader.guide', { key: keyAsObject('Enter') })).toBe(
    '위쪽으로 포인터를 옮기거나 Enter를 누르면 도구가 나옵니다. 오른쪽 클릭도 됩니다.',
  );
  expect(text('bookmark.empty', { key: keyAsObject('Ctrl+B') })).toBe(
    '북마크가 없습니다. Ctrl+B를 누르면 지금 보는 곳이 여기에 모입니다.',
  );
  expect(text('work.order.note', { keys: keyAsMeans('Alt+↑↓') })).toContain(
    '손잡이를 끌거나 Alt+↑↓로 순서를 바꿉니다.',
  );
});

it('"은"과 "는"도 받침에 맞춘다', () => {
  expect(['Enter', 'Ctrl+T', 'F8', 'Ctrl+M'].map(keyAsTopic)).toEqual([
    'Enter는',
    'Ctrl+T는',
    'F8은',
    'Ctrl+M은',
  ]);
});

it('동작 하나만 적을 때는 앞의 이름에 기대지 않는다', () => {
  expect((['smaller', 'volume_up', 'volume_down', 'toc'] as const).map(actionName)).toEqual([
    '글자 크기 줄이기',
    '고른 파일을 위로 옮기기',
    '고른 파일을 아래로 옮기기',
    '목차',
  ]);
});
