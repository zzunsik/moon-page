/**
 * 페이지 모드에서 글을 끌어 고르다 글 밖으로 나가면, 편 쪽의 글까지만 골라지게 한다(#213).
 *
 * 글이 없는 곳에서는 Chromium이 가장 가까운 글을 고르는데, 그때 `<article>`을 옮긴 거리(`transform`)를 빼지
 * 않아 보이지 않는 쪽의 글이 나온다. `mousemove`를 막아도 선택은 늘어난다. 그래서 브라우저가 고른 뒤, 화면에
 * 그리기 전에 끝을 다시 정한다.
 */
import type { Spread } from './layout';
import { firstPlace, rangeOf, rectAt } from './places';

/** 문서 안의 자리. */
type Spot = [node: Node, offset: number];

interface Shown {
  /** 지금 조각의 글. */
  article: HTMLElement;
  spread: Spread;
}

interface Press {
  /** 이어서 누른 횟수. 2면 낱말, 3이면 줄바꿈까지의 글을 고른다. */
  count: number;
  /** 누를 때 고른 글. 한 번 눌렀으면 비어 있다. 끌기 전에는 `null`이다. */
  picked: Range | null;
  /** 아직 보지 않은 포인터의 자리. */
  at: { x: number; y: number } | null;
  /** 선택을 한 번이라도 바꿨는지. */
  changed: boolean;
}

/** 문단의 처음이나 끝. */
function edgeOf(paragraph: Element, end: boolean): Spot {
  return [paragraph, end ? paragraph.childNodes.length : 0];
}

/** 점 (`x`, `y`)에 있는 글의 자리. 문단이 아니거나 다른 것에 가렸으면 `null`이다. */
function spotAt(article: Element, x: number, y: number): Spot | null {
  const paragraph = document.elementFromPoint(x, y)?.closest('[data-p]');
  if (!paragraph || !article.contains(paragraph)) return null;
  const caret = document.caretPositionFromPoint(x, y);
  return caret && [caret.offsetNode, caret.offset];
}

/**
 * 글 밖의 점 (`x`, `y`)에서 끝낼 자리. 옆이면 같은 높이에 있는 줄의 처음이나 끝, 위나 아래면 그 단의 처음이나
 * 끝이다. 위아래에서도 `x`를 따르면, 마지막 줄에서 시작해 아래로 나갈 때 선택이 앞으로 뒤집힌다.
 */
function spotNear(view: DOMRect, { article, spread }: Shown, x: number, y: number, from: Range) {
  const { columns, gap } = spread;
  const step = (view.width + gap) / columns;
  const columnAt = (left: number) => Math.floor((left - view.left + gap / 2) / step);
  const column = Math.min(Math.max(0, columnAt(x)), columns - 1);

  // 줄의 경계를 따로 재면 1px쯤 어긋나, 글 안에서 여백으로 넘어갈 때 다른 줄이 된다. 단의 가장자리에 물어 글
  // 안과 같은 답을 쓴다.
  const left = view.left + column * step;
  const edge = spotAt(article, Math.min(Math.max(left + 1, x), left + step - gap - 1), y);
  if (edge) return edge;

  /** 줄의 높이. 글자는 그 가운데에 있다. */
  const line = parseFloat(getComputedStyle(article).lineHeight);
  const middleOf = (rect: DOMRect) => (rect.top + rect.bottom) / 2;
  const paragraphAt = (para: number) => article.querySelector(`[data-p="${para}"]`);
  const isBefore = (rect: DOMRect) => {
    const its = columnAt(rect.left);
    if (its !== column) return its < column;
    const top = middleOf(rect) - line / 2;
    return top + line <= y || (top <= y && (rect.left + rect.right) / 2 < x);
  };
  const find = () => firstPlace(article, isBefore, (rect) => !isBefore(rect))?.place ?? null;

  let place = find();
  if (place?.ch === 0) {
    const above = [...(paragraphAt(place.para - 1)?.getClientRects() ?? [])].at(-1);
    const below = paragraphAt(place.para)?.getClientRects()[0];
    const between =
      above &&
      below &&
      columnAt(above.left) === column &&
      columnAt(below.left) === column &&
      above.bottom <= y &&
      y < below.top;
    if (between) {
      // 문단 사이의 빈 곳은 가까운 줄로 친다.
      const upper = y - above.bottom < below.top - y;
      y = upper ? above.bottom - line / 2 : below.top + line / 2;
      place = find();
    }
  }

  const paragraph = place && paragraphAt(place.para);
  if (!place || !paragraph) return null;
  // 글이 모두 점보다 앞에 있으면 마지막 글자가 나온다.
  if (isBefore(rectAt(article, place)!)) return edgeOf(paragraph, true);
  const next = rangeOf(article, place, 1);
  const spot: Spot = next ? [next.startContainer, next.startOffset] : edgeOf(paragraph, false);
  // 뒤로 고를 때 다음 문단의 처음에서 끝내면 복사한 글에 빈 줄이 붙는다.
  const before = place.ch === 0 && paragraphAt(place.para - 1);
  return before && from.comparePoint(...spot) > 0 ? edgeOf(before, true) : spot;
}

