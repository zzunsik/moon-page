import { afterEach, beforeEach, expect, it } from 'vitest';
import { ComposedKey } from './composed-key';

let composed: ComposedKey;
let heard: string[];
const listen = (event: KeyboardEvent) => heard.push(event.key);
beforeEach(() => {
  composed = new ComposedKey();
  heard = [];
  addEventListener('keydown', composed.keydown, { capture: true });
  addEventListener('keyup', composed.keyup, { capture: true });
  addEventListener('blur', composed.release);
  addEventListener('keydown', listen);
});
afterEach(() => {
  removeEventListener('keydown', composed.keydown, { capture: true });
  removeEventListener('keyup', composed.keyup, { capture: true });
  removeEventListener('blur', composed.release);
  removeEventListener('keydown', listen);
});

function send(type: string, init: KeyboardEventInit): boolean {
  const event = new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init });
  return document.body.dispatchEvent(event);
}
/** 입력기가 먼저 받은 키. */
function compose(code: string): void {
  send('keydown', { key: 'Process', code, isComposing: true });
  heard = [];
}
/** 키가 기본 동작까지 그대로 닿았는지. */
function down(key: string, init: KeyboardEventInit = {}): boolean {
  const before = heard.length;
  const kept = send('keydown', { key, code: key, ...init });
  expect(heard.length > before, '듣는 곳과 기본 동작이 함께 막힌다').toBe(kept);
  return kept;
}
const up = (key: string) => send('keyup', { key, code: key });

it.each(['Enter', 'Escape', 'F1', 'F11'])('조합을 끝낸 %s는 뗄 때까지 막는다', (key) => {
  compose(key);
  expect(down(key)).toBe(false);
  expect(down(key, { repeat: true })).toBe(false);
  expect(down(key, { repeat: true })).toBe(false);
  up(key);
  expect(down(key)).toBe(true);
  expect(down(key, { repeat: true })).toBe(true);
});

it('Shift나 Ctrl과 함께 누른 키도 막는다', () => {
  compose('Enter');
  expect(down('Enter', { shiftKey: true })).toBe(false);
  up('Enter');
  compose('KeyB');
  expect(down('ㅠ', { code: 'KeyB', ctrlKey: true })).toBe(false);
});

it('조합하지 않을 때는 막지 않는다', () => {
  expect(down('Enter')).toBe(true);
  expect(down('Escape')).toBe(true);
});

it.each([
  ['a', 'KeyA', {}],
  [' ', 'Space', {}],
  ['ArrowLeft', 'ArrowLeft', {}],
  ['Home', 'Home', {}],
  ['End', 'End', { ctrlKey: true }],
  ['Backspace', 'Backspace', {}],
  ['v', 'KeyV', { ctrlKey: true }],
])('글을 고치는 키는 조합을 끝냈어도 막지 않는다: "%s"', (key, code, init) => {
  compose(code);
  expect(down(key, { code, ...init })).toBe(true);
});

it('다른 키로 조합이 끝났으면 Enter와 Esc를 막지 않는다', () => {
  compose('KeyA');
  expect(down('Enter')).toBe(true);
  expect(down('Escape')).toBe(true);
});

it('먼저 누른 글자를 나중에 떼도 조합을 끝낸 키는 막는다', () => {
  compose('KeyA');
  compose('Enter');
  up('KeyA');
  expect(down('Enter')).toBe(false);
});

it('둘째 keydown이 없으면 다음에 누른 키를 막지 않는다', () => {
  compose('Enter');
  up('Enter');
  expect(down('Enter')).toBe(true);
});

it('keyup이 오지 않았어도 창을 떠났거나 새로 눌렀으면 막지 않는다', () => {
  compose('Escape');
  dispatchEvent(new Event('blur'));
  expect(down('Escape')).toBe(true);

  compose('Enter');
  expect(down('Enter')).toBe(false);
  expect(down('Enter')).toBe(true);
  expect(down('Enter', { repeat: true })).toBe(true);
});
