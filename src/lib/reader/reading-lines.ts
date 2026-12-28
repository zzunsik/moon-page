/**
 * NVDA가 탐색 모드에서 ↓ 한 번에 읽는 줄로 문단을 나눈다(#212). `Article.svelte`가 줄마다 접근성 트리에 따로
 * 나오게 하면, 읽는 줄이 바뀔 때마다 그 줄을 보이라는 스크롤이 온다.
 *
 * 규칙은 NVDA의 `VBufStorage_buffer_t::getLineOffsets`와 같다.
 * https://github.com/nvaccess/nvda/blob/release-2026.3.2/nvdaHelper/vbufBase/storage.cpp#L1066
 */

/** NVDA의 "한 줄의 최대 문자 수" 기본값. UTF-16으로 세고 줄바꿈 글자도 센다. 바꾼 값은 앱이 알 수 없다. */
export const LINE_CHARS = 100;

const characters = new Intl.Segmenter('ko', { granularity: 'grapheme' });

/** `at`이 한 글자로 보이는 것(이모지, 조합 문자)의 가운데면 그 글자의 처음. 거기서 나누면 글자가 깨진다. */
function characterStart(text: string, from: number, at: number): number {
  // `at`이 서로게이트 쌍의 앞이면 뒤까지 있어야 무슨 글자인지 안다.
  const start = from + characters.segment(text.slice(from, at + 2)).containing(at - from)!.index;
  if (start > from) return start;
  // 한 글자가 한 줄보다 길다. 그래도 서로게이트 쌍은 나누지 않는다.
  return /^[\uDC00-\uDFFF]/.test(text[at]) ? at - 1 : at;
}

/** 줄바꿈으로 끝나거나 끝까지 이어지는 `line`을 줄로 나눈다. */
function wrap(line: string): string[] {
  // 화면과 접근성 트리에는 이어진 빈칸이 하나만 나온다(`white-space: pre-line`). 줄의 앞뒤에서는 없어진다.
  const shown = new Uint8Array(line.length).fill(1);
  for (const { 0: blanks, index } of line.matchAll(/[ \t]+/g)) {
    const end = index + blanks.length;
    const edge = index === 0 || end === line.length || line[end] === '\n';
    shown.fill(0, edge ? index : index + 1, end);
  }

  const lines: string[] = [];
  let from = 0;
  let count = 0;
  /** 이 줄에서 마지막으로 시작한 낱말. */
  let word = 0;
  for (let at = 0; at < line.length; at += 1) {
    if (at > from && /\S/.test(line[at]) && /\s/.test(line[at - 1])) word = at;
    if (shown[at] && count === LINE_CHARS) {
      const cut = characterStart(line, from, word > from ? word : at);
      lines.push(line.slice(from, cut));
      from = cut;
      count = shown.subarray(from, at).reduce((sum, each) => sum + each, 0);
    }
    count += shown[at];
  }
  lines.push(line.slice(from));
  return lines;
}

/** `text`를 NVDA가 읽는 줄로 나눈다. 이으면 `text`다. */
export const readingLines = (text: string): string[] =>
  text.length <= LINE_CHARS && !text.includes('\n')
    ? [text]
    : (text.match(/[^\n]*\n|[^\n]+$/g) ?? [text]).flatMap(wrap);
