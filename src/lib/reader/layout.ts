import type { Margin } from '../ipc/types/Margin';
import type { Settings } from '../ipc/types/Settings';

/** 본문 모양을 정하는 설정(docs/DESIGN.md 4.2절). */
export type Typo = Pick<
  Settings,
  | 'typo.font'
  | 'typo.size'
  | 'typo.line_height'
  | 'typo.paragraph_spacing'
  | 'typo.margin'
  | 'typo.max_line'
  | 'typo.align'
  | 'typo.indent'
>;

/** 저장된 설정을 읽지 못했을 때 쓴다. 저장한 적 없는 설정과 같은 모습이다. */
export const defaultTypo: Typo = {
  'typo.font': 'maru_buri',
  'typo.size': 19,
  'typo.line_height': 1.85,
  'typo.paragraph_spacing': 0,
  'typo.margin': 'normal',
  'typo.max_line': 38,
  'typo.align': 'justify',
  'typo.indent': true,
};

/** 본문 둘레의 여백(px). 아래에는 진행 정보 한 줄이 들어간다. */
export const margins: Record<Margin, { side: number; top: number; bottom: number }> = {
  narrow: { side: 24, top: 48, bottom: 60 },
  normal: { side: 48, top: 72, bottom: 76 },
  wide: { side: 96, top: 96, bottom: 100 },
};

/** 쪽과 쪽 사이. 옆 쪽의 글자가 비치지 않을 만큼이면 된다. */
export const PAGE_GAP = 48;

export interface Size {
  width: number;
  height: number;
}

/** 토스트를 창 아래 끝에서 띄우는 거리. */
export const TOAST_BOTTOM = 8;

/** 아래 여백에 토스트가 다 들어가지 않으면 본문이 비켜야 하는 높이. */
export function toastOverflow(toastHeight: number, typo: Typo): number {
  if (toastHeight === 0) return 0;
  const needed = TOAST_BOTTOM + toastHeight + 4;
  return Math.max(0, needed - margins[typo['typo.margin']].bottom);
}

/** 글이 놓이는 칸의 크기. 너비가 정수여야 쪽을 아무리 넘겨도 어긋나지 않는다. */
export function textBox(frame: Size, typo: Typo): Size {
  const { side, top, bottom } = margins[typo['typo.margin']];
  const line = typo['typo.max_line'] * typo['typo.size'];
  return {
    width: Math.max(1, Math.floor(Math.min(line, frame.width - 2 * side))),
    height: Math.max(1, Math.floor(frame.height - top - bottom)),
  };
}

/** 다단으로 나눈 조각의 쪽 수. `contentWidth`는 넘친 단까지의 너비다. */
export function pageCount(contentWidth: number, pageWidth: number): number {
  return Math.max(1, Math.round((contentWidth + PAGE_GAP) / (pageWidth + PAGE_GAP)));
}

/** 조각 왼쪽에서 `x`만큼 떨어진 글자가 있는 쪽. 글자는 쪽의 왼쪽 끝을 조금 넘을 수 있다. */
export function pageAt(x: number, pageWidth: number): number {
  return Math.max(0, Math.floor((x + PAGE_GAP / 2) / (pageWidth + PAGE_GAP)));
}

export type Direction = 'next' | 'prev';

/** 한 쪽 넘긴 뒤의 쪽 번호. 조각을 벗어나면 `null`이다. */
export function turn(page: number, count: number, direction: Direction): number | null {
  const to = direction === 'next' ? page + 1 : page - 1;
  return to >= 0 && to < count ? to : null;
}

/** 스크롤 모드에서 한 화면 넘기는 거리. 맨 아래 줄이 다음 화면의 맨 위에 다시 보인다. */
export function screenStep(viewHeight: number, lineHeight: number): number {
  return Math.max(lineHeight, (Math.floor(viewHeight / lineHeight) - 1) * lineHeight);
}

/** 스크롤 모드에서 끝이 화면 몇 개 안으로 오면 조각을 붙이는지(docs/architecture.md 4.3절). */
const NEAR_SCREENS = 2;
/** 스크롤 모드의 DOM에 두는 조각 수. 짧은 조각은 붙일 만큼 차지 않으면 더 둔다. */
export const MAX_SCROLL_SEGMENTS = 4;

export interface Scroll {
  /** 위로 지나간 높이. */
  top: number;
  /** 보이는 높이. */
  view: number;
  /** 조각마다의 높이. 위에서부터다. */
  heights: readonly number[];
}

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

/** 이어 붙일 쪽. */
export function nearEdges({ top, view, heights }: Scroll): Record<Direction, boolean> {
  const near = NEAR_SCREENS * view;
  return { prev: top < near, next: sum(heights) - view - top < near };
}

/**
 * 뺄 조각 수. 상한에 닿으면 화면에서 먼 끝부터 뺀다. 빼자마자 다시 붙여야 하는 조각은 두므로,
 * 짧은 장이 이어지면 상한을 넘을 수 있다.
 */
export function farSegments({ top, view, heights }: Scroll): Record<Direction, number> {
  const near = NEAR_SCREENS * view;
  const far = { prev: 0, next: 0 };
  let above = top;
  let below = sum(heights) - view - top;
  while (heights.length - far.prev - far.next >= MAX_SCROLL_SEGMENTS) {
    const first = heights[far.prev];
    const last = heights[heights.length - 1 - far.next];
    if (above >= below && above - first >= near) {
      above -= first;
      far.prev += 1;
    } else if (below - last >= near) {
      below -= last;
      far.next += 1;
    } else if (above - first >= near) {
      above -= first;
      far.prev += 1;
    } else {
      break;
    }
  }
  return far;
}
