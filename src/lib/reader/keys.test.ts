import { describe, expect, it } from 'vitest';
import { belongsToControl, shortcut, turnKey } from './keys';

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
    expect(shortcut(press('b', { ctrlKey: true, code: 'KeyB' }))).toBeNull();
  });
});
