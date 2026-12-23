<!-- 목차의 줄(docs/DESIGN.md 7.4절). 장이 수천 개여도 Tab으로는 한 번만 멈춘다. -->
<script lang="ts">
  import { onMount } from 'svelte';
  import type { TocItem } from '../ipc/types/TocItem';
  import { text } from '../strings/ko';

  interface Props {
    items: readonly TocItem[];
    /** 지금 읽는 장의 번호. */
    current: number | null;
    onpick: (chapter: number) => void;
  }

  let { items, current, onpick }: Props = $props();

  /** PgUp·PgDn이 한 번에 옮기는 줄 수. */
  const PAGE = 10;
  /** 한 줄의 최소 높이(px)보다 조금 작은 값. */
  const MIN_ROW = 32;

  let list: HTMLOListElement;
  /** 화살표로 옮긴 줄. 옮기지 않았으면 읽는 장이다. */
  let moved = $state<number | null>(null);
  const stop = $derived(Math.min(moved ?? current ?? 0, items.length - 1));

  const rowAt = (index: number) => list.children[index]?.querySelector('button');

  onMount(() => {
    // 브라우저는 보이는 곳에서 창 높이의 1.5배 안에 있는 줄까지 그린다. 그 줄들이 열린 뒤에야 추정 높이에서
    // 실제 높이로 바뀌면, 가운데로 맞춘 자리가 어긋나기도 한다(#108). 그래서 먼저 실제 높이로 배치한다.
    // 줄마다 클래스를 묶으면 5,000줄을 모두 견주느라 늦어져, 가까운 줄에만 바로 적는다.
    const near = Math.ceil((window.innerHeight * 2) / MIN_ROW);
    for (let i = Math.max(0, stop - near); i <= stop + near && i < items.length; i++) {
      (list.children[i] as HTMLElement).style.contentVisibility = 'visible';
    }
    const panel = list.closest('aside')!;
    const scroller = list.closest<HTMLElement>('.content')!;
    let row = rowAt(stop);
    /** 우리가 맞춘 스크롤 자리. */
    let placed = 0;

    const center = () => {
      const now = rowAt(stop);
      // 열 때의 줄에 둔 초점은 읽는 장을 따라간다. 남겨 두면 보이지 않는 곳에 있게 된다.
      const follow = now !== row && document.activeElement === row;
      row = now;
      if (follow) row?.focus({ preventScroll: true });
      // 줄이 목록보다 길면 가운데로 맞출 때 장 이름의 첫머리가 잘린다.
      const long = row && row.offsetHeight > scroller.clientHeight;
      row?.scrollIntoView({ block: long ? 'start' : 'center' });
      placed = scroller.scrollTop;
    };

    /** 스크롤이나 초점이 우리가 맞춘 자리에서 벗어났는지. */
    const left = () => {
      const focused = document.activeElement;
      if (focused !== row && list.contains(focused)) return true;
      // 목록이 짧아지면 브라우저가 스크롤을 끝으로 당긴다. 독자가 옮긴 것이 아니다.
      const end = scroller.scrollHeight - scroller.clientHeight;
      return Math.abs(scroller.scrollTop - Math.min(placed, end)) > 1;
    };

    // 글자나 창의 크기가 바뀌면 줄의 높이도 바뀐다. 독자가 자리를 옮기기 전까지는 읽는 장을 가운데에 둔다.
    // 브라우저의 스크롤 보정에 맡기면 그때그때 다른 자리에 멈춘다(#108). 그동안은 보정을 꺼 둔다.
    // 켜 두면 보정이 옮긴 자리를 독자가 옮긴 것과 구분할 수 없다.
    scroller.style.overflowAnchor = 'none';
    const observer = new ResizeObserver(() => (left() ? release() : center()));
    const holding = new AbortController();
    const release = () => {
      observer.disconnect();
      holding.abort();
      scroller.style.overflowAnchor = '';
    };
    // 화면 읽기 프로그램은 키나 휠 없이 초점과 스크롤을 옮긴다. 무엇으로 옮겼는지가 아니라 옮겨졌는지를 본다.
    const check = () => {
      if (left()) release();
    };
    scroller.addEventListener('scroll', check, { passive: true, signal: holding.signal });
    list.addEventListener('focusin', check, { signal: holding.signal });

    center();
    // 목차를 기다리는 동안 서랍 안의 다른 곳으로 옮긴 초점은 빼앗지 않는다.
    if (!panel.contains(document.activeElement)) row?.focus({ preventScroll: true });
    observer.observe(list);
    observer.observe(panel);
    return release;
  });

  function onkeydown(event: KeyboardEvent) {
    if (event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return;
    const to = {
      ArrowUp: stop - 1,
      ArrowDown: stop + 1,
      PageUp: stop - PAGE,
      PageDown: stop + PAGE,
      Home: 0,
      End: items.length - 1,
    }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    moved = Math.max(0, Math.min(items.length - 1, to));
    rowAt(moved)?.focus();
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
        onclick={() => {
          moved = null;
          onpick(i);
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
