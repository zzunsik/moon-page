import {
  canUse,
  comboOf,
  essential,
  isEditing,
  sections,
  type Action,
  type KeyMap,
  type Sections,
} from './key-map';

/** 키를 바꿀 때의 판단(KEY-04, docs/DESIGN.md 8·10장). 저장하는 모양은 docs/architecture.md 6.3절에 있다. */

/** 쓸 수 없는 키의 까닭. 문구는 `ko.ts`의 `keys.refused.<까닭>`이다. */
export type Refusal = 'leave' | 'system' | 'ime' | 'edit' | 'single' | 'move' | 'enter' | 'other';

/** Windows나 화면 읽기 프로그램이 쓰는 키(`KeyboardEvent.key`). */
const system = new Set([
  ...['F10', 'PrintScreen', 'Insert', 'ContextMenu'],
  ...['CapsLock', 'NumLock', 'ScrollLock', 'Pause'],
]);

/** 누른 키를 이 동작에 쓸 수 없는 까닭. 쓸 수 있으면 `null`이다. */
export function refusalOf(event: KeyboardEvent, action: Action): Refusal | null {
  const combo = comboOf(event);
  if (combo !== null && canUse(combo, action)) return null;
  const { key, code, ctrlKey, altKey, metaKey } = event;
  if (key === 'Escape' || key === 'Tab') return 'leave';
  if (metaKey || system.has(key) || (altKey && (key === 'F4' || key === ' '))) return 'system';
  if ((ctrlKey && altKey) || /^(?:Hangul|Hanja|Junja)/.test(key) || /^Lang\d$/.test(code)) {
    return 'ime';
  }
  if (key === 'Enter') return 'enter';
  if (isEditing(combo)) return 'move';
  if (altKey) return 'other';
  if (key === 'Backspace' || key === 'Delete') return 'edit';
  // Ctrl+←와 Shift+End처럼 커서를 옮기거나 글을 고르는 키.
  if (/^(?:Arrow|Page|Home$|End$)/.test(key)) return 'edit';
  if (ctrlKey) return /^Key[ACVXYZ]$/.test(code) ? 'edit' : 'other';
  return key.length === 1 || key === 'Dead' ? 'single' : 'other';
}

/** 한 동작에 넣을 수 있는 키의 수. Rust가 받는 만큼이다(crates/moon-library/src/store/settings.rs). */
export const MAX_KEYS = 8;

const keysIn = (from: Sections, action: Action): readonly string[] =>
  from.flatMap(({ rows }) => rows.flat()).find((each) => each.action === action)!.keys;

/** 지금 이 동작을 하는 키. */
export const keysOf = (map: KeyMap, action: Action): readonly string[] =>
  keysIn(map.sections, action);

const isDefault = (action: Action, keys: readonly string[]) => {
  const original = keysIn(sections, action);
  return keys.length === original.length && keys.every((combo) => original.includes(combo));
};

/** 기본 키와 다른지. */
export const isChanged = (map: KeyMap, action: Action): boolean =>
  !isDefault(action, keysOf(map, action));

export interface Change {
  /** `keys.change`에 한 번에 넘길 값. */
  changes: Partial<Record<Action, readonly string[] | null>>;
  /** 다른 동작에서 옮겨 올 키. */
  taken: readonly { combo: string; owner: Action }[];
  /** `taken` 가운데 꼭 필요한 동작의 하나뿐인 키라 옮길 수 없는 것. */
  stuck: { combo: string; owner: Action } | null;
}

/** 이 동작의 키를 `wanted`로 바꾸려면 할 일. `null`은 기본 키다. */
export function changeOf(map: KeyMap, action: Action, wanted: readonly string[] | null): Change {
  const keys = wanted ?? keysIn(sections, action);
  const taken = keys.flatMap((combo) => {
    const owner = map.ownerOf(combo);
    return owner === null || owner === action ? [] : [{ combo, owner }];
  });
  // 기본 키와 같아지면 바꾼 것으로 남기지 않는다. 새 버전이 기본 키를 더하면 함께 받는다.
  const saved = (each: Action, next: readonly string[]) => (isDefault(each, next) ? null : next);
  const changes: Change['changes'] = { [action]: saved(action, keys) };
  let stuck: Change['stuck'] = null;
  for (const each of taken) {
    const left = keysOf(map, each.owner).filter((combo) => !keys.includes(combo));
    changes[each.owner] = saved(each.owner, left);
    if (left.length === 0 && essential.includes(each.owner)) stuck ??= each;
  }
  return { changes, taken, stuck };
}
