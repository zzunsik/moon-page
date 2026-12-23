/**
 * 키 지도(docs/DESIGN.md 10장, KEY-02). 키를 듣는 곳, 단축키 목록(F1), 툴팁이 모두 여기를 읽는다. 키를 바꾸면
 * DESIGN.md의 표도 같은 PR에서 고친다. key-map.test.ts가 둘을 맞대 본다.
 */

type KeyEvent = Pick<
  KeyboardEvent,
  'key' | 'code' | 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey' | 'isComposing'
>;

interface Keys {
  /** 화면에 보이는 표기 그대로다. 조합은 "+"로 잇는다. */
  keys: readonly string[];
  /** 함께 듣지만 목록에는 적지 않는 키. */
  also?: readonly string[];
}

/** 구역마다 목록의 줄이고, 줄마다 한 줄에 함께 적는 동작이다. */
export const keyMap = {
  read: [
    { next: { keys: ['→', '↓', 'PgDn', 'Space'] } },
    { prev: { keys: ['←', '↑', 'PgUp', 'Shift+Space'] } },
    { mode: { keys: ['Ctrl+M'] } },
    { larger: { keys: ['Ctrl++'], also: ['Ctrl+='] }, smaller: { keys: ['Ctrl+-'] } },
    { default_size: { keys: ['Ctrl+0'] } },
  ],
  move: [
    { next_chapter: { keys: ['Ctrl+PgDn'] }, prev_chapter: { keys: ['Ctrl+PgUp'] } },
    { chapter_start: { keys: ['Home'] }, chapter_end: { keys: ['End'] } },
    { book_start: { keys: ['Ctrl+Home'] }, book_end: { keys: ['Ctrl+End'] } },
    { back: { keys: ['Alt+←'] } },
    { toc: { keys: ['Ctrl+T'] } },
  ],
  find: [
    { search: { keys: ['Ctrl+F'] } },
    { next_result: { keys: ['F3'] }, prev_result: { keys: ['Shift+F3'] } },
    { bookmark: { keys: ['Ctrl+B'] } },
    { bookmarks: { keys: ['Ctrl+Shift+B'] } },
  ],
  window: [
    { open_bar: { keys: ['Enter'] }, close: { keys: ['Esc'] } },
    { settings: { keys: ['Ctrl+,'] } },
    { open_files: { keys: ['Ctrl+O'] } },
    { library: { keys: ['Ctrl+W'] } },
    { fullscreen: { keys: ['F11'] } },
    { shortcuts: { keys: ['F1'] } },
  ],
  work: [{ volume_up: { keys: ['Alt+↑'] }, volume_down: { keys: ['Alt+↓'] } }],
} as const satisfies Record<string, readonly Record<string, Keys>[]>;

type KeysOfUnion<T> = T extends unknown ? keyof T : never;
export type Section = keyof typeof keyMap;
export type Action = KeysOfUnion<(typeof keyMap)[Section][number]>;

/** 목록에 보일 구역과 줄. */
export const sections = (Object.keys(keyMap) as Section[]).map((section) => ({
  section,
  rows: keyMap[section].map((row) =>
    (Object.entries(row) as [Action, Keys][]).map(([action, each]) => ({ action, ...each })),
  ),
}));

const actions = sections.flatMap(({ rows }) => rows.flat());

/** 조합을 키 이름으로 나눈다. "Ctrl++"의 마지막은 "+"다. */
export const keyNames = (combo: string): string[] => combo.split(/\+(?=.)/);

/** 툴팁과 문장에 한 줄로 적는 키. 여럿이면 첫째다. */
export const keyText = (action: Action): string =>
  actions.find((each) => each.action === action)!.keys[0];

/** 표기와 `KeyboardEvent.key`가 다른 것. */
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
/** 화면 읽기 프로그램에 알리는 키(`aria-keyshortcuts`). */
export const ariaKeys = (...of: Action[]): string =>
  of
    .map((action) =>
      keyNames(keyText(action))
        .map((name) => (name === 'Ctrl' ? 'Control' : (named[name] ?? name)))
        .join('+'),
    )
    .join(' ');

/** 숫자판에도 있는 키. NumLock을 끄면 같은 자리가 다른 키가 되므로 글자(`key`)를 본다. */
const signs = ['+', '-', '0', '='];
/** 자판의 자리(`KeyboardEvent.code`). 한글 입력 상태에서는 `key`가 한글이다. */
const codes: Record<string, string> = { ',': 'Comma', '-': 'Minus', '=': 'Equal', '0': 'Digit0' };

/** 이 키가 조합의 마지막 키인지. */
function isKey(event: KeyEvent, name: string): boolean {
  if (signs.includes(name) && event.key === name) return true;
  if (/^[A-Z]$/.test(name)) return event.code === `Key${name}`;
  if (codes[name]) return event.code === codes[name];
  return event.key === (named[name] ?? name);
}

function matches(event: KeyEvent, combo: string): boolean {
  const names = keyNames(combo);
  const name = names.pop()!;
  const held = [
    event.ctrlKey === names.includes('Ctrl'),
    event.altKey === names.includes('Alt'),
    // "+"는 자판에 따라 Shift와 함께 눌러야 나온다.
    name === '+' || event.shiftKey === names.includes('Shift'),
    !event.metaKey,
  ];
  return held.every(Boolean) && isKey(event, name);
}

/** 누른 키의 동작. 키 지도에 없거나 한글을 조합하는 중이면 `null`이다. */
export function actionOf(event: KeyEvent): Action | null {
  if (event.isComposing) return null;
  const found = actions.find(({ keys, also = [] }) =>
    [...keys, ...also].some((combo) => matches(event, combo)),
  );
  return found?.action ?? null;
}
