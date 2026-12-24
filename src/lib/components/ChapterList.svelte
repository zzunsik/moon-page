<!-- 목차의 줄(docs/DESIGN.md 7.4절). 장이 수천 개여도 Tab으로는 한 번만 멈춘다. -->
<script lang="ts">
  import { flushSync, onMount } from 'svelte';
  import type { TocItem } from '../ipc/types/TocItem';
  import { holdRow } from '../reader/hold-row';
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

  /** 한 줄의 최소 높이(px)보다 조금 작은 값. */
  const MIN_ROW = 32;

  let list: HTMLOListElement;
  /** 화살표로 옮긴 줄. 옮기지 않았으면 읽는 장이다. */
  let moved = $state<number | null>(null);
  const stop = $derived(Math.min(moved ?? current ?? 0, items.length - 1));

  /** 모든 줄을 그리는지. 처음에는 보이는 곳 근처의 줄만 그린다. */
  let whole = $state(false);

  const rowAt = (index: number) => list.children[index]?.querySelector('button');

  onMount(() => {
    // 브라우저는 보이는 곳에서 창 높이의 1.5배 안에 있는 줄까지 그린다. 그 줄들이 열린 뒤에야 추정 높이에서
    // 실제 높이로 바뀌면, 가운데로 맞춘 자리가 어긋나기도 한다(#108). 그래서 먼저 실제 높이로 배치한다.
    // 줄마다 클래스를 묶으면 5,000줄을 모두 견주느라 늦어져, 가까운 줄에만 바로 적는다.
    const near = Math.ceil((window.innerHeight * 2) / MIN_ROW);
    for (let i = Math.max(0, stop - near); i <= stop + near && i < items.length; i++) {
      (list.children[i] as HTMLElement).style.contentVisibility = 'visible';
    }
    return holdRow(list, () => rowAt(stop));
  });

  /**
   * Tab이 갈 곳을 찾는 브라우저는 지나는 줄마다 초점을 받을 수 있는지 본다. 그린 적 없는 줄이면 그때마다
   * 화면을 다시 배치해, 5,000줄에서 수십 초 멈춘다(#175). 그래서 먼저 모든 줄을 그려 한 번만 배치한다.
   * 탭이나 본문에서 목록으로 들어올 때도 줄을 지나므로 창에서 듣는다.
   */
  function beforeTab({ key }: KeyboardEvent) {
    if (key !== 'Tab' || whole) return;
    const scroller = list.closest<HTMLElement>('.content')!;
    const { top } = scroller.getBoundingClientRect();
    const seen = [...list.children].find((row) => row.getBoundingClientRect().bottom > top);
    const before = seen?.getBoundingClientRect().top ?? 0;
    flushSync(() => (whole = true));
    // 스크롤 보정이 꺼져 있으면 holdRow가 읽는 장을 다시 가운데에 둔다.
    if (!seen || scroller.style.overflowAnchor === 'none') return;
    // 위의 줄이 추정 높이에서 실제 높이로 바뀐 만큼 옮긴다. 브라우저의 보정은 이때 빠지기도 한다.
    scroller.scrollTop += seen.getBoundingClientRect().top - before;
  }

  function onkeydown(event: KeyboardEvent) {
    const to = rowKey(event, stop, items.length);
    if (to === null) return;
    event.preventDefault();
    moved = to;
    rowAt(to)?.focus();
  }
</script>

<svelte:window onkeydown={beforeTab} />

<!-- 화살표는 줄의 단추에서 올라온 것이다. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<ol bind:this={list} class={{ whole }} {onkeydown}>
  {#each items as { title }, i (i)}
    <li>
      <button
        type="button"
        class={{ read: current !== null && i < current }}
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

  /*
   * 보이지 않는 줄은 그리지 않는다. 장이 수천 개인 책도 바로 열린다.
   * list-item으로 두면 줄을 그릴 때마다 쓰지도 않는 번호를 처음부터 세어, 5,000줄에서 0.2초가 더 걸린다.
   */
  li {
    display: block;
    contain-intrinsic-block-size: auto 2.6rem;
    content-visibility: auto;
  }

  .whole li {
    content-visibility: visible;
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
