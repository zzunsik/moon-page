/**
 * 화면의 자리와 글자 사이를 오간다(docs/architecture.md 4.4절).
 *
 * 문단 요소에는 `data-p`(조각 안 문단 번호)가 있다. NVDA가 여러 줄로 읽는 문단의 글은 `data-line`이 있는
 * 요소로 나뉜다. `Article.svelte`가 적는다.
 */

/** 조각 안의 자리. `ch`는 문자열 인덱스(UTF-16)다. */
export interface Place {
  para: number;
  ch: number;
}

function textNodes(element: Element): Text[] {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  return nodes;
}

/** 화면에 자리를 차지하는 글자. */
interface Glyph {
  ch: number;
  rect: DOMRect;
}

/** 문단에서 `ch`부터 처음으로 그려진 글자. 뒤에 없으면 마지막으로 그려진 글자다. */
function glyphAt(paragraph: Element, ch: number): Glyph | null {
  const range = document.createRange();
  const nodes = textNodes(paragraph);
  const glyphIn = (node: Text, at: number, before: number): Glyph | null => {
    range.setStart(node, at);
    range.setEnd(node, at + 1);
    const [rect] = range.getClientRects();
    return rect?.width ? { ch: before + at, rect } : null;
  };
  let before = 0;
  for (const node of nodes) {
    for (let at = Math.max(0, ch - before); at < node.length; at += 1) {
      const glyph = glyphIn(node, at, before);
      if (glyph) return glyph;
    }
    before += node.length;
  }
  for (const node of nodes.reverse()) {
    before -= node.length;
    for (let at = node.length - 1; at >= 0; at -= 1) {
      const glyph = glyphIn(node, at, before);
      if (glyph) return glyph;
    }
  }
  return null;
}

/**
 * `ch`의 글자가 놓인 자리. 그려진 글자가 없는 문단(U+200B만 있는 줄 등)이면 문단이 놓인 자리다. 글이
 * 없는 문단도 자리는 있어, 문단의 차례와 자리의 차례가 늘 같다.
 */
const spotAt = (paragraph: Element, ch: number): Glyph =>
  glyphAt(paragraph, ch) ?? { ch: 0, rect: paragraph.getClientRects()[0] };

/**
 * 글자가 그려진 곳. 그려지지 않는 빈칸이면 다음 글자, 문단 끝이면 마지막 글자, 그려진 글자가 없는
 * 문단이면 문단이 놓인 곳이다.
 */
export function rectAt(article: Element, { para, ch }: Place): DOMRect | null {
  const paragraph = article.querySelector(`[data-p="${para}"]`);
  return (paragraph && spotAt(paragraph, ch).rect) ?? null;
}

/** 글의 마지막 글자가 그려진 곳. 그려진 글자가 하나도 없으면 마지막 문단이 놓인 곳이다. */
export function lastRect(article: Element): DOMRect | null {
  const paragraphs = [...article.querySelectorAll('[data-p]')].reverse();
  for (const paragraph of paragraphs) {
    const glyph = glyphAt(paragraph, Infinity);
    if (glyph) return glyph.rect;
  }
  return paragraphs[0]?.getClientRects()[0] ?? null;
}

/** 문단에서 `ch`부터 `length`만큼의 글. */
export function rangeOf(article: Element, { para, ch }: Place, length: number): Range | null {
  const paragraph = article.querySelector(`[data-p="${para}"]`);
  if (!paragraph) return null;
  const range = document.createRange();
  let before = 0;
  for (const node of textNodes(paragraph)) {
    const from = ch - before;
    const to = from + length;
    if (from >= 0 && from < node.length) range.setStart(node, from);
    if (to > 0 && to <= node.length) range.setEnd(node, to);
    before += node.length;
  }
  return range.collapsed ? null : range;
}

/** 그 글자를 화면 읽기 프로그램이 읽는 줄. 한 줄로 읽는 문단이면 문단이다. */
export function readingLineAt(article: Element, place: Place): HTMLElement | null {
  const node = rangeOf(article, place, 1)?.startContainer;
  return (
    node?.parentElement?.closest<HTMLElement>('[data-line]') ??
    article.querySelector<HTMLElement>(`[data-p="${place.para}"]`)
  );
}

/** `from`부터 `to` 앞까지에서 `test`가 처음 참이 되는 수. 한 번 참이면 뒤로도 참이어야 한다. */
function firstWhere(from: number, to: number, test: (at: number) => boolean): number {
  while (from < to) {
    const middle = Math.floor((from + to) / 2);
    if (test(middle)) to = middle;
    else from = middle + 1;
  }
  return from;
}

/**
 * `root`의 글에서 화면에 있는 첫 글자. 화면에 그려진 글자가 없으면 화면의 첫 문단이고, 글이 모두 화면보다
 * 앞에 있으면 마지막 문단의 마지막 글자다.
 *
 * 화면의 점으로 찾지 않고 글자가 놓인 자리를 본다. 점으로 찾으면(`caretPositionFromPoint`) 본문이
 * `inert`이거나 패널, 대화 상자에 가렸을 때 글자가 나오지 않는다(#31).
 */
export function firstPlace(
  root: Element,
  isBefore: (rect: DOMRect) => boolean,
  isAfter: (rect: DOMRect) => boolean,
): { article: HTMLElement; place: Place } | null {
  const paragraphs = [...root.querySelectorAll<HTMLElement>('[data-p]')];
  // 화면에서 빠진 글에는 자리가 없다.
  if (paragraphs.length === 0 || root.getClientRects().length === 0) return null;
  const isPast = (paragraph: Element) => isBefore(spotAt(paragraph, Infinity).rect);
  const index = firstWhere(0, paragraphs.length, (at) => !isPast(paragraphs[at]));
  let paragraph = paragraphs[index] ?? paragraphs.at(-1)!;
  // 그려지지 않는 문단이면 화면 안에서 글자가 있는 다음 문단을 찾는다. 화면을 벗어나면 멈추므로 긴
  // 조각에서도 몇 번만 잰다.
  if (!glyphAt(paragraph, 0)) {
    for (const next of paragraphs.slice(index + 1)) {
      const glyph = glyphAt(next, 0);
      if (isAfter((glyph ?? spotAt(next, 0)).rect)) break;
      if (!glyph || isPast(next)) continue;
      paragraph = next;
      break;
    }
  }
  const from = firstWhere(0, paragraph.textContent.length, (ch) => {
    return !isBefore(spotAt(paragraph, ch).rect);
  });
  return {
    article: paragraph.closest<HTMLElement>('[data-seg]')!,
    place: { para: Number(paragraph.dataset.p), ch: spotAt(paragraph, from).ch },
  };
}
