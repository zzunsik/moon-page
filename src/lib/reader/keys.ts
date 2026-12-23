import type { Move } from './chapters';
import type { Direction } from './layout';

type Key = Pick<KeyboardEvent, 'key' | 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey'>;

const turns: Record<string, Direction> = {
  ArrowRight: 'next',
  ArrowDown: 'next',
  PageDown: 'next',
  ArrowLeft: 'prev',
  ArrowUp: 'prev',
  PageUp: 'prev',
};

/** 쪽을 넘기는 키(docs/DESIGN.md 10장). 나머지 키 지도는 #41이 더한다. */
export function turnKey({ key, shiftKey, ctrlKey, altKey, metaKey }: Key): Direction | null {
  if (ctrlKey || altKey || metaKey) return null;
  if (key === ' ') return shiftKey ? 'prev' : 'next';
  return shiftKey ? null : (turns[key] ?? null);
}

export type Shortcut = 'mode' | 'library' | 'toc' | 'settings';

const shortcuts: Record<string, Shortcut> = {
  KeyM: 'mode',
  KeyW: 'library',
  KeyT: 'toc',
  Comma: 'settings',
};

/** 읽기 화면의 Ctrl 단축키. 한글 입력 상태에서도 되게 글자가 아니라 자판의 자리를 본다. */
export function shortcut(event: Key & Pick<KeyboardEvent, 'code'>): Shortcut | null {
  if (!event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) return null;
  return shortcuts[event.code] ?? null;
}

const moves: Record<string, Move> = {
  Home: 'chapter_start',
  End: 'chapter_end',
  'Ctrl+PageDown': 'next_chapter',
  'Ctrl+PageUp': 'prev_chapter',
  'Ctrl+Home': 'book_start',
  'Ctrl+End': 'book_end',
  'Alt+ArrowLeft': 'back',
};

/** 쪽보다 멀리 옮기는 키(docs/DESIGN.md 10장). */
export function moveKey({ key, shiftKey, ctrlKey, altKey, metaKey }: Key): Move | null {
  if (shiftKey || metaKey) return null;
  return moves[`${ctrlKey ? 'Ctrl+' : ''}${altKey ? 'Alt+' : ''}${key}`] ?? null;
}

/** 초점이 있는 부품이 스스로 쓰는 키면 넘기지 않는다. */
export function belongsToControl(target: EventTarget | null, key: string): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest('aside, dialog, input, select, textarea, [role="toolbar"]')) return true;
  return (key === ' ' || key === 'Enter') && target.closest('button, a') !== null;
}
