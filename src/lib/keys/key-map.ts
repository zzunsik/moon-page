/**
 * 기본 키 지도(docs/DESIGN.md 10장, KEY-02)와 사용자가 바꾼 키를 합치는 규칙(docs/architecture.md 6.3절).
 * 키를 듣는 곳, 단축키 목록(F1), 툴팁은 합친 것을 `keys.current`(state/keys.svelte.ts)에서 읽는다. 기본 키를
 * 바꾸면 DESIGN.md의 표도 같은 PR에서 고친다. key-map.test.ts가 둘을 맞대 본다.
 */

type KeyEvent = Pick<
  KeyboardEvent,
  'key' | 'code' | 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey' | 'isComposing'
>;

export interface Keys {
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

/**
 * 서재의 책 사이에서 듣는 키. 목록에만 보이고 바꿀 수 없다(docs/DESIGN.md 10장). 책에 초점이 있을 때만 듣고
 * 읽기 화면의 키와 겹쳐도 되므로 `keyMap`에 넣지 않는다. 줄마다 한 줄에 함께 적는 것이다.
 */
export const shelfKeys = [
  [{ name: 'move', keys: ['←', '→', '↑', '↓', 'Home', 'End'] }],
  [
    { name: 'open', keys: ['Enter'] },
    { name: 'info', keys: ['Alt+Enter'] },
    { name: 'leave', keys: ['Backspace'] },
  ],
] as const;

type KeysOfUnion<T> = T extends unknown ? keyof T : never;
export type Section = keyof typeof keyMap;
export type Action = KeysOfUnion<(typeof keyMap)[Section][number]>;

/** 한 동작의 키. */
export interface ActionKeys extends Keys {
  action: Action;
}
/** 구역마다 목록의 줄이고, 줄마다 한 줄에 함께 적는 동작이다. */
export type Sections = readonly {
  section: Section;
  rows: readonly (readonly ActionKeys[])[];
}[];

/** 목록에 보일 구역과 줄. 기본 키다. */
export const sections: Sections = (Object.keys(keyMap) as Section[]).map((section) => ({
  section,
  rows: keyMap[section].map((row) =>
    (Object.entries(row) as [Action, Keys][]).map(([action, each]) => ({ action, ...each })),
  ),
}));

/** 조합을 키 이름으로 나눈다. "Ctrl++"의 마지막은 "+"다. */
export const keyNames = (combo: string): string[] => combo.split(/\+(?=.)/);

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
const notations = Object.fromEntries(Object.entries(named).map(([name, key]) => [key, name]));

/**
 * 글자(`key`)로도 자판의 자리(`code`)로도 보는 키. 숫자판에도 있고, 자판에 따라 다른 자리에 있다. 한 키가 둘에
 * 맞으면 앞의 것이다. "+"는 자판에 따라 Shift와 함께 눌러야 나와 글자로만 본다.
 */
const signs = [
  ['+', null],
  ['=', 'Equal'],
  ['-', 'Minus'],
  ['0', 'Digit0'],
] as const;
/** 자판의 자리로만 보는 기호. 한글 입력 상태에서는 `key`가 한글이다. */
const marks: Record<string, string> = {
  Comma: ',',
  Period: '.',
  Slash: '/',
  Semicolon: ';',
  Quote: "'",
  BracketLeft: '[',
  BracketRight: ']',
};

/** 누른 키의 이름. 조합 키만 눌렀거나 표기가 없는 키면 `null`이다. */
function nameOf({ key, code }: KeyEvent): string | null {
  const sign = signs.find(([name, place]) => key === name || code === place);
  if (sign) return sign[0];
  const letter = /^(?:Key([A-Z])|Digit([1-9]))$/.exec(code);
  if (letter) return letter[1] ?? letter[2];
  // NumLock을 끈 숫자판은 같은 자리가 End 같은 다른 키가 되므로 글자를 본다.
  if (/^Numpad[1-9]$/.test(code) && /^[1-9]$/.test(key)) return key;
  if (Object.hasOwn(marks, code)) return marks[code];
  if (Object.hasOwn(notations, key)) return notations[key];
  return /^(?:F\d{1,2}|Home|End|Enter)$/.test(key) ? key : null;
}

/**
 * 누른 키를 키 지도의 표기로 적는다("Ctrl+Shift+B"). 한글을 조합하는 중이거나, Windows 키를 함께 눌렀거나, 적을
 * 이름이 없는 키면 `null`이다. 표기가 있다고 쓸 수 있는 키는 아니다(`canUse`).
 */
export function comboOf(event: KeyEvent): string | null {
  if (event.isComposing || event.metaKey) return null;
  const name = nameOf(event);
  if (name === null) return null;
  const held = [
    event.ctrlKey && 'Ctrl',
    event.altKey && 'Alt',
    // Shift를 눌러야 "+"가 나오는 자판과 숫자판의 "+"를 같은 키로 본다.
    event.shiftKey && name !== '+' && 'Shift',
  ];
  return [...held.filter(Boolean), name].join('+');
}

const combos = (prefixes: string[], names: string[]) =>
  prefixes.flatMap((prefix) => names.map((name) => prefix + name));
const arrows = ['→', '←', '↑', '↓'];
const pages = ['PgUp', 'PgDn'];
const ends = ['Home', 'End'];

/** 글자 칸이 커서를 옮기거나 빈칸을 넣는 데 쓰는 키. 단추와 목록도 이 키를 쓴다. */
const editing = new Set([
  ...[...arrows, ...pages, ...ends, 'Space'],
  ...['Shift+Space', 'Ctrl+Home', 'Ctrl+End'],
]);
/** 글자 칸이 글을 고치는 데 쓰는 키인지. 막으면 입력이 사라진다. */
export const isEditing = (combo: string | null): boolean => combo !== null && editing.has(combo);

/** 어느 동작에나 쓸 수 있는 키. */
const free = new Set([
  ...combos(
    ['Ctrl+', 'Ctrl+Shift+'],
    [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789,./;'[]-=", '↑', '↓', ...pages, 'Space'],
  ),
  'Ctrl++',
  ...combos(
    ['', 'Shift+', 'Ctrl+'],
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12].map((n) => `F${n}`),
  ),
  ...combos(['Alt+'], [...arrows, ...pages, ...ends]),
]);
// 글을 고치고 복사하는 키. Ctrl+Shift+=는 "Ctrl++"로 적는다.
for (const combo of [
  ...combos(['Ctrl+'], [...'ACXVYZ']),
  ...['Ctrl+Shift+V', 'Ctrl+Shift+Z', 'Ctrl+Shift+='],
]) {
  free.delete(combo);
}

/** 혼자 누르는 이동 키도 쓸 수 있는 동작. 쪽 넘김과 "이동" 구역이다. */
const moving: readonly Action[] = [
  ...(['next', 'prev'] as const),
  ...keyMap.move.flatMap((row) => Object.keys(row) as Action[]).filter((each) => each !== 'toc'),
];

/** 이 동작에 쓸 수 있는 키인지. "열린 것 닫기"의 키는 바꿀 수 없다. */
export function canUse(combo: string, action: Action): boolean {
  if (action === 'close') return false;
  if (free.has(combo)) return true;
  if (isEditing(combo)) return moving.includes(action);
  return combo === 'Enter' && action === 'open_bar';
}

/** 키가 없으면 키보드만으로 할 수 없는 동작. 마지막 키를 뺄 수 없다. */
export const essential: readonly Action[] = [
  'next',
  'prev',
  'open_bar',
  'volume_up',
  'volume_down',
];

/** 설정 `keys.custom`의 값. 바꾼 동작만 있고, 빈 목록은 키를 모두 뺀 것이다. */
export type CustomKeys = Readonly<Record<string, readonly string[]>>;

/** 지금 듣는 키. */
export interface KeyMap {
  sections: Sections;
  /** 누른 키의 동작. 키 지도에 없거나 한글을 조합하는 중이면 `null`이다. */
  actionOf: (event: KeyEvent) => Action | null;
  /** 이 키를 쓰고 있는 동작. */
  ownerOf: (combo: string) => Action | null;
  /** 툴팁과 문장에 한 줄로 적는 키. 여럿이면 첫째고, 키가 없으면 `null`이다. */
  keyText: (action: Action) => string | null;
  /** 화면 읽기 프로그램에 알리는 키(`aria-keyshortcuts`). 알릴 키가 없으면 `undefined`다. */
  ariaKeys: (...of: Action[]) => string | undefined;
}

/**
 * 기본 키에 사용자가 바꾼 키를 합친다. 한 키는 한 동작만 쓴다.
 *
 * 1. 바꾼 동작의 키를 먼저 둔다. 모르는 동작과 쓸 수 없는 키는 버리고, 그래서 남은 키가 없으면 기본 키로 둔다.
 * 2. 나머지 동작은 기본 키에서 이미 쓰인 것을 뺀다. 새 버전의 기본 키가 사용자가 고른 키를 빼앗지 않는다.
 * 3. 꼭 필요한 동작에 키가 하나도 없으면 기본 키를 가져간 동작에서 돌려받는다.
 */
export function mergeKeys(custom: CustomKeys, base: Sections = sections): KeyMap {
  const defaults = base.flatMap(({ rows }) => rows.flat());
  const chosen = new Map<Action, readonly string[]>();
  for (const { action } of defaults) {
    if (action === 'close' || !Object.hasOwn(custom, action)) continue;
    const usable = custom[action].filter((combo) => canUse(combo, action));
    const cleared = custom[action].length === 0 && !essential.includes(action);
    if (usable.length > 0 || cleared) chosen.set(action, usable);
  }

  let merged = assign(defaults, chosen);
  for (;;) {
    const lost = defaults.find(
      ({ action }) => essential.includes(action) && merged.get(action)!.keys.length === 0,
    );
    if (!lost) break;
    // 다른 동작이 고른 것에서 빼면 다음에는 기본 키가 모두 남으므로, 동작마다 한 번이면 끝난다.
    chosen.delete(lost.action);
    for (const [action, keys] of chosen) {
      const left = keys.filter((combo) => !lost.keys.includes(combo));
      if (left.length === keys.length) continue;
      if (left.length > 0) chosen.set(action, left);
      else chosen.delete(action);
    }
    merged = assign(defaults, chosen);
  }

  const owners = new Map(
    [...merged].flatMap(([action, { keys, also = [] }]) =>
      [...keys, ...also].map((combo) => [combo, action] as const),
    ),
  );
  const ownerOf = (combo: string) => owners.get(combo) ?? null;
  const keyText = (action: Action) => merged.get(action)?.keys[0] ?? null;
  return {
    sections: base.map(({ section, rows }) => ({
      section,
      rows: rows.map((row) => row.map(({ action }) => ({ action, ...merged.get(action)! }))),
    })),
    ownerOf,
    keyText,
    actionOf(event) {
      const combo = comboOf(event);
      return combo === null ? null : ownerOf(combo);
    },
    ariaKeys: (...of) =>
      of
        .map(keyText)
        .filter((combo) => combo !== null)
        .map(ariaKey)
        .join(' ') || undefined,
  };
}

/** 고른 키, 기본 키, 함께 듣는 키 순서로 나눠 준다. 먼저 쓰인 키는 다시 주지 않는다. */
function assign(
  defaults: readonly ActionKeys[],
  chosen: ReadonlyMap<Action, readonly string[]>,
): Map<Action, Keys> {
  const used = new Set<string>();
  const take = (combos: readonly string[]) =>
    combos.filter((combo) => !used.has(combo) && used.add(combo));
  const given = new Map<Action, readonly string[]>();
  for (const { action } of defaults) {
    const picked = chosen.get(action);
    if (!picked) continue;
    const keys = take(picked);
    // 앞의 동작이 다 가져갔으면 바꾸지 않은 것과 같다.
    if (keys.length > 0 || picked.length === 0) given.set(action, keys);
  }
  const changed = new Set(given.keys());
  for (const { action, keys } of defaults) if (!changed.has(action)) given.set(action, take(keys));

  return new Map(
    defaults.map(({ action, keys: original, also = [] }) => {
      const keys = given.get(action)!;
      // 짝이 되는 키를 뺐으면 목록에 없는 키가 몰래 남지 않게 한다.
      const extra =
        changed.has(action) && !keys.some((combo) => original.includes(combo)) ? [] : take(also);
      if (keys.length === 0) return [action, { keys: extra }];
      return [action, extra.length > 0 ? { keys, also: extra } : { keys }];
    }),
  );
}

/** 표기를 WAI-ARIA의 이름으로 바꾼다. 빈칸과 "+"는 구분자라 이름으로 적는다. */
function ariaKey(combo: string): string {
  const names: Record<string, string> = { ...named, Ctrl: 'Control', Space: 'Space', '+': 'Plus' };
  return keyNames(combo)
    .map((name) => names[name] ?? name)
    .join('+');
}

/** 기본 키. 화면에서는 바꾼 키가 든 `keys.current`(state/keys.svelte.ts)를 쓴다. */
export const { actionOf, keyText } = mergeKeys({});
