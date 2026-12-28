import type { Segment } from '../ipc/types/Segment';

/** NVDA가 한 줄로 읽는 글자 수의 기본값. 이보다 긴 문단은 키를 여러 번 눌러야 지나간다. */
const LINE_CHARS = 100;
/**
 * 한 줄에 이만큼(ms)보다 덜 걸리면 빠르게 읽는 것이다. 앱이 글을 바꾸면 그것을 일으킨 키에서 140ms쯤 뒤에
 * NVDA의 버퍼가 바뀐다. 이보다 넉넉히 길어야 다음 키와 겹치지 않는다(#214).
 */
const QUICK_MS = 250;
/** 한 줄에 이만큼(ms)도 안 걸렸으면 읽은 것이 아니라 제목이나 책의 끝으로 건너뛴 것이다. 누르고 있는 키는 33ms마다 온다. */
const JUMP_MS = 15;

const linesOf = (text: string) =>
  text
    .split('\n')
    .reduce((lines, { length }) => lines + Math.max(1, Math.ceil(length / LINE_CHARS)), 0);

/** 화면 읽기 프로그램으로 읽는 빠르기. 읽는 곳은 화면을 벗어날 때만 알 수 있어, 그 사이의 줄 수로 나눈다. */
export class ReadingPace {
  #last: { start: number; para: number; at: number } | null = null;

  /**
   * `segments`의 `segment`에서 `para`번째 문단을 읽는다. 앞서 읽은 곳에서 빠르게 읽어 왔으면 참이다. 처음이면
   * 아직 모르므로 빠르다고 본다. 넓은 화면에서는 한 장을 다 읽고 넘어갈 때가 처음이기도 하다. 건너뛰었거나, 앞서
   * 읽은 곳이 `segments`에 없으면 거짓이다.
   */
  isQuick(segments: readonly Segment[], segment: Segment, para: number, now = performance.now()) {
    const last = this.#last;
    this.#last = { start: segment.start, para, at: now };
    if (!last) return true;
    const all = segments.flatMap(({ start, paragraphs }) =>
      paragraphs.map(({ t }, para) => ({ start, para, t })),
    );
    const [from, to] = [last, this.#last]
      .map((place) =>
        all.findIndex((each) => each.start === place.start && each.para === place.para),
      )
      .sort((a, b) => a - b);
    if (from < 0) return false;
    const lines = all.slice(from, to).reduce((sum, { t }) => sum + linesOf(t), 0);
    const each = (now - last.at) / Math.max(1, lines);
    return each >= JUMP_MS && each < QUICK_MS;
  }
}

/** 읽는 곳이 적어도 이만큼(ms) 따라오지 않아야 멈춘 것으로 본다. */
const PAUSE_MS = 3000;

/**
 * 화면에 `texts`가 보일 때, 읽는 곳이 이만큼(ms) 따라오지 않으면 멈췄거나 느려진 것이다. 읽는 곳은 화면을 벗어날
 * 때만 따라온다. 넓은 화면에는 많이 보여 빠르게 읽어도 몇 초씩 걸린다. 다 읽을 시간에 네 줄만큼 여유를 둔다.
 */
export const pauseAfter = (texts: string[]) =>
  Math.max(PAUSE_MS, (texts.reduce((sum, text) => sum + linesOf(text), 0) + 4) * QUICK_MS);

/** 빠르게 지나온 글을 남겨 두는 글자 수. 조각 상한(crates/moon-text/src/segment.rs)의 두 배다. */
export const KEEP_CHARS = 86_000;

/**
 * 지나온 `segments`에서 남길 것. `KEEP_CHARS`를 넘으면 모두 뺀다. 먼 것부터 넘는 만큼만 빼면 그 뒤로 장을 넘을
 * 때마다 앞의 글이 빠져, 남겨 두지 않은 것과 같아진다.
 */
export function withinLimit(segments: Segment[]): Segment[] {
  const chars = segments
    .flatMap(({ paragraphs }) => paragraphs)
    .reduce((sum, { t }) => sum + t.length, 0);
  return chars > KEEP_CHARS ? [] : segments;
}
