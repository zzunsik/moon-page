import { afterEach, expect, it, vi } from 'vitest';
import { LeftoverPress } from './press';

let screen = '서재';
const press = new LeftoverPress(() => screen);
const heard = vi.fn();
const types = ['mousedown', 'click', 'dblclick'] as const;
for (const type of types) {
  addEventListener(type, press.stop, { capture: true });
  document.addEventListener(type, () => heard(type));
}

afterEach(() => {
  screen = '서재';
  heard.mockClear();
});

/** 이어서 누른 `detail`번째 누름. 두 번째에는 dblclick도 온다. */
function click(detail: number) {
  for (const type of detail === 2 ? types : (['mousedown', 'click'] as const)) {
    document.body.dispatchEvent(new MouseEvent(type, { detail, bubbles: true, cancelable: true }));
  }
}

it('화면이 바뀐 뒤에 이어진 누름은 듣지 않고, 새로 누르면 듣는다', () => {
  click(1);
  click(2);
  expect(heard.mock.calls.flat()).toEqual(['mousedown', 'click', 'mousedown', 'click', 'dblclick']);
  heard.mockClear();

  screen = '읽기';
  click(3);
  click(4);
  expect(heard).not.toHaveBeenCalled();

  click(1);
  click(2);
  expect(heard).toHaveBeenCalledTimes(5);
});

it('키보드와 화면 읽기 프로그램의 누르기는 막지 않는다', () => {
  click(1);
  screen = '읽기';
  document.body.click();
  expect(heard.mock.calls.flat()).toEqual(['mousedown', 'click', 'click']);
});
