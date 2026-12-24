import type { SeekTo } from '../ipc/types/SeekTo';
import type { TocItem } from '../ipc/types/TocItem';

/** 쪽보다 멀리 옮기는 일. `back`은 "원래 자리로"다. */
export type Move =
  | 'next_chapter'
  | 'prev_chapter'
  | 'chapter_start'
  | 'chapter_end'
  | 'book_start'
  | 'book_end'
  | 'back';

/** `byte`가 든 장의 번호. 첫 장보다 앞이면 `null`이다. 바이트 차례로 놓인 것이면 장이 아니어도 된다. */
export function chapterAt(items: readonly { byte: number }[], byte: number): number | null {
  let [low, high] = [0, items.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (items[middle].byte <= byte) low = middle + 1;
    else high = middle;
  }
  return low === 0 ? null : low - 1;
}

/** `byte`에서 `move`로 갈 곳. 그런 장이 없으면 `null`이다. */
export function destination(
  move: Exclude<Move, 'back'>,
  items: readonly TocItem[],
  byte: number,
): SeekTo | null {
  if (move === 'book_start') return 'start';
  if (move === 'book_end') return 'end';
  if (items.length === 0) return null;
  const chapter = chapterAt(items, byte);
  const at = chapter ?? -1;
  switch (move) {
    case 'next_chapter':
      return at + 1 < items.length ? { chapter: at + 1 } : null;
    case 'prev_chapter':
      return at > 0 ? { chapter: at - 1 } : null;
    case 'chapter_start':
      return chapter === null ? 'start' : { chapter };
    case 'chapter_end':
      return at + 1 < items.length ? { byte: items[at + 1].byte - 1 } : 'end';
  }
}
