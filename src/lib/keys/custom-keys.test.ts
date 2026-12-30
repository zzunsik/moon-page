// 사용자가 바꾼 키를 합치고 듣는 규칙(#227, docs/architecture.md 6.3절).
import { describe, expect, it } from 'vitest';
import {
  actionOf,
  canUse,
  comboOf,
  essential,
  isEditing,
  keyNames,
  mergeKeys,
  sections,
  type Action,
  type CustomKeys,
  type Sections,
} from './key-map';

const defaults = sections.flatMap(({ rows }) => rows.flat());
const actions = defaults.map(({ action }) => action);

const event = (key: string, code: string, init: KeyboardEventInit = {}) =>
  new KeyboardEvent('keydown', { key, code, ...init });
const ctrl = { ctrlKey: true };
const shift = { shiftKey: true };
const alt = { altKey: true };

/** 미국 자판의 키. 자리, 글자, Shift를 누른 글자. */
const keyboard: [string, string, string][] = [
  ...[...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((letter): [string, string, string] => [
    `Key${letter}`,
    letter.toLowerCase(),
    letter,
  ]),
  ...[...')!@#$%^&*('].map((sign, i): [string, string, string] => [`Digit${i}`, `${i}`, sign]),
  ['Comma', ',', '<'],
  ['Period', '.', '>'],
  ['Slash', '/', '?'],
  ['Semicolon', ';', ':'],
  ['Quote', "'", '"'],
  ['BracketLeft', '[', '{'],
  ['BracketRight', ']', '}'],
  ['Backslash', '\\', '|'],
  ['Backquote', '`', '~'],
  ['Minus', '-', '_'],
  ['Equal', '=', '+'],
  ['Space', ' ', ' '],
  ...[
    ...['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'],
    ...['Enter', 'Escape', 'Tab', 'Insert', 'Delete', 'Backspace', 'PrintScreen', 'CapsLock'],
    ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`),
  ].map((key): [string, string, string] => [key, key, key]),
];
const numpad: [string, string][] = [
  ...Array.from({ length: 10 }, (_, i): [string, string] => [`Numpad${i}`, `${i}`]),
  ...(['End', 'ArrowDown', 'PageDown', 'ArrowLeft', 'Clear', 'ArrowRight', 'Home'] as const).map(
    (key, i): [string, string] => [`Numpad${i + 1}`, key],
  ),
  ['Numpad0', 'Insert'],
  ['NumpadAdd', '+'],
  ['NumpadSubtract', '-'],
  ['NumpadMultiply', '*'],
  ['NumpadDivide', '/'],
  ['NumpadEnter', 'Enter'],
];
const held = [false, true].flatMap((ctrlKey) =>
  [false, true].flatMap((shiftKey) =>
    [false, true].map((altKey) => ({ ctrlKey, shiftKey, altKey })),
  ),
);

describe('기본 키는 옛 규칙과 똑같이 듣는다', () => {
  // #227 앞의 key-map.ts를 그대로 옮긴 것이다.
  const named: Record<string, string> = {
    '→': 'ArrowRight',
    '←': 'ArrowLeft',
    '↑': 'ArrowUp',
    '↓': 'ArrowDown',
    PgDn: 'PageDown',
    PgUp: 'PageUp',
    Space: ' ',
    Esc: 'Escape',
  };
  const signs = ['+', '-', '0', '='];
  const codes: Record<string, string> = { ',': 'Comma', '-': 'Minus', '=': 'Equal', '0': 'Digit0' };
  function isKey(event: KeyboardEvent, name: string): boolean {
    if (signs.includes(name) && event.key === name) return true;
    if (/^[A-Z]$/.test(name)) return event.code === `Key${name}`;
    if (codes[name]) return event.code === codes[name];
    return event.key === (named[name] ?? name);
  }
  function matches(event: KeyboardEvent, combo: string): boolean {
    const names = keyNames(combo);
    const name = names.pop()!;
    return (
      event.ctrlKey === names.includes('Ctrl') &&
      event.altKey === names.includes('Alt') &&
      (name === '+' || event.shiftKey === names.includes('Shift')) &&
      !event.metaKey &&
      isKey(event, name)
    );
  }
  function oldActionOf(event: KeyboardEvent): Action | null {
    if (event.isComposing) return null;
    const found = defaults.find(({ keys, also = [] }) =>
      [...keys, ...also].some((combo) => matches(event, combo)),
    );
    return found?.action ?? null;
  }
  const oldEditing: (Action | null)[] = [
    ...(['next', 'prev', 'chapter_start', 'chapter_end', 'book_start', 'book_end'] as const),
  ];

  /** 다른 자판에서 자리와 글자가 어긋나는 키. */
  const elsewhere: [string, string][] = [
    // 두벌식과 세벌식
    ...(['ㅠ', 'ㅜ', 'Process', 'Unidentified'] as const).flatMap((key) =>
      ['KeyB', 'KeyN', 'Digit0', 'Comma', 'Minus', 'Equal'].map((code): [string, string] => [
        code,
        key,
      ]),
    ),
    // AZERTY, QWERTZ, 드보락, 터키어, 스웨덴어, 베포
    ...(['à', '0'] as const).map((key): [string, string] => ['Digit0', key]),
    ...(['-', '6'] as const).map((key): [string, string] => ['Digit6', key]),
    ['Digit1', '+'],
    ['Digit0', '='],
    ['BracketRight', '+'],
    ['BracketRight', '='],
    ['BracketLeft', '/'],
    ['Quote', '-'],
    ['Slash', '-'],
    ['Slash', 'z'],
    ['Minus', '['],
    ['Minus', 'ß'],
    ['Minus', '='],
    ['Minus', '+'],
    ['Minus', '*'],
    ['Equal', ']'],
    ['Equal', '-'],
    ['Equal', '´'],
    ['KeyW', ','],
    ['KeyQ', "'"],
    ['KeyM', ','],
    ['Comma', ';'],
    // 자리를 알려 주지 않는 입력
    ...['ArrowRight', 'F1', 'Enter', ' ', 'b', '0', '+'].map((key): [string, string] => ['', key]),
  ];

  it('자판의 모든 키와 조합에서 동작이 같다', () => {
    const pressed: [string, string][] = [
      ...keyboard.flatMap(([code, plain, shifted]): [string, string][] => [
        [code, plain],
        [code, shifted],
      ]),
      ...numpad,
      ...elsewhere,
    ];
    const heard = new Set<Action>();
    for (const [code, key] of pressed) {
      for (const modifiers of held) {
        for (const more of [{}, { metaKey: true }, { isComposing: true }]) {
          const each = event(key, code, { ...modifiers, ...more });
          const label = JSON.stringify({ code, key, ...modifiers, ...more });
          const expected = oldActionOf(each);
          expect(actionOf(each), label).toBe(expected);
          if (expected === null) continue;
          heard.add(expected);
          expect(isEditing(comboOf(each)), label).toBe(oldEditing.includes(expected));
        }
      }
    }
    expect([...heard].sort(), '모든 동작을 한 번은 들었다').toEqual([...actions].sort());
  });

  it('바꾼 키가 없으면 목록도 같다', () => {
    expect(mergeKeys({}).sections).toEqual(sections);
  });
});

describe('누른 키의 표기', () => {
  /** 작업 계획의 "쓸 수 있는 키" 표. */
  const forAll = [
    ...['Ctrl+', 'Ctrl+Shift+'].flatMap((prefix) =>
      [...[..."BDEFGHIJKLMNOPQRSTUW0123456789,./;'[]-"], '↑', '↓', 'PgUp', 'PgDn', 'Space'].map(
        (name) => prefix + name,
      ),
    ),
    ...['Ctrl+Shift+A', 'Ctrl+Shift+C', 'Ctrl+Shift+X', 'Ctrl+Shift+Y', 'Ctrl+=', 'Ctrl++'],
    ...['', 'Shift+', 'Ctrl+'].flatMap((prefix) =>
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12].map((n) => `${prefix}F${n}`),
    ),
    ...['→', '←', '↑', '↓', 'PgUp', 'PgDn', 'Home', 'End'].map((name) => `Alt+${name}`),
  ];
  const forMoving = [
    ...['→', '←', '↑', '↓', 'PgUp', 'PgDn', 'Home', 'End', 'Space'],
    ...['Shift+Space', 'Ctrl+Home', 'Ctrl+End'],
  ];

  /** 미국 자판에서 나오는 표기 전부. */
  const pressed = keyboard.flatMap(([code, plain, shifted]) =>
    held.map((modifiers) => comboOf(event(modifiers.shiftKey ? shifted : plain, code, modifiers))),
  );
  const usable = (action: Action) =>
    pressed.filter((combo) => combo !== null && canUse(combo, action)).sort();

  it('쓸 수 있는 키는 모두 자판에서 한 가지로만 누를 수 있다', () => {
    expect(usable('bookmark')).toEqual([...forAll].sort());
    expect(usable('toc')).toEqual([...forAll].sort());
    expect(usable('open_bar')).toEqual([...forAll, 'Enter'].sort());
    for (const action of ['next', 'prev', 'chapter_end', 'book_start', 'back'] as const) {
      expect(usable(action), action).toEqual([...forAll, ...forMoving].sort());
    }
    expect(usable('close')).toEqual([]);
  });

  it('기본 키는 닫기만 빼고 모두 그 동작에 쓸 수 있다', () => {
    const refused = defaults.flatMap(({ action, keys, also = [] }) =>
      [...keys, ...also].filter((combo) => !canUse(combo, action)),
    );
    expect(refused).toEqual(['Esc']);
  });

  it('두벌식, 세벌식, 영문에서 같은 자리를 같은 표기로 적는다', () => {
    for (const key of ['d', 'D', 'ㅇ', 'ㅣ', 'Process']) {
      expect(comboOf(event(key, 'KeyD', ctrl)), key).toBe('Ctrl+D');
    }
    expect(comboOf(event('ㅇ', 'KeyD', { ...ctrl, isComposing: true }))).toBeNull();
    // AZERTY는 같은 자리의 글자가 다르다. 자리로 적는다.
    expect(comboOf(event('q', 'KeyA', { ...ctrl, ...shift }))).toBe('Ctrl+Shift+A');
    expect(comboOf(event('&', 'Digit1', ctrl))).toBe('Ctrl+1');
  });

  it('숫자판은 위쪽 자판과 같고, NumLock을 끄면 이동 키다', () => {
    expect(comboOf(event('1', 'Numpad1', ctrl))).toBe('Ctrl+1');
    expect(comboOf(event('0', 'Numpad0', ctrl))).toBe('Ctrl+0');
    expect(comboOf(event('-', 'NumpadSubtract', ctrl))).toBe('Ctrl+-');
    expect(comboOf(event('+', 'NumpadAdd', ctrl))).toBe('Ctrl++');
    expect(comboOf(event('+', 'Equal', { ...ctrl, ...shift }))).toBe('Ctrl++');
    expect(comboOf(event('End', 'Numpad1', ctrl))).toBe('Ctrl+End');
    expect(comboOf(event('ArrowDown', 'Numpad2'))).toBe('↓');
  });

  it('조합 키만 누르거나 Windows 키를 함께 누르면 표기가 없다', () => {
    for (const key of ['Control', 'Shift', 'Alt', 'Meta', 'HangulMode', 'HanjaMode', 'Dead']) {
      expect(comboOf(event(key, `${key}Left`)), key).toBeNull();
    }
    expect(comboOf(event('d', 'KeyD', { ...ctrl, metaKey: true }))).toBeNull();
    // AltGr은 Ctrl과 Alt를 함께 누른 것으로 온다.
    expect(canUse(comboOf(event('@', 'KeyQ', { ...ctrl, ...alt }))!, 'bookmark')).toBe(false);
  });
});

describe('바꾼 키를 합친다', () => {
  const keysOf = (custom: CustomKeys, base?: Sections) => {
    const all = mergeKeys(custom, base).sections.flatMap(({ rows }) => rows.flat());
    return Object.fromEntries(all.map(({ action, keys }) => [action, keys]));
  };
  const original = keysOf({});
  /** 기본 키와 달라진 동작만. */
  const changed = (custom: CustomKeys, base?: Sections) =>
    Object.fromEntries(
      Object.entries(keysOf(custom, base)).filter(
        ([action, keys]) => keys.join() !== original[action]?.join(),
      ),
    );

  it('바꾼 동작만 새 키로 듣고 옛 키는 듣지 않는다', () => {
    const map = mergeKeys({ bookmark: ['Ctrl+D'], next: ['→', 'F8'] });
    expect(map.actionOf(event('ㅇ', 'KeyD', ctrl))).toBe('bookmark');
    expect(map.actionOf(event('ㅠ', 'KeyB', ctrl))).toBeNull();
    expect(map.actionOf(event('F8', 'F8'))).toBe('next');
    expect(map.actionOf(event('ArrowRight', 'ArrowRight'))).toBe('next');
    expect(map.actionOf(event('PageDown', 'PageDown'))).toBeNull();
    expect(map.actionOf(event('F8', 'F8', { isComposing: true }))).toBeNull();
    expect(map.ownerOf('Ctrl+D')).toBe('bookmark');
    expect(map.ownerOf('Ctrl+B')).toBeNull();
    expect(map.keyText('bookmark')).toBe('Ctrl+D');
  });

  it('키를 모두 뺀 동작은 키가 없다', () => {
    const map = mergeKeys({ mode: [] });
    expect(changed({ mode: [] })).toEqual({ mode: [] });
    expect(map.keyText('mode')).toBeNull();
    expect(map.actionOf(event('m', 'KeyM', ctrl))).toBeNull();
  });

  it('모르는 동작과 쓸 수 없는 키만 버린다', () => {
    const custom = {
      from_the_future: ['F9'],
      toString: ['F7'],
      close: ['F6'],
      mode: ['Tab', 'A', 'F8', 'Shift+Ctrl+M', 'ctrl+m', ''],
      toc: ['→', 'Space'],
      bookmark: ['Enter', 'Ctrl+D'],
    };
    expect(changed(custom)).toEqual({ mode: ['F8'], bookmark: ['Ctrl+D'] });
    expect(mergeKeys(custom).ownerOf('F9')).toBeNull();
    expect(mergeKeys(custom).ownerOf('Esc')).toBe('close');
  });

  it('같은 키는 한 동작만 쓴다', () => {
    expect(changed({ toc: ['F8'], bookmark: ['F8', 'F9', 'F9'], mode: ['F9'] })).toEqual({
      mode: ['F9'],
      toc: ['F8'],
    });
    // 기본 키를 다른 동작이 가져갔다.
    expect(changed({ bookmark: ['Ctrl+T'] })).toEqual({ bookmark: ['Ctrl+T'], toc: [] });
    expect(changed({ bookmark: ['Ctrl+T'], toc: ['Ctrl+B'] })).toEqual({
      bookmark: ['Ctrl+T'],
      toc: ['Ctrl+B'],
    });
  });

  it('목록에 적지 않는 키는 짝이 되는 키가 있을 때만 함께 듣는다', () => {
    const owner = (custom: CustomKeys) => mergeKeys(custom).ownerOf('Ctrl+=');
    expect(owner({ larger: ['F8', 'Ctrl++'] })).toBe('larger');
    expect(owner({ larger: ['F8'] })).toBeNull();
    expect(owner({ larger: [] })).toBeNull();
    expect(owner({ mode: ['Ctrl+='] })).toBe('mode');
    // 목록에 보이던 키를 빼앗기면 남은 키를 보인다.
    expect(changed({ mode: ['Ctrl++'] })).toEqual({ mode: ['Ctrl++'], larger: ['Ctrl+='] });
  });

  it('꼭 필요한 동작에는 늘 키가 있다', () => {
    expect(changed({ next: [], open_bar: [] })).toEqual({});
    expect(changed({ next: ['Tab'], prev: ['A'] })).toEqual({});
    // 일부만 빼앗겼으면 남은 키로 듣는다.
    expect(changed({ next: [], bookmark: ['F8'], chapter_end: ['→'] })).toEqual({
      bookmark: ['F8'],
      chapter_end: ['→'],
      next: ['↓', 'PgDn', 'Space'],
    });
    // 하나도 남지 않으면 돌려받고, 빼앗긴 동작은 남은 키나 기본 키로 듣는다.
    expect(changed({ bookmark: ['Alt+↑', 'F8'], mode: ['Alt+↓'] })).toEqual({ bookmark: ['F8'] });
    // 돌려준 동작도 꼭 필요한 것이면 이어서 돌려받는다.
    expect(
      changed({ prev: ['Alt+↑'], chapter_start: ['←', '↑'], chapter_end: ['PgUp', 'Shift+Space'] }),
    ).toEqual({});
  });

  it('어떤 값을 넣어도 한 키는 한 동작의 것이고 꼭 필요한 동작에 키가 있다', () => {
    let seed = 227;
    const random = (count: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % count;
    };
    const pool = [...defaults.flatMap(({ keys }) => keys), 'F7', 'F8', 'Tab', 'A'];
    for (let round = 0; round < 2_000; round += 1) {
      const custom: Record<string, string[]> = {};
      for (let i = random(12); i > 0; i -= 1) {
        const keys = Array.from({ length: random(5) }, () => pool[random(pool.length)]);
        custom[actions[random(actions.length)]] = keys;
      }
      const map = mergeKeys(custom);
      const rows = map.sections.flatMap(({ rows }) => rows.flat());
      const all = rows.flatMap(({ keys, also = [] }) => [...keys, ...also]);
      const label = JSON.stringify(custom);
      expect(new Set(all).size, label).toBe(all.length);
      for (const action of essential) expect(map.keyText(action), label).not.toBeNull();
      for (const { action, keys } of rows) {
        for (const combo of keys) expect(map.ownerOf(combo), label).toBe(action);
      }
    }
  });

  it('새 버전이 더한 기본 키가 사용자의 키를 빼앗지 않는다', () => {
    // 앞으로 더할 동작 대신 목차에 새 기본 키를 준다.
    const newer = (keys: string[]): Sections =>
      sections.map(({ section, rows }) => ({
        section,
        rows: rows.map((row) =>
          row.map((each) => (each.action === 'toc' ? { ...each, keys } : each)),
        ),
      }));
    expect(changed({ bookmark: ['Ctrl+L'] }, newer(['Ctrl+L']))).toEqual({
      bookmark: ['Ctrl+L'],
      toc: [],
    });
    expect(changed({ bookmark: ['Ctrl+L'] }, newer(['Ctrl+L', 'F7']))).toEqual({
      bookmark: ['Ctrl+L'],
      toc: ['F7'],
    });
  });

  it('화면 읽기 프로그램에는 WAI-ARIA의 이름으로 알린다', () => {
    const { ariaKeys } = mergeKeys({
      volume_up: ['Ctrl+Shift+↑'],
      mode: ['Ctrl+Space'],
      back: ['Shift+Space'],
      toc: [],
    });
    expect(ariaKeys('volume_up', 'volume_down')).toBe('Control+Shift+ArrowUp Alt+ArrowDown');
    expect(ariaKeys('mode')).toBe('Control+Space');
    expect(ariaKeys('back', 'larger')).toBe('Shift+Space Control+Plus');
    expect(ariaKeys('toc')).toBeUndefined();
    expect(ariaKeys('toc', 'next_chapter', 'close')).toBe('Control+PageDown Escape');
  });
});
