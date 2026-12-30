import { describe, expect, it } from 'vitest';
import { changeOf, isChanged, keysOf, refusalOf } from './change-keys';
import { canUse, comboOf, essential, mergeKeys, sections, type CustomKeys } from './key-map';

const actions = sections.flatMap(({ rows }) => rows.flat().map(({ action }) => action));
const press = (key: string, code = key, held = '') =>
  new KeyboardEvent('keydown', {
    key,
    code,
    ctrlKey: held.includes('Ctrl'),
    altKey: held.includes('Alt'),
    shiftKey: held.includes('Shift'),
    metaKey: held.includes('Win'),
  });
/** `keys.change`처럼 바꾼 값을 얹는다. */
const applied = (custom: CustomKeys, changes: ReturnType<typeof changeOf>['changes']) => {
  const next: Record<string, readonly string[]> = { ...custom };
  for (const [action, keys] of Object.entries(changes)) {
    if (keys === null) delete next[action];
    else next[action] = keys;
  }
  return next;
};

describe('쓸 수 없는 키의 까닭', () => {
  it.each([
    ['Escape', 'Escape', 'Shift', 'leave'],
    ['Tab', 'Tab', 'Ctrl', 'leave'],
    ['Meta', 'MetaLeft', 'Win', 'system'],
    ['d', 'KeyD', 'Win', 'system'],
    ['F4', 'F4', 'Alt', 'system'],
    [' ', 'Space', 'Alt', 'system'],
    ['F10', 'F10', '', 'system'],
    ['F10', 'F10', 'Shift', 'system'],
    ['PrintScreen', 'PrintScreen', '', 'system'],
    ['CapsLock', 'CapsLock', '', 'system'],
    ['Insert', 'Insert', 'Shift', 'system'],
    ['HangulMode', 'Lang1', '', 'ime'],
    ['HanjaMode', 'Lang2', '', 'ime'],
    ['ㅏ', 'KeyK', 'Ctrl+Alt', 'ime'],
    ['F8', 'F8', 'Ctrl+Alt', 'ime'],
    ['ㅁ', 'KeyA', 'Ctrl', 'edit'],
    ['c', 'KeyC', 'Ctrl', 'edit'],
    ['V', 'KeyV', 'Ctrl+Shift', 'edit'],
    ['Z', 'KeyZ', 'Ctrl+Shift', 'edit'],
    ['ArrowLeft', 'ArrowLeft', 'Ctrl', 'edit'],
    ['ArrowDown', 'ArrowDown', 'Shift', 'edit'],
    ['End', 'End', 'Shift', 'edit'],
    ['Backspace', 'Backspace', '', 'edit'],
    ['a', 'KeyA', '', 'single'],
    ['ㅁ', 'KeyA', '', 'single'],
    ['!', 'Digit1', 'Shift', 'single'],
    [',', 'Comma', '', 'single'],
    ['ArrowRight', 'ArrowRight', '', 'move'],
    [' ', 'Space', '', 'move'],
    ['Home', 'Home', 'Ctrl', 'move'],
    ['Enter', 'Enter', '', 'enter'],
    ['Enter', 'NumpadEnter', 'Ctrl', 'enter'],
    ['k', 'KeyK', 'Alt', 'other'],
    ['F13', 'F13', '', 'other'],
    ['\\', 'Backslash', 'Ctrl', 'other'],
  ])('%s(%s) %s → %s', (key, code, held, reason) => {
    expect(refusalOf(press(key, code, held), 'toc')).toBe(reason);
  });

  it('쓸 수 있는 키에는 까닭이 없고, 동작에 따라 다르다', () => {
    expect(refusalOf(press('ㅇ', 'KeyD', 'Ctrl'), 'bookmark')).toBeNull();
    expect(refusalOf(press('F8'), 'toc')).toBeNull();
    expect(refusalOf(press('ArrowRight'), 'next')).toBeNull();
    expect(refusalOf(press('Enter'), 'open_bar')).toBeNull();
    expect(refusalOf(press('Enter'), 'next')).toBe('enter');
    expect(refusalOf(press('ArrowRight'), 'volume_up')).toBe('move');
  });
});