/**
 * `data`의 `offset`이 접힌 줄의 끝인지. `at`은 그 번호의 글자다. 빈칸 없이 접혔으면 다음 줄의 처음도 번호가 같아, 점의 높이 `y`에 가까운 줄로
 * 가른다. 단의 마지막 줄 아래도 Windows의 Chromium처럼 그 줄로 친다. 줄바꿈으로 끝난 줄은 치지 않는다.
 */
function atWrap(data: string, offset: number, y: number, at: (offset: number) => Range): boolean {
  let next = offset;
  while (data[next] === ' ') next += 1;
  if (offset === 0 || data[offset - 1] === ' ' || !data[next] || data[next] === '\n') return false;
  const middleOf = (offset: number) => {
    const { top, bottom } = at(offset).getBoundingClientRect();
    return (top + bottom) / 2;
  };
  const [here, after] = [middleOf(offset - 1), middleOf(next)];
  return Math.abs(here - after) > 1 && Math.abs(here - y) < Math.abs(after - y);
}

/** 글 안의 자리를 고르던 단위의 처음이나 끝으로 옮긴다. */
function snap(
  article: Element,
  selection: Selection,
  [node, offset]: Spot,
  y: number,
  count: number,
  end: boolean,
): Spot {
  if (count > 2) {
    // 세 번 누르면 `<p>`가 아니라 줄바꿈이나 블록에서 끊긴 만큼을 고른다. 그 경계는 브라우저에 묻는다.
    selection.collapse(node, offset);
    selection.modify('move', end ? 'forward' : 'backward', 'paragraphboundary');
    return [selection.focusNode!, selection.focusOffset];
  }
  const paragraph = node.parentElement?.closest<HTMLElement>('[data-p]');
  if (!(node instanceof Text) || !paragraph) return [node, offset];
  const para = Number(paragraph.dataset.p);
  const before = document.createRange();
  before.selectNodeContents(paragraph);
  before.setEnd(node, 0);
  // 화면 읽기 프로그램이 읽는 줄로 나뉜 문단에서는 낱말이 나뉜 곳에 걸치기도 한다. 제목의 번호와 이름은 다른
  // 글이다.
  const split = node.parentElement!.matches('[data-line]');
  const from = split ? 0 : before.toString().length;
  const at = split ? before.toString().length + offset : offset;
  const data = split ? paragraph.textContent : node.data;
  // Chromium처럼, 두 낱말 사이에 멈추면 뒤의 낱말로 치고 접힌 줄의 끝이면 앞의 낱말로 친다.
  const words = new Intl.Segmenter('ko', { granularity: 'word' });
  const wrapped = atWrap(data, at, y, (ch) => rangeOf(article, { para, ch: from + ch }, 1)!);
  const word = words.segment(data).containing(wrapped ? at - 1 : at);
  const range = word && rangeOf(article, { para, ch: from + word.index }, word.segment.length);
  if (!range) return [node, offset];
  return end ? [range.endContainer, range.endOffset] : [range.startContainer, range.startOffset];
}

