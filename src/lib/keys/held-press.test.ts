import { afterEach, beforeEach, expect, it } from 'vitest';
import { HeldPress } from './held-press';

let held: HeldPress;
beforeEach(() => {
  held = new HeldPress();
  addEventListener('keydown', held.keydown, { capture: true });
  document.body.innerHTML = `
    <main tabindex="-1"></main><button id="a"></button><button id="b"><i></i></button>
    <button id="more" data-repeats></button><input id="text" /><input id="box" type="checkbox" />`;
});
afterEach(() => removeEventListener('keydown', held.keydown, { capture: true }));

/** 키가 부품에 닿았는지. */
function press(selector: string, key: string, repeat = false): boolean {
  const event = new KeyboardEvent('keydown', { key, repeat, bubbles: true, cancelable: true });
  return document.querySelector(selector)!.dispatchEvent(event);
}
const hold = (selector: string, key: string) => press(selector, key, true);

it.each(['Enter', ' '])('되풀이된 "%s"는 단추에 닿지 않고, 새로 누르면 닿는다', (key) => {
  expect(press('main', key)).toBe(true);
  expect(hold('#a', key)).toBe(false);
  expect(hold('#b', key)).toBe(false);
  expect(press('#a', key)).toBe(true);
  expect(hold('#a', key)).toBe(false);
  expect(hold('#box', key)).toBe(false);
});

it('본문에서 누르고 있는 키는 막지 않는다', () => {
  press('main', ' ');
  expect(hold('main', ' ')).toBe(true);
  expect(hold('main', 'Enter')).toBe(true);
  press('#a', 'ArrowRight');
  expect(hold('#a', 'ArrowRight')).toBe(true);
});

it('글자 칸에서는 Space를 이어 쓰고 Enter만 막는다', () => {
  press('#a', 'Enter');
  expect(hold('#text', 'Enter')).toBe(false);
  press('#text', ' ');
  expect(hold('#text', ' ')).toBe(true);
});

it('이어서 바뀌는 단추는 거기서 누르기 시작했을 때만 되풀이한다', () => {
  press('#more', 'Enter');
  expect(hold('#more', 'Enter')).toBe(true);
  // 초점이 옮겨 갔다가 돌아와도 처음부터 누르던 것이 아니다.
  expect(hold('#a', 'Enter')).toBe(false);
  expect(hold('#more', 'Enter')).toBe(false);
  press('main', 'Enter');
  expect(hold('#more', 'Enter')).toBe(false);
});