describe('바꾸면 할 일', () => {
  it('아무도 쓰지 않는 키면 그 동작만 바꾼다', () => {
    const change = changeOf(mergeKeys({}), 'bookmark', ['Ctrl+D']);
    expect(change).toEqual({ changes: { bookmark: ['Ctrl+D'] }, taken: [], stuck: null });
  });

  it('다른 동작이 쓰는 키면 그 동작에서 빼는 것까지 한 번에 바꾼다', () => {
    expect(changeOf(mergeKeys({}), 'bookmark', ['Ctrl+T'])).toEqual({
      changes: { bookmark: ['Ctrl+T'], toc: [] },
      taken: [{ combo: 'Ctrl+T', owner: 'toc' }],
      stuck: null,
    });
    // 목록에 적지 않는 Ctrl+=를 가져가도 Ctrl++는 기본 키 그대로다.
    expect(changeOf(mergeKeys({}), 'bookmark', ['Ctrl+=']).changes).toEqual({
      bookmark: ['Ctrl+='],
      larger: null,
    });
  });

  it('꼭 필요한 동작의 하나뿐인 키는 옮길 수 없다', () => {
    const only = mergeKeys({ next: ['F8'] });
    expect(changeOf(only, 'toc', ['F8']).stuck).toEqual({ combo: 'F8', owner: 'next' });
    const two = mergeKeys({ next: ['F8', 'F7'] });
    expect(changeOf(two, 'toc', ['F8']).stuck).toBeNull();
    // 둘을 한꺼번에 가져가도 마찬가지다.
    expect(changeOf(two, 'toc', ['F8', 'F7']).stuck).toEqual({ combo: 'F8', owner: 'next' });
  });

  it('기본 키로 되돌릴 때도 그 키를 쓰는 동작을 알린다', () => {
    const map = mergeKeys({ bookmark: ['Ctrl+D'], bookmarks: ['Ctrl+B'] });
    expect(changeOf(map, 'bookmark', null)).toEqual({
      changes: { bookmark: null, bookmarks: [] },
      taken: [{ combo: 'Ctrl+B', owner: 'bookmarks' }],
      stuck: null,
    });
  });

  it('차례만 다른 기본 키는 기본값으로 저장한다', () => {
    const map = mergeKeys({ next: ['↓', 'PgDn', 'Space'] });
    expect(isChanged(map, 'next')).toBe(true);
    const { changes } = changeOf(map, 'next', ['↓', 'PgDn', 'Space', '→']);
    expect(changes).toEqual({ next: null });
    expect(isChanged(mergeKeys({}), 'next')).toBe(false);
  });

  it('아무렇게나 이어 바꿔도 고른 키가 그대로 듣고, 한 키는 한 동작만 쓴다', () => {
    const letters = [...'BDTFGHM'].map((letter) => `Ctrl+${letter}`);
    const pool = [...letters, 'F8', 'F3', 'Shift+F3', '→', 'Space', 'PgUp', 'Alt+↑', 'Ctrl+='];
    let seed = 7;
    const random = (below: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return Math.floor((seed / 2_147_483_648) * below);
    };
    let custom: CustomKeys = {};
    let moved = 0;
    for (let i = 0; i < 3_000; i += 1) {
      const map = mergeKeys(custom);
      const action = actions[random(actions.length)];
      if (action === 'close') continue;
      const keys = keysOf(map, action);
      const combo = pool[random(pool.length)];
      const wanted = [
        null,
        keys.filter((_, at) => at !== 0),
        canUse(combo, action) && !keys.includes(combo) ? [...keys, combo] : keys,
      ][random(3)];
      if (wanted?.length === 0 && essential.includes(action)) continue;
      const { changes, taken, stuck } = changeOf(map, action, wanted);
      if (stuck) continue;
      moved += taken.length;
      custom = applied(custom, changes);
      const next = mergeKeys(custom);
      const expected = wanted ?? keysOf(mergeKeys({}), action);
      expect([...keysOf(next, action)].sort()).toEqual([...expected].sort());
      const all = actions.flatMap((each) => keysOf(next, each));
      expect(new Set(all).size).toBe(all.length);
      for (const each of essential) expect(keysOf(next, each)).not.toEqual([]);
      // 건드리지 않은 동작에서 키가 사라지지 않는다.
      for (const each of actions) {
        if (each in changes) continue;
        const kept = keysOf(next, each);
        expect(keysOf(map, each).filter((one) => !kept.includes(one))).toEqual([]);
      }
    }
    expect(moved).toBeGreaterThan(100);
  });
});

it('까닭이 없는 키는 모두 저장할 수 있는 표기다', () => {
  for (const held of ['', 'Ctrl', 'Shift', 'Alt', 'Ctrl+Shift', 'Ctrl+Alt', 'Alt+Shift']) {
    for (const [key, code] of [
      ['a', 'KeyA'],
      ['1', 'Digit1'],
      [';', 'Semicolon'],
      ['F9', 'F9'],
      ['F10', 'F10'],
      ['PageUp', 'PageUp'],
      ['Dead', 'Quote'],
      ['Unidentified', ''],
    ]) {
      const event = press(key, code, held);
      const combo = comboOf(event);
      const usable = combo !== null && canUse(combo, 'mode');
      expect(refusalOf(event, 'mode') === null, `${held} ${key}`).toBe(usable);
    }
  }
});