/** `view` 안의 글을 끄는 동안을 지켜본다. 돌려준 함수를 부르면 그만둔다. */
export function keepDragInPage(view: HTMLElement, shown: () => Shown): () => void {
  let stop = () => {};
  // Chromium 128부터 있다. 그보다 오래된 웹뷰에서는 브라우저가 고른 그대로 둔다.
  if (!('caretPositionFromPoint' in document)) return stop;

  function fix(press: Press) {
    const { at, picked, count } = press;
    press.at = null;
    const selection = document.getSelection();
    const now = shown();
    // 끄는 동안 다른 조각으로 넘어갔으면 시작한 글이 화면에 없다.
    if (!at || !picked || !selection || !now.article.contains(picked.startContainer)) return;
    let spot = spotAt(now.article, at.x, at.y);
    if (spot) {
      // 선택을 한 번 바꾸면 브라우저가 누른 곳이나 고르던 단위를 잊는다. 그 뒤로는 글 안에서도 여기서 정한다.
      if (!press.changed) return;
      if (count > 1)
        spot = snap(now.article, selection, spot, at.y, count, picked.comparePoint(...spot) >= 0);
    } else spot = spotNear(view.getBoundingClientRect(), now, at.x, at.y, picked);
    if (!spot) return;
    press.changed = true;
    // 처음 고른 낱말이나 문단은 어느 쪽으로 끌어도 남는다.
    const side = picked.comparePoint(...spot);
    if (side < 0) selection.setBaseAndExtent(picked.endContainer, picked.endOffset, ...spot);
    else {
      const [node, offset] = side > 0 ? spot : ([picked.endContainer, picked.endOffset] as const);
      selection.setBaseAndExtent(picked.startContainer, picked.startOffset, node, offset);
    }
  }

  function onmousedown(event: MouseEvent) {
    stop();
    if (event.button !== 0 || !shown().article.contains(event.target as Node)) return;
    const press: Press = { count: event.detail, picked: null, at: null, changed: false };
    const listening = new AbortController();
    const { signal } = listening;
    let frame = 0;
    stop = () => {
      cancelAnimationFrame(frame);
      listening.abort();
    };
    const finish = () => {
      fix(press);
      stop();
    };

    const onpointermove = ({ buttons, clientX: x, clientY: y }: PointerEvent) => {
      // 창 밖에서 놓은 것을 듣지 못했다.
      if (!(buttons & 1)) return stop();
      if (!press.picked) {
        const selection = document.getSelection();
        if (event.defaultPrevented || !selection?.rangeCount) return stop();
        const range = selection.getRangeAt(0).cloneRange();
        if (event.shiftKey) {
          range.setStart(selection.anchorNode!, selection.anchorOffset);
          range.collapse(true);
        }
        // 고른 글을 눌렀으면 고르는 것이 아니라 글을 옮기는 것이다. 새로 고르기 시작하면 선택이 먼저 풀린다.
        if (press.count === 1 && !range.collapsed) return;
        press.picked = range;
      }
      press.at = { x, y };
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => fix(press));
    };
    // `mousemove`는 자리의 소수를 버려, 화면 배율이 125%면 브라우저와 다른 줄을 고르기도 한다.
    addEventListener('pointermove', onpointermove, { signal });
    // 움직이자마자 놓거나 복사하면 그리기 전에 온다.
    addEventListener('mouseup', finish, { signal, capture: true });
    addEventListener('keydown', () => fix(press), { signal, capture: true });
    addEventListener('dragstart', () => stop(), { signal });
  }

  view.addEventListener('mousedown', onmousedown);
  return () => {
    stop();
    view.removeEventListener('mousedown', onmousedown);
  };
}
