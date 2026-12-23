<!--
  검색 결과의 줄(docs/DESIGN.md 7.5절). 만 줄까지 올 수 있어 보이는 줄만 그린다. 줄 높이는 모두 같다.
  Tab으로는 한 번만 멈춘다.
-->
<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import type { SearchHit } from '../ipc/types/SearchHit';
  import type { Contents } from '../reader/book.svelte';
  import { chapterAt } from '../reader/chapters';
  import { rowKey } from '../reader/keys';
  import { text } from '../strings/ko';

  interface Props {
    hits: readonly SearchHit[];
    picked: number | null;
    toc: Contents | 'pending' | 'failed';
    /** `byMouse`는 키보드가 아니라 마우스로 골랐는지다. */
    onpick: (index: number, byMouse: boolean) => void;
  }

  let { hits, picked, toc, onpick }: Props = $props();

  /** 보이는 줄의 위아래로 더 그리는 줄 수. */
  const MARGIN = 4;

  /** 서랍이 닫히면 `null`이다. */
  let scroller: HTMLElement | null = null;
  let scrolled = $state(0);
  let height = $state(0);
  /** 줄 하나의 높이. 글자 크기를 따라 달라져 재서 쓴다. */
  let row = $state(0);
  /** 화살표로 옮긴 줄. 옮기지 않았으면 고른 줄이다. */
  let moved = $state<number | null>(null);
  const stop = $derived(Math.min(moved ?? picked ?? 0, hits.length - 1));

  const shown = $derived.by(() => {
    if (row === 0) return [];
    const from = Math.max(0, Math.floor(scrolled / row) - MARGIN);
    const to = Math.min(hits.length, Math.ceil((scrolled + height) / row) + MARGIN);
    const rows = Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i);
    // 스크롤해 지나간 줄에 초점이 있어도 없애지 않는다.
    if (stop < from) rows.unshift(stop);
    else if (stop >= to) rows.push(stop);
    return rows;
  });

  function chapterOf({ byte }: SearchHit): string {
    if (toc === 'pending') return text('reader.pending');
    if (toc === 'failed') return '';
    const chapter = chapterAt(toc.items, byte);
    return chapter === null ? '' : toc.items[chapter].title;
  }

  /** 줄이 다 보이게 필요한 만큼만 스크롤한다. */
  function reveal(index: number) {
    if (!scroller) return;
    const top = index * row;
    if (top < scroller.scrollTop) scroller.scrollTop = top;
    else if (top + row > scroller.scrollTop + height) scroller.scrollTop = top + row - height;
    scrolled = scroller.scrollTop;
  }

  async function focusRow(index: number) {
    moved = index;
    reveal(index);
    await tick();
    scroller?.querySelector<HTMLElement>('button[tabindex="0"]')?.focus({ preventScroll: true });
  }

  /** 마지막에 있던 줄로 간다. */
  export function focus(): void {
    void focusRow(stop);
  }

  onMount(() => {
    if (picked !== null) scroller!.scrollTop = picked * row - (height - row) / 2;
  });

  // F3으로 고른 줄도 목록에서 보인다.
  $effect(() => {
    if (picked === null) return;
    const index = picked;
    untrack(() => {
      moved = null;
      reveal(index);
    });
  });

  function onkeydown(event: KeyboardEvent) {
    const to = rowKey(event, stop, hits.length);
    if (to === null) return;
    event.preventDefault();
    void focusRow(to);
  }
</script>

<!-- 화살표는 줄의 단추에서 올라온 것이다. -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="results"
  bind:this={scroller}
  bind:clientHeight={height}
  onscroll={({ currentTarget }) => (scrolled = currentTarget.scrollTop)}
  {onkeydown}
>
  <div class="row probe" bind:offsetHeight={row}></div>
  <ol style:height="{hits.length * row}px">
    {#each shown as index (index)}
      {@const hit = hits[index]}
      <li
        class="row"
        aria-setsize={hits.length}
        aria-posinset={index + 1}
        style:transform="translateY({index * row}px)"
      >
        <button
          type="button"
          aria-current={index === picked ? 'true' : undefined}
          tabindex={index === stop ? 0 : -1}
          onclick={({ detail }) => onpick(index, detail > 0)}
        >
          <small>{chapterOf(hit)}</small>
          <span>{hit.before}<strong>{hit.match}</strong>{hit.after}</span>
        </button>
      </li>
    {/each}
  </ol>
</div>

<style>
  .results {
    position: relative;
    min-height: 0;
    flex: 1;
    overflow-y: auto;
  }

  ol {
    position: relative;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  /* 장 이름 한 줄과 글 두 줄. */
  .row {
    position: absolute;
    top: 0;
    right: 0;
    left: 0;
    box-sizing: border-box;
    height: calc(1.125rem + 2 * 1.375rem + var(--space-20));
  }

  .probe {
    visibility: hidden;
  }

  button {
    display: flex;
    overflow: hidden;
    width: 100%;
    height: 100%;
    flex-direction: column;
    padding: var(--space-8) var(--space-12);
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--fg);
    font-family: var(--font-body);
    font-size: var(--ui-lg);
    gap: var(--space-4);
    text-align: left;
  }

  button:hover {
    background: var(--hover);
  }

  /* 줄은 칸 밖을 그리지 않으므로 포커스 표시를 안쪽에 그린다. */
  button:focus-visible {
    outline-offset: -2px;
  }

  button[aria-current] {
    background: var(--hover);
    box-shadow: inset 3px 0 0 var(--accent);
  }

  small {
    overflow: hidden;
    max-width: 100%;
    height: 1.125rem;
    flex: none;
    color: var(--muted);
    font-family: var(--font-ui);
    font-size: var(--ui-sm);
    line-height: 1.125rem;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  span {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    line-height: 1.375rem;
    overflow-wrap: anywhere;
  }

  strong {
    color: var(--accent);
    font-weight: 700;
  }

  @media (forced-colors: active) {
    button[aria-current] {
      border-left: 3px solid Highlight;
    }
  }
</style>
