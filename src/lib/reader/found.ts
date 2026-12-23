import { createContext } from 'svelte';
import type { Segment } from '../ipc/types/Segment';
import type { SegmentAt } from '../ipc/types/SegmentAt';
import type { Place } from './places';

/** 고른 검색 결과. 읽기 화면이 넣고 조각의 글이 강조한다. */
export interface Found {
  at: SegmentAt;
  /** 찾은 글. 화면의 글과 같다. */
  text: string;
}

export const [getFound, setFound] = createContext<() => Found | null>();

/** 조각에서 강조할 곳. 없으면 `null`이다. */
export function foundIn(
  segment: Segment,
  { at, text }: Found,
): (Place & { length: number }) | null {
  const origin = at.segment.paragraphs[at.para];
  // 조각을 다르게 나눴을 수 있어 문단의 원본 위치로 찾는다.
  const para = segment.paragraphs.findIndex(({ b }) => b === origin.b);
  if (para >= 0) {
    const { t } = segment.paragraphs[para];
    return { para, ch: at.ch, length: Math.min(text.length, t.length - at.ch) };
  }
  // 아주 긴 문단은 조각이 나뉜다. 앞 조각에서 다 끝나지 않았으면 나머지가 다음 조각의 처음이다.
  const rest = text.slice(origin.t.length - at.ch).trimStart();
  if (segment.start !== at.segment.end || !segment.continued || !rest) return null;
  return { para: 0, ch: 0, length: rest.length };
}
