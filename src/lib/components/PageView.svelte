<!--
  페이지 모드(docs/architecture.md 4.2절). 앞뒤 조각을 보이지 않게 미리 배치해 두고, 조각을 넘길 때는
  보이는 것만 바꾼다.
-->
<script lang="ts">
  import { onDestroy, tick, untrack } from 'svelte';
  import type { Segment } from '../ipc/types/Segment';
  import type { SegmentAt } from '../ipc/types/SegmentAt';
  import {
    PAGE_GAP,
    pageAt,
    pageCount,
    turn as turnPage,
    type Direction,
    type Size,
  } from '../reader/layout';
  import { firstPlace, rectAt, type Place } from '../reader/places';
  import Article from './Article.svelte';

  interface Props {
    start: SegmentAt;
    /** `end`면 `start`가 화면 끝에 오게 편다. */
    landing: 'start' | 'end';
    box: Size;
    /** 줄 하나의 높이(px). */
    line: number;
    /** 바뀌면 글을 다시 배치한 것이다. */
    typo: unknown;
    load: (from: number, direction: Direction) => Promise<Segment | null>;
    onmove: (at: SegmentAt) => void;
    /** 책의 마지막 쪽에서 다음으로 넘겼다. */
    onpast: () => void;
    onerror: (reason: unknown, retry: () => void) => void;
  }

  let { start, landing, box, line, typo, load, onmove, onpast, onerror }: Props = $props();

  // 받은 조각이 없으면 책의 끝이라 `null`, 아직 받지 못했으면 `undefined`다.
  type Around = Partial<Record<Direction, Segment | null>>;

  let current = $state.raw(untrack(() => start.segment));
  let around = $state.raw<Around>({});
  let page = $state(0);
  /** 창이나 글자 크기가 바뀌어도 보여야 하는 글자. 독자가 넘길 때만 바뀐다. */
  let anchor: Place = untrack(() => ({ para: start.para, ch: start.ch }));
  let loading: Partial<Record<Direction, Promise<void>>> = {};
  /** 넘기기를 부른 횟수. 조각을 기다리는 동안 또 넘기면 앞의 것은 그만둔다. */
  let turns = 0;
  let alive = true;
  let view: HTMLElement;

  const shown = $derived([around.prev, current, around.next].filter((each) => !!each));

  const articleOf = ({ start }: Segment) =>
    view.querySelector<HTMLElement>(`[data-seg="${start}"]`)!;
  const pagesOf = (article: HTMLElement) => pageCount(article.scrollWidth, box.width);

  /** `anchor`가 있는 쪽을 편다. */
  function settle() {
    const article = articleOf(current);
    const rect = rectAt(article, anchor);
    if (!rect) return;
    const x = rect.left - article.getBoundingClientRect().left;
    page = Math.min(pageAt(x, box.width), pagesOf(article) - 1);
  }

  $effect(() => {
    void [box.width, box.height, typo];
    untrack(settle);
  });

  function fetchSide(direction: Direction): Promise<void> {
    const from = current;
    const mine = loading;
    return (mine[direction] ??= load(direction === 'next' ? from.end : from.start, direction)
      .then((segment) => {
        if (alive && from === current) around = { ...around, [direction]: segment };
      })
      .finally(() => delete mine[direction]));
  }

  /** 다음 조각부터 미리 받는다. 넘긴 화면이 그려진 뒤에 시작한다. */
  function prefetch() {
    const from = current;
    requestAnimationFrame(() =>
      setTimeout(async () => {
        for (const direction of ['next', 'prev'] as const) {
          if (!alive || from !== current) return;
          // 실패하면 그쪽으로 넘길 때 다시 받고, 그때 알린다.
          if (around[direction] === undefined) await fetchSide(direction).catch(() => {});
        }
      }),
    );
  }

  $effect(() => untrack(prefetch));
  // 끝으로 왔으면 그 쪽의 첫 글자를 읽는 자리로 삼는다.
  $effect(() => {
    if (untrack(() => landing) === 'end') untrack(() => void tick().then(() => alive && report()));
  });
  onDestroy(() => (alive = false));

  export async function turn(direction: Direction): Promise<void> {
    turns += 1;
    const mine = turns;
    const to = turnPage(page, pagesOf(articleOf(current)), direction);
    if (to !== null) {
      page = to;
    } else {
      if (around[direction] === undefined) {
        try {
          await fetchSide(direction);
          await tick();
        } catch (reason) {
          if (mine === turns) onerror(reason, () => void turn(direction));
          return;
        }
        if (!alive || mine !== turns) return;
      }
      const segment = around[direction];
      if (!segment) {
        if (direction === 'next') onpast();
        return;
      }
      page = direction === 'next' ? 0 : pagesOf(articleOf(segment)) - 1;
      around = direction === 'next' ? { prev: current } : { next: current };
      current = segment;
      loading = {};
      prefetch();
    }
    await tick();
    if (alive) report();
  }

  function report() {
    const found = top();
    if (!found) return;
    anchor = { para: found.para, ch: found.ch };
    onmove(found);
  }

  /** 화면 맨 위의 글자. */
  export function top(): SegmentAt | null {
    const article = articleOf(current);
    const found = firstPlace(view.getBoundingClientRect(), () => article, line / 2);
    return found && { segment: current, ...found.place };
  }

  /** 지금 화면에 걸친 조각. */
  export function shownSegments(): Segment[] {
    return [current];
  }

  /** 넘길 때마다 바로 알리므로 남은 것이 없다. */
  export function flush(): void {}

  /** 그 자리가 지금 쪽에 있는지. 쪽에서는 줄이 잘리지 않는다. 조각을 다르게 나눴을 수 있어 문단의 원본 위치로 찾는다. */
  export function shows({ segment, para, ch }: SegmentAt): boolean {
    const byte = segment.paragraphs[para]?.b;
    const index = current.paragraphs.findIndex(({ b }) => b === byte);
    if (index < 0) return false;
    const article = articleOf(current);
    const rect = rectAt(article, { para: index, ch });
    if (!rect) return false;
    return pageAt(rect.left - article.getBoundingClientRect().left, box.width) === page;
  }
</script>

<svelte:document
  {@attach () => {
    // 글꼴이 늦게 오면 쪽이 달라진다.
    document.fonts.addEventListener('loadingdone', settle);
    return () => document.fonts.removeEventListener('loadingdone', settle);
  }}
/>

<div class="view" bind:this={view} style:width="{box.width}px" style:height="{box.height}px">
  {#each shown as segment (segment.start)}
    <div class="clip" class:hidden={segment !== current}>
      <article
        data-seg={segment.start}
        style:column-width="{box.width}px"
        style:column-gap="{PAGE_GAP}px"
        style:transform="translateX({segment === current ? -page * (box.width + PAGE_GAP) : 0}px)"
      >
        <Article {segment} />
      </article>
    </div>
  {/each}
</div>

<style>
  .view {
    position: relative;
  }

  /* 단 밖으로 조금 나온 글자 획까지 보이되 옆 쪽은 보이지 않게 자른다. */
  .clip {
    position: absolute;
    overflow: hidden;
    margin: 0 -12px;
    padding: 0 12px;
    inset: 0;
  }

  .hidden {
    visibility: hidden;
  }

  article {
    height: 100%;
    column-fill: auto;
    orphans: 1;
    widows: 1;
  }
</style>
