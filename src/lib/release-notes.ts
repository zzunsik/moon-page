// CHANGELOG.md를 화면에 그릴 구조로 읽는다(APP-06). 그 파일에 쓰는 모양만 안다.

/** 한 줄 안에서 모양이 같은 글. */
export interface Span {
  text: string;
  style?: 'strong' | 'code';
}

export type Block =
  | { type: 'heading'; spans: Span[] }
  | { type: 'paragraph'; spans: Span[] }
  | { type: 'list'; items: Span[][] };

/** 버전 하나의 새로워진 점. */
export interface Release {
  version: string;
  /** `2026-12-30` 모양. 적혀 있지 않으면 `null`이다. */
  date: string | null;
  blocks: Block[];
}

const RELEASE = /^## +(\d\S*)(?: +- +(\S+))? *$/;
const HEADING = /^#{3,6} +(.+?) *$/;
const ITEM = /^ *- +(.*)$/;
/** 차례로 이스케이프한 기호, 코드, 굵은 글씨, 링크. */
const MARK = /\\([!-/:-@[-`{-~])|`([^`]+)`|\*\*(.+?)\*\*|\[((?:[^[\]]|\[[^[\]]*\])*)\]\([^)]*\)/g;

/** 적힌 차례대로 버전을 읽는다. 첫 버전보다 앞의 글은 뺀다. */
export function parseChangelog(source: string): Release[] {
  const releases: Release[] = [];
  let blocks: Block[] | undefined;
  /** 이어지는 줄을 붙일 문단이나 항목의 줄들. */
  let lines: string[] = [];
  let finish = () => {};
  const end = () => {
    finish();
    finish = () => {};
    lines = [];
  };
  const begin = (first: string, done: (spans: Span[]) => void) => {
    end();
    lines = [first];
    finish = () => done(parseSpans(lines.join(' ')));
  };

  for (const line of source.split(/\r?\n/)) {
    const release = RELEASE.exec(line);
    if (release) {
      end();
      blocks = [];
      releases.push({ version: release[1], date: release[2] ?? null, blocks });
      continue;
    }
    if (!blocks) continue;
    const into = blocks;
    const heading = HEADING.exec(line);
    const item = ITEM.exec(line);
    if (line.trim() === '') {
      end();
    } else if (heading) {
      end();
      into.push({ type: 'heading', spans: parseSpans(heading[1]) });
    } else if (item) {
      begin(item[1], (spans) => {
        const last = into.at(-1);
        if (last?.type === 'list') last.items.push(spans);
        else into.push({ type: 'list', items: [spans] });
      });
    } else if (lines.length > 0) {
      lines.push(line.trim());
    } else {
      begin(line.trim(), (spans) => into.push({ type: 'paragraph', spans }));
    }
  }
  end();
  return releases;
}

/** 링크는 글자만 남긴다. */
function parseSpans(source: string, style?: Span['style']): Span[] {
  const spans: Span[] = [];
  const add = (text: string, style?: Span['style']) => {
    const last = spans.at(-1);
    if (last && last.style === style) last.text += text;
    else if (text) spans.push(style ? { text, style } : { text });
  };
  let from = 0;
  for (const mark of source.matchAll(MARK)) {
    add(source.slice(from, mark.index), style);
    from = mark.index + mark[0].length;
    const [, escaped, code, strong, link] = mark;
    if (escaped !== undefined) add(escaped, style);
    else if (code !== undefined) add(code, 'code');
    else {
      const inner = strong === undefined ? parseSpans(link, style) : parseSpans(strong, 'strong');
      for (const span of inner) add(span.text, span.style);
    }
  }
  add(source.slice(from), style);
  return spans;
}

/**
 * 업데이트한 뒤에 보일 버전. `releases`의 차례대로다.
 *
 * `since` 다음부터 `version`까지고, `since`를 모르면 `version`뿐이다.
 */
export function releasesSince(
  releases: readonly Release[],
  version: string,
  since: string | null,
): Release[] {
  return releases.filter((release) =>
    since === null
      ? release.version === version
      : compareVersions(release.version, since) > 0 &&
        compareVersions(release.version, version) <= 0,
  );
}

/** SemVer의 차례. 앞의 것이 낮으면 음수, 같으면 0, 높으면 양수다. https://semver.org/#spec-item-11 */
export function compareVersions(a: string, b: string): number {
  const [one, other] = [a, b].map((version) => {
    const [, core, pre] = /^([^-+]*)(?:-([^+]*))?/.exec(version)!;
    return { core: core.split('.').map(Number), pre: pre?.split('.') };
  });
  for (let i = 0; i < 3; i += 1) {
    if (one.core[i] !== other.core[i]) return one.core[i] - other.core[i];
  }
  // 시험판은 같은 번호의 정식 버전보다 앞이다.
  if (!one.pre || !other.pre) return Number(!one.pre) - Number(!other.pre);
  for (let i = 0; i < Math.min(one.pre.length, other.pre.length); i += 1) {
    const [x, y] = [one.pre[i], other.pre[i]];
    if (x === y) continue;
    const [isNumber, otherIsNumber] = [x, y].map((each) => /^\d+$/.test(each));
    if (isNumber && otherIsNumber) return Number(x) - Number(y);
    // 숫자는 글자보다 앞이다.
    if (isNumber !== otherIsNumber) return isNumber ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return one.pre.length - other.pre.length;
}
