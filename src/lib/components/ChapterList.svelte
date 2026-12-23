<!-- 목차의 줄(docs/DESIGN.md 7.4절). 장이 수천 개여도 Tab으로는 한 번만 멈춘다. -->
<script lang="ts">
  import { onMount } from 'svelte';
  import type { TocItem } from '../ipc/types/TocItem';
  import { rowKey } from '../reader/keys';
  import { text } from '../strings/ko';

  interface Props {
    items: readonly TocItem[];
    /** 지금 읽는 장의 번호. */
    current: number | null;
    /** `byMouse`는 키보드가 아니라 마우스로 골랐는지다. */
    onpick: (chapter: number, byMouse: boolean) => void;
  }

  let { items, current, onpick }: Props = $props();

  let list: HTMLOListElement;
  /** 화살표로 옮긴 줄. 옮기지 않았으면 읽는 장이다. */
  let moved = $state<number | null>(null);
  const stop = $derived(Math.min(moved ?? current ?? 0, items.length - 1));

  const rowAt = (index: number) => list.children[index]?.querySelector('button');

  onMount(() => {
    const row = rowAt(stop);
    row?.scrollIntoView({ block: 'center' });
    // 목차를 기다리는 동안 서랍 안의 다른 곳으로 옮긴 초점은 빼앗지 않는다.
    const panel = list.closest('aside');
    if (!panel?.contains(document.activeElement)) row?.focus({ preventScroll: true });
  });

  function onkeydown(event: KeyboardEvent) {
    const to = rowKey(event, stop, items.length);
    if (to === null) return;
    event.preventDefault();
    moved = to;
    rowAt(to)?.focus();
  }
</script>

<!-- 화살표는 줄의 단추에서 올라온 것이다. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<ol bind:this={list} {onkeydown}>
  {#each items as { title }, i (i)}
    <li>
      <button
        type="button"
        class:read={current !== null && i < current}
        aria-current={i === current ? 'true' : undefined}
        tabindex={i === stop ? 0 : -1}
        onclick={({ detail }) => {
          moved = null;
          onpick(i, detail > 0);
        }}
      >
        <span>{title}</span>
        {#if i === current}<small>{text('toc.current')}</small>{/if}
      </button>
    </li>
  {/each}
</ol>

<style>
  ol {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  /* 보이지 않는 줄은 그리지 않는다. 장이 수천 개인 책도 바로 열린다. */
  li {
    contain-intrinsic-block-size: auto 2.6rem;
    content-visibility: auto;
  }

  button {
    display: flex;
    width: 100%;
    align-items: center;
    gap: var(--space-8);
    padding: var(--space-8) var(--space-12);
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--fg);
    font-family: var(--font-body);
    font-size: var(--ui-lg);
    text-align: left;
  }

  button:hover {
    background: var(--hover);
  }

  /* 줄은 칸 밖을 그리지 않으므로 포커스 표시를 안쪽에 그린다. */
  button:focus-visible {
    outline-offset: -2px;
  }

  .read {
    color: var(--muted);
  }

  button[aria-current] {
    background: var(--hover);
    box-shadow: inset 3px 0 0 var(--accent);
    color: var(--accent);
    font-weight: 600;
  }

  span {
    flex: 1;
    overflow-wrap: anywhere;
  }

  small {
    flex: none;
    font-family: var(--font-ui);
    font-size: var(--ui-xs);
    font-weight: 400;
  }

  @media (forced-colors: active) {
    button[aria-current] {
      border-left: 3px solid Highlight;
    }
  }
</style>
