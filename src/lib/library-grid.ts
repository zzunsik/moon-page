/**
 * 서재 격자의 줄 계산(docs/DESIGN.md 7.6절). 화면 근처의 줄만 그리려면(#132) 그리지 않은 줄이 차지할 자리도
 * 알아야 한다. 진행 선이나 "다시 찾기"가 있는 칸은 더 높아 줄마다 높이가 다르다.
 */

/** 격자에서 칸이 놓이는 곳. */
export interface Place {
  /** 몇 번째 칸인지. 1부터 센다. */
  position: number;
  /** 칸의 수. 그리지 않은 칸도 센다. */
  count: number;
  /** 화면에서 먼 줄의 칸은 흐름에서 빼고 이 자리(px)에 둔다. */
  at: { top: number; left: number } | null;
  /** Tab으로 격자에 들어오면 멈추는 칸인지. 하나뿐이다. */
  stop: boolean;
}

/** 표지의 높이(148px의 7/5). 칸을 하나도 재지 않았을 때만 쓴다. */
const COVER = 207;

/** 칸의 높이. 그린 적이 있는 칸은 잰 값을, 없는 칸은 모양이 같은 칸의 값을 준다. */
export class CellHeights {
  #known = new Map<string, { shape: string; height: number }>();
  #typical = new Map<string, number>();

  of(key: string, shape: string): number {
    const own = this.#known.get(key);
    if (own?.shape === shape) return own.height;
    const [any = COVER] = this.#typical.values();
    return this.#typical.get(shape) ?? any;
  }

  /** 잰 높이를 적는다. 알던 값과 다르면 참이다. */
  note(key: string, shape: string, height: number): boolean {
    const own = this.#known.get(key);
    if (own?.shape === shape && own.height === height) return false;
    this.#known.set(key, { shape, height });
    // 처음 잰 값을 계속 쓴다. 잴 때마다 바꾸면 스크롤하는 동안 문서의 길이가 흔들린다.
    if (!this.#typical.has(shape)) this.#typical.set(shape, height);
    return true;
  }

  clear(): void {
    this.#known.clear();
    this.#typical.clear();
  }
}

/** 줄마다 위쪽 끝의 자리(px). 맨 뒤에 마지막 줄의 다음 줄이 올 자리를 더한다. */
export function rowTops(heights: readonly number[], columns: number, gap: number): number[] {
  const tops = [0];
  for (let i = 0; i < heights.length; i += columns) {
    tops.push(tops[tops.length - 1] + Math.max(...heights.slice(i, i + columns)) + gap);
  }
  return tops;
}

/** `from`과 `to`(px) 사이에 걸친 첫 줄과, 걸친 마지막 줄의 다음 줄. 걸친 줄이 없으면 가까운 끝의 한 줄이다. */
export function rowsBetween(tops: readonly number[], from: number, to: number): [number, number] {
  const count = tops.length - 1;
  if (count === 0) return [0, 0];
  let first = 0;
  while (first < count - 1 && tops[first + 1] <= from) first += 1;
  let end = first + 1;
  while (end < count && tops[end] < to) end += 1;
  return [first, end];
}

/** `rows`에 든 칸의 번호를 차례대로 준다. 없는 줄은 뺀다. */
export function cellsOf(rows: Iterable<number>, columns: number, count: number): number[] {
  return [...new Set(rows)]
    .sort((a, b) => a - b)
    .flatMap((row) => Array.from({ length: columns }, (_, column) => row * columns + column))
    .filter((cell) => cell >= 0 && cell < count);
}

type Key = Pick<KeyboardEvent, 'key' | 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey'>;

/**
 * `cell`번째 칸(0부터)에 있을 때 키로 옮겨 갈 칸. 끝에서는 제자리고, 옮기는 키가 아니면 `null`이다.
 * 마지막 줄이 짧아 바로 아래에 칸이 없으면 마지막 칸으로 간다.
 */
export function cellKey(event: Key, cell: number, columns: number, count: number): number | null {
  if (event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return null;
  const last = count - 1;
  const rowOf = (index: number) => Math.floor(index / columns);
  switch (event.key) {
    case 'ArrowLeft':
      return Math.max(0, cell - 1);
    case 'ArrowRight':
      return Math.min(last, cell + 1);
    case 'ArrowUp':
      return cell < columns ? cell : cell - columns;
    case 'ArrowDown':
      return rowOf(cell) === rowOf(last) ? cell : Math.min(last, cell + columns);
    case 'Home':
      return 0;
    case 'End':
      return last;
    default:
      return null;
  }
}
