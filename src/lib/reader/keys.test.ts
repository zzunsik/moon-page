import { describe, expect, it } from 'vitest';
import { belongsToControl, moveKey, resultKey, rowKey, shortcut, turnKey } from './keys';

const press = (key: string, modifiers: KeyboardEventInit = {}) =>
  new KeyboardEvent('keydown', { key, ...modifiers });

describe('쪽을 넘기는 키', () => {
  it('키 지도의 키로만 넘긴다', () => {
    const keys = ['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'ArrowLeft', 'ArrowUp', 'PageUp'];
    expect(keys.map((key) => turnKey(press(key)))).toEqual([
      ...Array(4).fill('next'),
      ...Array(3).fill('prev'),
    ]);
    expect(turnKey(press(' ', { shiftKey: true }))).toBe('prev');
    for (const key of ['Enter', 'j', 'Home']) expect(turnKey(press(key))).toBeNull();
  });

  it('다른 단축키와 글자 고르기는 넘기지 않는다', () => {
    expect(turnKey(press('PageDown', { ctrlKey: true }))).toBeNull();
    expect(turnKey(press('ArrowLeft', { altKey: true }))).toBeNull();
    expect(turnKey(press('ArrowRight', { shiftKey: true }))).toBeNull();
  });

  it('초점이 있는 부품이 쓰는 키는 그 부품에 둔다', () => {
    document.body.innerHTML =
      '<button></button><input type="range"><aside><p></p></aside><main></main>';
    const at = (selector: string) => document.querySelector(selector);
    expect(belongsToControl(at('button'), ' ')).toBe(true);
    expect(belongsToControl(at('button'), 'ArrowRight')).toBe(false);
    expect(belongsToControl(at('input'), 'ArrowRight')).toBe(true);
    expect(belongsToControl(at('aside p'), 'PageDown')).toBe(true);
    expect(belongsToControl(at('main'), ' ')).toBe(false);
    expect(belongsToControl(document.body, ' ')).toBe(false);
  });
});

describe('Ctrl 단축키', () => {
  it('한글 입력 상태에서도 같은 자리의 키로 부른다', () => {
    expect(shortcut(press('m', { ctrlKey: true, code: 'KeyM' }))).toBe('mode');
    expect(shortcut(press('ㅡ', { ctrlKey: true, code: 'KeyM' }))).toBe('mode');
    expect(shortcut(press('w', { ctrlKey: true, code: 'KeyW' }))).toBe('library');
  });

  it('Ctrl 없이 누른 글자나 다른 조합은 쓰지 않는다', () => {
    expect(shortcut(press('m', { code: 'KeyM' }))).toBeNull();
    expect(shortcut(press('M', { ctrlKey: true, shiftKey: true, code: 'KeyM' }))).toBeNull();
    expect(shortcut(press('k', { ctrlKey: true, code: 'KeyK' }))).toBeNull();
  });
});

describe('쪽보다 멀리 옮기는 키', () => {
  it('키 지도의 조합으로만 옮긴다', () => {
    expect(moveKey(press('Home'))).toBe('chapter_start');
    expect(moveKey(press('End'))).toBe('chapter_end');
    expect(moveKey(press('PageDown', { ctrlKey: true }))).toBe('next_chapter');
    expect(moveKey(press('PageUp', { ctrlKey: true }))).toBe('prev_chapter');
    expect(moveKey(press('Home', { ctrlKey: true }))).toBe('book_start');
    expect(moveKey(press('End', { ctrlKey: true }))).toBe('book_end');
    expect(moveKey(press('ArrowLeft', { altKey: true }))).toBe('back');
    for (const event of [
      press('PageDown'),
      press('ArrowLeft'),
      press('Home', { shiftKey: true }),
      press('ArrowLeft', { altKey: true, ctrlKey: true }),
    ]) {
      expect(moveKey(event)).toBeNull();
    }
  });

  it('목차와 설정은 한글 입력 상태에서도 열린다', () => {
    expect(shortcut(press('ㅅ', { ctrlKey: true, code: 'KeyT' }))).toBe('toc');
    expect(shortcut(press(',', { ctrlKey: true, code: 'Comma' }))).toBe('settings');
  });

  it('북마크는 Ctrl+B로 넣고 Ctrl+Shift+B로 목록을 연다', () => {
    expect(shortcut(press('ㅠ', { ctrlKey: true, code: 'KeyB' }))).toBe('bookmark');
    expect(shortcut(press('B', { ctrlKey: true, shiftKey: true, code: 'KeyB' }))).toBe('bookmarks');
    expect(shortcut(press('b', { ctrlKey: true, altKey: true, code: 'KeyB' }))).toBeNull();
  });

  it('단추에 초점이 있으면 Enter는 그 단추의 것이다', () => {
    document.body.innerHTML = '<button></button><main></main>';
    expect(belongsToControl(document.querySelector('button'), 'Enter')).toBe(true);
    expect(belongsToControl(document.querySelector('main'), 'Enter')).toBe(false);
  });
});

describe('검색과 목록의 키', () => {
  it('F3은 다음, Shift+F3은 이전 결과다', () => {
    expect(shortcut(press('ㄹ', { ctrlKey: true, code: 'KeyF' }))).toBe('search');
    expect(resultKey(press('F3'))).toBe('next');
    expect(resultKey(press('F3', { shiftKey: true }))).toBe('prev');
    expect(resultKey(press('F3', { ctrlKey: true }))).toBeNull();
    expect(resultKey(press('f'))).toBeNull();
  });

  it('목록의 처음과 끝을 넘지 않는다', () => {
    const at = (key: string, row: number) => rowKey(press(key), row, 30);
    expect(
      ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].map((k) => at(k, 15)),
    ).toEqual([14, 16, 5, 25, 0, 29]);
    expect([at('ArrowUp', 0), at('PageUp', 3), at('ArrowDown', 29), at('PageDown', 25)]).toEqual([
      0, 0, 29, 29,
    ]);
    expect(at('Enter', 3)).toBeNull();
    expect(rowKey(press('ArrowDown', { shiftKey: true }), 3, 30)).toBeNull();
  });
});
