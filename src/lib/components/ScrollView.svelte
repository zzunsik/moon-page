<!-- 스크롤 모드(docs/architecture.md 4.3절). 조각을 세로로 잇고, 화면에서 먼 것은 뺀다. -->
<script lang="ts">
  import { onDestroy, onMount, tick, untrack, type Snippet } from 'svelte';
  import type { Segment } from '../ipc/types/Segment';
  import type { SegmentAt } from '../ipc/types/SegmentAt';
  import {
    farSegments,
    nearEdges,
    screenStep,
    type Direction,
    type TurnOptions,
    type Scroll,
    type Size,
  } from '../reader/layout';
  import { catchUpFonts, onFontsArrive } from '../reader/late-fonts';
  import { firstPlace, lastRect, rectAt } from '../reader/places';
  import { charsIn, loadBefore, PAUSE_MS, SCROLL_CHARS } from '../reader/reading-pace';
  import { isAtBottom } from '../reader/scroll-end';
  import Article from './Article.svelte';

  interface Props {
    start: SegmentAt;
    /** `end`면 `start`를 화면 맨 위가 아니라 맨 아래에 둔다. */
    landing: 'start' | 'end';
    box: Size;
    /** 줄 하나의 높이(px). */
    line: number;
    /** 바뀌면 글을 다시 배치한 것이다. */
    typo: unknown;
    /** 글을 읽는 화면의 이름. */
    label: string;
    load: (from: number, direction: Direction) => Promise<Segment | null>;
    /** `byReader`가 거짓이면 끝으로 온 화면의 맨 위를 알린 것이다. 독자는 아직 움직이지 않았다. */
    onmove: (at: SegmentAt, byReader: boolean) => void;
    /**
     * 화면에 마지막 글자까지 보이는 조각의 끝. 뒤에 글이 더 있는 것을 알면 `null`이다. `byReader`는 독자가
     * 스크롤해서 온 것이다.
     */
    onseen: (end: number | null, byReader: boolean) => void;
    /** 책의 끝까지 붙였다. */
    onend: () => void;
    /** 책의 끝까지 내린 화면에서 다음으로 넘겼다. */
    onpast: () => void;
    /** 책의 끝에 이어 보일 것. */
    tail?: Snippet;
    onerror: (reason: unknown, retry: () => void) => void;
  }

  let {
    start,
    landing,
    box,
    line,
    typo,
    label,
    load,
    onmove,
    onseen,
    onend,
    onpast,
    tail,
    onerror,
  }: Props = $props();

  /** 스크롤이 이만큼 멈추면 위치를 저장한다(docs/architecture.md 4.4절). */
  const STILL_MS = 150;
  /** 멈추지 않아도 이만큼 지나면 저장한다. */
  const MOVING_MS = 1000;
  /** 줄의 위가 이만큼(px) 잘려도 온전히 보이는 것으로 친다. 글자는 줄보다 조금 위로 넘칠 수 있다. */
  const OVERHANG = 2;

  let segments = $state.raw([untrack(() => start.segment)]);
  /** 창이나 글자 크기가 바뀌어도 맨 위에 있어야 하는 글자. 독자가 움직일 때만 바뀐다. */
  let anchor: SegmentAt = untrack(() => start);
  /** 독자가 움직이기 전이면 우리가 맞춰 둔 스크롤 값. */
  let pinned: number | null = null;
  /** 책의 처음과 끝에 닿았는지. */
  const ended = $state({ prev: false, next: false });
  let filling = false;
  /** 끝으로 와서 `anchor`를 맨 아래에 두는 동안이다. 위쪽 글이 다 붙으면 맨 위 글자로 바꾼다. */
  let atEnd = untrack(() => landing === 'end');
  /** 멈추기를 기다리는 타이머. 알리지 않은 위치가 있을 때만 있다. */
  let still: ReturnType<typeof setTimeout> | undefined;
  /**
   * 스크롤하는 동안과 멈춘 뒤 `PAUSE_MS`까지 있다. NVDA는 읽는 자리를 글의 맨 앞부터 센 글자 수로 안다. 키를
   * 처리하는 사이에 앞의 글이 바뀌면 그만큼 튀므로, 그동안에는 앞의 글을 되도록 바꾸지 않는다(#214). 읽기
   * 프로그램의 스크롤은 독자의 스크롤과 구분할 수 없다.
   */
  let pausing: ReturnType<typeof setTimeout> | undefined;
  /** 알리지 않은 위치가 생긴 때. */
  let moving = 0;
  let alive = true;
  let scroller: HTMLElement;

  const articles = () => [...scroller.querySelectorAll<HTMLElement>('[data-seg]')];
  const articleOf = ({ start }: Segment) =>
    scroller.querySelector<HTMLElement>(`[data-seg="${start}"]`);

  /** `anchor`가 있는 줄을 맨 위에 둔다. 아래 글이 모자라면 조각을 더 붙인 뒤 다시 부른다. */
  function pin() {
    const article = articleOf(anchor.segment);
    const rect = article && rectAt(article, anchor);
    if (!rect) return;
    const lineTop = (rect.top + rect.bottom - line) / 2;
    const { top, bottom } = scroller.getBoundingClientRect();
    scroller.scrollTop += atEnd ? Math.ceil(lineTop + line - bottom) : Math.floor(lineTop - top);
    pinned = scroller.scrollTop;
  }

  $effect(() => {
    void [box.width, box.height, typo];
    untrack(() => {
      pin();
      void fill();
    });
  });

  // 끝에 붙은 것만큼 더 내릴 수 있다. 모자라서 맨 위에 두지 못한 줄을 다시 맞춘다.
  $effect(() => {
    if (tail && ended.next) untrack(() => pinned !== null && pin());
  });

  /** 끝에 붙은 것의 크기가 바뀌면 내릴 수 있는 만큼도 바뀐다. 독자가 움직이기 전이면 다시 맞춘다. */
  function watchTail(node: HTMLElement) {
    const observer = new ResizeObserver(() => pinned !== null && pin());
    observer.observe(node);
    return () => observer.disconnect();
  }

  /** 글꼴이 늦게 와 줄이 달라졌다. 알리지 않은 자리가 있으면 거기에 둔다. */
  function fontsLoaded() {
    flush();
    pin();
    void fill();
  }

  onMount(() => onFontsArrive(fontsLoaded));
  onDestroy(() => {
    alive = false;
    clearTimeout(still);
    clearTimeout(pausing);
  });

  const measure = (): Scroll => ({
    top: scroller.scrollTop,
    view: scroller.clientHeight,
    heights: articles().map((article) => article.offsetHeight),
  });

  /** 조각을 바꾸되 보이는 글을 그 자리에 둔다. */
  async function replace(next: Segment[]) {
    const kept = next.find((segment) => segments.includes(segment))!;
    const before = articleOf(kept)!.getBoundingClientRect().top;
    // 맨 위에서는 브라우저가 자리를 지켜 주지 않는다(CSS 스크롤 고정).
    const atTop = scroller.scrollTop === 0;
    segments = next;
    await tick();
    if (!alive) return;
    if (pinned !== null) pin();
    else if (atTop) scroller.scrollTop += articleOf(kept)!.getBoundingClientRect().top - before;
  }

  async function fill() {
    if (filling) return;
    filling = true;
    try {
      while (alive) {
        const near = nearEdges(measure());
        const direction =
          near.next && !ended.next ? 'next' : near.prev && !ended.prev ? 'prev' : null;
        if (!direction) break;
        if (direction === 'prev' && pausing !== undefined) {
          // 거슬러 올라가는 중이다. 장마다 붙이지 않고 넉넉히 모아 한 번에 붙인다.
          const { added, start } = await loadBefore(segments[0], (from) => load(from, 'prev'));
          if (!alive) return;
          if (added.length > 0) await replace([...added, ...segments]);
          if (start) ended.prev = true;
          await trim();
          continue;
        }
        const from = direction === 'next' ? segments.at(-1)!.end : segments[0].start;
        const segment = await load(from, direction);
        if (!alive) return;
        if (segment) {
          await replace(direction === 'next' ? [...segments, segment] : [segment, ...segments]);
          await trim();
        } else {
          ended[direction] = true;
          if (direction === 'next') onend();
        }
      }
    } catch (reason) {
      if (!alive) return;
      onerror(reason, () => void fill());
      if (still === undefined) look(false);
      return;
    } finally {
      filling = false;
    }
    if (!alive) return;
    if (atEnd) report();
    // 붙인 글까지 다 보일 수 있다. 스크롤하는 중이면 멈춘 뒤에 `report`가 본다.
    else if (still === undefined) look(false);
  }

  /** 멈추고 `PAUSE_MS`가 지나면 미뤄 둔 앞의 글을 뺀다. */
  function waitForPause() {
    clearTimeout(pausing);
    pausing = setTimeout(() => {
      // 조각을 붙이는 중이면 한 번 더 기다린다.
      if (filling) return waitForPause();
      pausing = undefined;
      void trim();
    }, PAUSE_MS);
  }

  async function trim() {
    if (!alive) return;
    const far = farSegments(measure());
    if (pausing !== undefined && charsIn(segments) <= SCROLL_CHARS) far.prev = 0;
    if (far.prev + far.next === 0) return;
    if (far.prev > 0) ended.prev = false;
    if (far.next > 0) ended.next = false;
    await replace(segments.slice(far.prev, segments.length - far.next));
  }

  function onscroll() {
    // 화면에서 뺀 뒤에도 올 수 있다.
    if (!alive) return;
    // 늦게 온 글꼴로 글이 다시 놓이며 브라우저가 옮긴 것이면 자리를 다시 맞춘다. 독자가 움직인 것이 아니다.
    catchUpFonts();
    if (pinned !== null && Math.abs(scroller.scrollTop - pinned) <= 1) return;
    pinned = null;
    waitForPause();
    if (still === undefined) moving = performance.now();
    clearTimeout(still);
    if (performance.now() - moving >= MOVING_MS) report();
    else still = setTimeout(report, STILL_MS);
    // 알릴 것이 있음을 먼저 적는다. 아니면 옛 자리의 %가 잠깐 보인다.
    void fill();
  }

  /** 멈추기를 기다리던 위치를 바로 알린다. 화면을 바꾸거나 글을 다시 배치하기 전에 부른다. */
  export function flush(): void {
    if (still !== undefined) report();
  }

  /** 이 화면을 떠나기 전에 부른다. 끝으로 와서 위쪽 글을 기다리던 중이면 지금 보이는 자리를 알린다. */
  export function leave(): void {
    if (still !== undefined || atEnd) report();
    else look(false);
  }

  /** 붙인 글의 마지막 줄까지 다 보이는지 알린다. */
  function look(byReader: boolean) {
    const last = segments.at(-1)!;
    const article = articleOf(last);
    const rect = article && lastRect(article);
    const { bottom } = scroller.getBoundingClientRect();
    onseen(rect && rect.bottom <= bottom + OVERHANG ? last.end : null, byReader);
  }

  function report() {
    clearTimeout(still);
    still = undefined;
    atEnd = false;
    const found = top();
    if (!found) return;
    anchor = found;
    onmove(found, pinned === null);
    look(pinned === null);
  }

  /**
   * 화면에서 위가 잘리지 않은 첫 줄의 첫 글자. 화면에 다음 파일 카드만 있으면 책의 마지막 글자다. 붙인
   * 조각에 문단이 하나도 없을 때만 `null`이고, Rust는 그런 조각을 주지 않는다.
   */
  export function top(): SegmentAt | null {
    const view = scroller.getBoundingClientRect();
    const start = view.top - OVERHANG;
    const found = firstPlace(
      scroller,
      (rect) => rect.top < start,
      (rect) => rect.top >= view.bottom,
    );
    const segment =
      found && segments.find(({ start }) => String(start) === found.article.dataset.seg);
    return segment ? { segment, ...found.place } : null;
  }

  /** 화면 앞뒤로 붙일 조각을 다 붙였는지. */
  export const settled = () => !filling;

  /** 지금 화면에 걸친 조각. */
  export function shownSegments(): Segment[] {
    const { top, bottom } = scroller.getBoundingClientRect();
    return segments.filter((segment) => {
      const rect = articleOf(segment)?.getBoundingClientRect();
      return rect && rect.bottom > top && rect.top < bottom;
    });
  }

  /** 휠과 클릭으로는 넘기지 않으므로 늘 한 화면씩이다. */
  export const turn: (direction: Direction, options?: TurnOptions) => void = (direction) => {
    // 넘긴 뒤에 맞추면 넘기기 전의 자리로 되돌아간다.
    catchUpFonts();
    if (direction === 'next' && ended.next && isAtBottom(scroller)) return onpast();
    const step = screenStep(scroller.clientHeight, line);
    const before = scroller.scrollTop;
    scroller.scrollBy({ top: direction === 'next' ? step : -step, behavior: 'instant' });
    // 스크롤 이벤트는 다음에 그릴 때 온다. 그 전에 조각이 붙어도 옛 자리로 되돌리지 않게 먼저 적는다.
    if (scroller.scrollTop !== before) onscroll();
  };

  /**
   * 그 자리가 지금 화면에 보이는지. 조각을 다르게 나눴을 수 있어 문단의 원본 위치로 찾는다. `whole`이면
   * 줄이 잘리지 않고 다 보여야 한다.
   */
  export function shows({ segment, para, ch }: SegmentAt, whole = false): boolean {
    const paragraph = scroller.querySelector<HTMLElement>(
      `[data-b="${segment.paragraphs[para]?.b}"]`,
    );
    const article = paragraph?.closest('[data-seg]');
    const rect = article && rectAt(article, { para: Number(paragraph!.dataset.p), ch });
    if (!rect) return false;
    const { top, bottom } = scroller.getBoundingClientRect();
    if (whole) return rect.top >= top && rect.bottom <= bottom;
    return rect.bottom > top && rect.top < bottom;
  }
</script>

<!-- 키보드로도 스크롤하게 초점을 받는다(WCAG 2.1.1). -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
  class="scroller"
  bind:this={scroller}
  {onscroll}
  tabindex="0"
  role="region"
  aria-label={label}
  style:height="{box.height}px"
>
  <div class="column" style:width="{box.width}px">
    {#each segments as segment (segment.start)}
      <article data-seg={segment.start}><Article {segment} /></article>
    {/each}
    {#if ended.next && tail}<div {@attach watchTail}>{@render tail()}</div>{/if}
  </div>
</div>

<style>
  .scroller {
    overflow: hidden auto;
    width: 100%;
  }

  .scroller:focus-visible {
    outline-offset: -2px;
  }

  .column {
    margin: 0 auto;
  }

  /* 바깥 여백이 겹치면 조각의 높이를 더해도 전체 높이가 되지 않는다. */
  article {
    display: flow-root;
  }
</style>
