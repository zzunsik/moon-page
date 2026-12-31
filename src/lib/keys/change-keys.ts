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

/** 쓸 수 없는 키의 까닭. 문구는 `ko.ts`의 `change_keys.refused.<까닭>`이다. */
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

/** 동작마다 새 키. `null`은 기본 키다. */
export type Changes = Partial<Record<Action, readonly string[] | null>>;

export interface Change {
  /** 한 번에 저장할 값. */
  changes: Changes;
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
  const changes: Changes = { [action]: saved(action, keys) };
  let stuck: Change['stuck'] = null;
  for (const each of taken) {
    const left = keysOf(map, each.owner).filter((combo) => !keys.includes(combo));
    changes[each.owner] = saved(each.owner, left);
    if (left.length === 0 && essential.includes(each.owner)) stuck ??= each;
  }
  return { changes, taken, stuck };
}

/** 한 번에 하는 일. `remove`와 `add`가 함께 있으면 그 자리에서 바꾸는 것이다. */
export type Edit = 'default' | { remove?: string; add?: string };

function edited(keys: readonly string[], { remove, add }: Exclude<Edit, 'default'>) {
  const added = add === undefined || keys.includes(add) ? [] : [add];
  if (remove === undefined) return [...keys, ...added];
  return keys.flatMap((combo) => (combo === remove ? added : [combo]));
}

/** 지금 키에서 이 일을 하려면 할 일. */
export const changeBy = (map: KeyMap, action: Action, edit: Edit): Change =>
  changeOf(map, action, edit === 'default' ? null : edited(keysOf(map, action), edit));

/**
 * 사용자가 고른 일을 `map`에서 한다. 고른 뒤에 앞의 저장이 실패해 키가 달라졌을 수 있다(#268). 뺄 키가 없거나,
 * 옮기겠다고 답한 것(`agreed`) 말고 다른 동작의 키를 빼앗거나, 꼭 필요한 동작의 키가 비거나, 키가 여덟 개를
 * 넘으면 `null`이다.
 */
export function redo(
  map: KeyMap,
  action: Action,
  edit: Edit,
  agreed: Change['taken'],
): Changes | null {
  if (edit !== 'default') {
    const keys = keysOf(map, action);
    if (edit.remove !== undefined && !keys.includes(edit.remove)) return null;
    const next = edited(keys, edit);
    if (next.length > MAX_KEYS || (next.length === 0 && essential.includes(action))) return null;
  }
  const { changes, taken, stuck } = changeBy(map, action, edit);
  const asked = taken.every((each) =>
    agreed.some(({ combo, owner }) => combo === each.combo && owner === each.owner),
  );
  return stuck === null && asked ? changes : null;
}
