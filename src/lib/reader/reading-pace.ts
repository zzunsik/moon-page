import type { Segment } from '../ipc/types/Segment';
import { LINE_CHARS, readingLines } from './reading-lines';

/**
 * 한 줄에 이만큼(ms)보다 덜 걸리면 빠르게 읽는 것이다. 앱이 글을 바꾸면 그것을 일으킨 키에서 140ms쯤 뒤에
 * NVDA의 버퍼가 바뀐다. 이보다 넉넉히 길어야 다음 키와 겹치지 않는다(#214).
 */
const QUICK_MS = 250;
/** 한 줄에 이만큼(ms)도 안 걸렸으면 읽은 것이 아니라 제목이나 책의 끝으로 건너뛴 것이다. 누르고 있는 키는 33ms마다 온다. */
const JUMP_MS = 15;

/** 화면 읽기 프로그램으로 읽는 빠르기. 읽는 곳은 화면을 벗어날 때만 알 수 있어, 그 사이의 줄 수로 나눈다. */
export class ReadingPace {
  /** 마지막에 읽은 곳이 앞서 읽은 곳에서 읽어 온 것이 아니라 건너뛴 것인지. */
  jumped = false;
  #last: { start: number; para: number; line: number; at: number } | null = null;

  /**
   * `segments`의 `segment`에서 `para`번째 문단의 `line`번째 줄을 읽는다. 앞서 읽은 곳에서 빠르게 읽어 왔으면
   * 참이다. 처음이면 아직 모르므로 빠르다고 본다. 넓은 화면에서는 한 장을 다 읽고 넘어갈 때가 처음이기도 하다.
   * 건너뛰었거나, 앞서 읽은 곳이 `segments`에 없으면 거짓이다.
   */
  isQuick(
    segments: readonly Segment[],
    segment: Segment,
    { para, line = 0 }: { para: number; line?: number },
    now = performance.now(),
  ) {
    const last = this.#last;
    this.#last = { start: segment.start, para, line, at: now };
    this.jumped = false;
    if (!last) return true;
    const all = segments.flatMap(({ start, paragraphs }) =>
      paragraphs.map(({ t }, para) => ({ start, para, t })),
    );
    const [from, to] = [last, this.#last].map((place) =>
      all.findIndex((each) => each.start === place.start && each.para === place.para),
    );
    if (from < 0 || to < 0) return false;
    const between = all
      .slice(Math.min(from, to), Math.max(from, to))
      .reduce((sum, { t }) => sum + readingLines(t).length, 0);
    const lines = Math.abs((to < from ? -between : between) + line - last.line);
    const each = (now - last.at) / Math.max(1, lines);
    this.jumped = each < JUMP_MS;
    return each >= JUMP_MS && each < QUICK_MS;
  }
}

/** 읽는 곳이 적어도 이만큼(ms) 따라오지 않아야 멈춘 것으로 본다. */
export const PAUSE_MS = 3000;

/**
 * 화면에 읽을 줄이 `lines`개 보일 때, 읽는 곳이 이만큼(ms) 따라오지 않으면 멈췄거나 느려진 것이다. 읽는 곳은
 * 화면을 벗어날 때만 따라온다. 넓은 화면에는 많이 보여 빠르게 읽어도 몇 초씩 걸린다. 다 읽을 시간에 네 줄만큼
 * 여유를 둔다.
 */
export const pauseAfter = (lines: number) => Math.max(PAUSE_MS, (lines + 4) * QUICK_MS);

/** 빠르게 지나온 글을 남겨 두는 글자 수. 조각 상한(crates/moon-text/src/segment.rs)의 두 배다. */
export const KEEP_CHARS = 86_000;

/** 거슬러 읽는 동안 앞에 모으거나 뒤에 남기는 글자 수. 긴 장을 여럿 두면 메모리가 크게 는다. */
export const SPARE_CHARS = KEEP_CHARS / 4;

/** 스크롤 모드에서 앞의 글을 빼지 않고 미룰 수 있는 글자 수. 조각 상한의 네 배로, `MAX_SCROLL_SEGMENTS`개가 다 찼을 때와 같다. */
export const SCROLL_CHARS = 172_000;

export const charsIn = (segments: readonly Segment[]) =>
  segments.reduce(
    (sum, { paragraphs }) => paragraphs.reduce((sum, { t }) => sum + t.length, sum),
    0,
  );

/**
 * 지나온 `segments`에서 남길 것. `KEEP_CHARS`를 넘으면 모두 뺀다. 먼 것부터 넘는 만큼만 빼면 그 뒤로 장을 넘을
 * 때마다 앞의 글이 빠져, 남겨 두지 않은 것과 같아진다.
 */
export function withinLimit(segments: Segment[]): Segment[] {
  return charsIn(segments) > KEEP_CHARS ? [] : segments;
}

/** 거슬러 읽을 때 앞에 이만큼(줄)도 남지 않으면 더 붙인다. 누르고 있는 키로 2초쯤 읽는 양이다. */
export const FEW_LINES = 60;
/** 거슬러 읽을 때 한 번에 붙이는 양(줄). 장마다 붙이면 그때마다 NVDA의 키 처리와 겹칠 수 있다(#214). */
const MANY_LINES = 300;

/** 줄 수의 어림. 쪽을 넘길 때마다 세므로 `readingLines`로 나누지 않는다. 나누면 큰 장에서 메모리가 두 배가 된다. */
export const lineCount = ({ paragraphs }: Segment) =>
  paragraphs.reduce((sum, { t }) => sum + Math.max(1, Math.ceil(t.length / LINE_CHARS)), 0);

/**
 * `first`보다 앞의 조각을 거슬러 읽기에 넉넉할 만큼 받는다. `have`는 이미 앞에 있는 조각이다. 책의 처음에
 * 닿았으면 `start`가 참이다. 장이 길면 `SPARE_CHARS`에서도 그친다.
 */
export async function loadBefore(
  first: Segment,
  load: (from: number) => Promise<Segment | null>,
  have: readonly Segment[] = [],
): Promise<{ added: Segment[]; start: boolean }> {
  const added: Segment[] = [];
  let lines = have.reduce((sum, each) => sum + lineCount(each), 0);
  let chars = charsIn(have);
  while (lines < MANY_LINES && chars < SPARE_CHARS) {
    const segment = await load((added[0] ?? first).start);
    if (!segment) return { added, start: true };
    added.unshift(segment);
    lines += lineCount(segment);
    chars += charsIn([segment]);
  }
  return { added, start: false };
}
