import { comboOf, isEditing, type Action } from '../keys/key-map';
import { keys } from '../state/keys.svelte';
import type { Move } from './chapters';
import type { Direction } from './layout';

type Key = Pick<KeyboardEvent, 'key' | 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey'>;

/** `names`에 있는 동작이면 그 이름을 준다. */
const among =
  <T extends Action>(names: readonly T[]) =>
  (event: KeyboardEvent): T | null => {
    const action = keys.current.actionOf(event);
    return names.find((name) => name === action) ?? null;
  };

/** 쪽을 넘기는 키. */
export const turnKey: (event: KeyboardEvent) => Direction | null = among(['next', 'prev']);

/** 읽기 화면의 Ctrl 단축키. */
export const shortcut = among([
  'mode',
  'library',
  'toc',
  'settings',
  'search',
  'bookmark',
  'bookmarks',
  'larger',
  'smaller',
  'default_size',
]);

/** 쪽보다 멀리 옮기는 키. */
export const moveKey: (event: KeyboardEvent) => Move | null = among([
  'next_chapter',
  'prev_chapter',
  'chapter_start',
  'chapter_end',
  'book_start',
  'book_end',
  'back',
]);

/** 다음이나 앞의 검색 결과로 가는 키. */
export function resultKey(event: KeyboardEvent): Direction | null {
  const action = keys.current.actionOf(event);
  if (action === 'next_result') return 'next';
  return action === 'prev_result' ? 'prev' : null;
}

/** PgUp·PgDn이 목록에서 한 번에 옮기는 줄 수. */
const ROWS = 10;

/** 서랍의 목록에서 `row`번째 줄에 있을 때 키로 옮겨 갈 줄. 옮기는 키가 아니면 `null`이다. */
export function rowKey(event: Key, row: number, count: number): number | null {
  if (event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return null;
  const to = {
    ArrowUp: row - 1,
    ArrowDown: row + 1,
    PageUp: row - ROWS,
    PageDown: row + ROWS,
    Home: 0,
    End: count - 1,
  }[event.key];
  return to === undefined ? null : Math.max(0, Math.min(count - 1, to));
}

/** 초점이 있는 부품이 스스로 쓰는 키면 넘기지 않는다. */
export function belongsToControl(target: EventTarget | null, key: string): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest('aside, dialog, input, select, textarea, [role="toolbar"]')) return true;
  return (key === ' ' || key === 'Enter') && target.closest('button, a') !== null;
}

/** Ctrl·Alt 조합과 F 키인지. 부품이 스스로 쓰는 키가 아니라 초점이 단추나 패널에 있어도 듣는다. */
const worksAnywhere = ({ key, ctrlKey, altKey }: KeyboardEvent) =>
  ctrlKey || altKey || /^F\d+$/.test(key);

/** 읽기 화면보다 초점이 있는 부품이 먼저 쓰는 키인지. */
export const yieldsToControl = (target: EventTarget | null, event: KeyboardEvent): boolean =>
  !worksAnywhere(event) && belongsToControl(target, event.key);

/** 부품이 쓰는 키와 겹쳐도 읽기 화면이 먼저 듣는 키인지. 작품의 파일을 옮기는 키는 읽기 화면의 것이 아니다. */
export function winsOverControl(event: KeyboardEvent): boolean {
  const action = keys.current.actionOf(event);
  const reads = action !== null && action !== 'volume_up' && action !== 'volume_down';
  return reads && worksAnywhere(event);
}

/** 글자 칸에서 글을 고치는 데 쓰는 키인지. Ctrl+Home과 Ctrl+End도 커서를 칸의 처음과 끝으로 옮긴다. */
export function editsText(target: EventTarget | null, event: KeyboardEvent): boolean {
  const typing = 'input:is([type="text"], [type="search"], :not([type])), textarea';
  return target instanceof Element && target.matches(typing) && isEditing(comboOf(event));
}
