/**
 * 화면의 점과 글자 사이를 오간다(docs/architecture.md 4.4절).
 *
 * 문단 요소에는 `data-p`(조각 안 문단 번호)가 있다. `Article.svelte`가 적는다.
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

/** 점에 가장 가까운 글자. 문단이 아닌 곳이면 `null`이다. */
function placeAt(x: number, y: number): Place | null {
  let node: Node | null = null;
  let offset = 0;
  // Chromium 128부터 있다.
  if (document.caretPositionFromPoint) {
    const caret = document.caretPositionFromPoint(x, y);
    if (caret) [node, offset] = [caret.offsetNode, caret.offset];
  } else {
    const caret = document.caretRangeFromPoint(x, y);
    if (caret) [node, offset] = [caret.startContainer, caret.startOffset];
  }
  if (!(node instanceof Text)) return null;
  const paragraph = node.parentElement?.closest<HTMLElement>('[data-p]');
  if (!paragraph) return null;
  let before = 0;
  for (const each of textNodes(paragraph)) {
    if (each === node) break;
    before += each.length;
  }
  return { para: Number(paragraph.dataset.p), ch: before + offset };
}

/** 글자가 그려진 곳. 그려지지 않는 빈칸이면 다음 글자, 문단 끝이면 마지막 글자다. */
export function rectAt(article: Element, { para, ch }: Place): DOMRect | null {
  const paragraph = article.querySelector(`[data-p="${para}"]`);
  if (!paragraph) return null;
  const range = document.createRange();
  let skip = ch;
  let last: Text | null = null;
  for (const node of textNodes(paragraph)) {
    last = node;
    for (let at = skip; at < node.length; at += 1) {
      range.setStart(node, at);
      range.setEnd(node, at + 1);
      const [rect] = range.getClientRects();
      if (rect?.width) return rect;
    }
    skip = Math.max(0, skip - node.length);
  }
  if (!last) return null;
  range.setStart(last, Math.max(0, last.length - 1));
  range.setEnd(last, last.length);
  return [...range.getClientRects()].at(-1) ?? null;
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

/** 글자는 줄보다 조금 위로 넘칠 수 있다. */
const OVERHANG = 2;

/**
 * `box` 안에서 위가 잘리지 않은 첫 줄의 첫 글자.
 *
 * 맨 위가 문단 사이거나 줄이 위에 걸쳐 있으면 조금씩 내려가며 찾는다.
 */
export function firstPlace<T extends Element>(
  box: DOMRect,
  articleAt: (y: number) => T | null,
  step: number,
): { article: T; place: Place } | null {
  for (let y = box.top + 2; y < box.bottom; y += step) {
    const article = articleAt(y);
    const place = article && placeAt(box.left + 1, y);
    const rect = place && rectAt(article, place);
    if (rect && rect.top >= box.top - OVERHANG) return { article, place };
  }
  return null;
}
