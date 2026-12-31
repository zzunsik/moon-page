<!--
  서재의 격자(docs/DESIGN.md 7.6절). 책 한 칸이 노드 서른 개쯤이라 1,000권을 모두 그리면 렌더러가 약 73MB를
  더 쓴다(#132). 그래서 책이 많으면 화면 근처의 줄만 그린다.
-->
<script lang="ts">
  import { flushSync, onMount, tick, untrack, type Snippet } from 'svelte';
  import type { LibraryItem } from '../ipc/types/LibraryItem';
  import { cellKey, CellHeights, cellsOf, rowsBetween, rowTops, type Place } from '../library-grid';
  import { isAtBottom } from '../reader/scroll-end';
  import { entryKey, isReading } from '../work-entries';

  interface Props {
    items: readonly LibraryItem[];
    /** 격자의 이름이 되는 제목의 id. */
    labelledby: string;
    /** 묶을 책을 고르는 중인지. 칸의 모양이 달라진다. */
    picking: boolean;
    /** 정보 패널을 연 책의 칸. 패널을 닫으면 초점이 돌아가므로 멀리 스크롤해도 그려 둔다. */
    opened: LibraryItem | undefined;
    /** 고른 칸의 이름(`entryKey`). Tab으로 들어오면 이 칸에 멈춘다. */
    selected: string | null;
    /** 칸이 초점을 받았다. */
    onreach: (item: LibraryItem) => void;
    card: Snippet<[LibraryItem, Place]>;
  }

  let { items, labelledby, picking, opened, selected, onreach, card }: Props = $props();

  /** 이만큼까지는 모두 그린다. 큰 창에서는 화면 근처만 그려도 이쯤 된다. */
  const DRAW_ALL = 100;

  let box: HTMLElement;
  let list: HTMLUListElement;

  /** 열의 수, 칸의 너비에 열 사이를 더한 값(px), 줄 사이(px). 격자를 그린 뒤 CSS가 정한 값을 읽는다. */
  let columns = $state(1);
  let pitch = $state(0);
  let gap = $state(0);
  /** 격자의 위쪽 끝에서 창의 위쪽 끝까지(px). */
  let scrolled = $state(0);
  let windowHeight = $state(window.innerHeight);
  /** 마지막으로 초점이 있던 칸. */
  let focused = $state<string | null>(null);

  const heights = new CellHeights();
  /** 잰 높이가 달라질 때마다 바꾼다. */
  let measured = $state(0);
  /** 높이를 잴 때의 글자 크기. */
  let textSize = '';
  /** 화면에 그려져 있는 열의 수. `columns`를 바꾸고 다시 그리기 전에는 서로 다르다. */
  let drawnColumns = 1;
  /** 마지막으로 맞춘 목록. */
  let settled: readonly LibraryItem[] | undefined;

  const indexes = $derived(new Map(items.map((item, index) => [entryKey(item), index])));
  /** Tab으로 멈추는 칸. 묶을 책을 고르는 동안에는 선택 대신 마지막으로 있던 칸이다. */
  const stop = $derived((picking ? indexes.get(focused ?? '') : indexes.get(selected ?? '')) ?? 0);
  /** 높이가 같은 칸끼리 같은 값. */
  const shapeOf = (item: LibraryItem) =>
    `${picking} ${item.missing} ${item.work !== undefined} ${isReading(item)}`;
  const tops = $derived.by(() => {
    void measured;
    const all = items.map((item) => heights.of(entryKey(item), shapeOf(item)));
    return rowTops(all, columns, gap);
  });
  const rows = $derived(tops.length - 1);

  // 위아래로 창 하나만큼 더 그린다. 빠르게 스크롤해도 빈 곳이 보이지 않게 하려는 것이다.
  const partial = $derived(items.length > DRAW_ALL);
  const near = $derived(
    partial ? rowsBetween(tops, scrolled - windowHeight, scrolled + 2 * windowHeight) : [0, rows],
  );
  const first = $derived(near[0]);
  const end = $derived(near[1]);

  /** 제자리에 둘 칸과, 마지막으로 보았을 때 창에서의 자리, 격자에서의 자리, 문서를 내린 만큼(px). */
  let held: { key: string; top: number; inGrid: number; scrollY: number } | null = null;

  const shown = $derived.by(() => {
    const rowOf = (key: string | null) => {
      const index = key === null ? undefined : indexes.get(key);
      return index === undefined ? [] : [Math.floor(index / columns)];
    };
    const kept = [
      // Home과 End로 갈 칸.
      ...[0, rows - 1],
      // 멀리 스크롤한 뒤에도 Tab으로 들어올 칸.
      Math.floor(stop / columns),
      // 초점이 있는 칸을 없애면 초점도 사라진다. 앞뒤 줄이 있어야 화살표가 다음 책으로 간다.
      ...rowOf(focused).flatMap((row) => [row - 1, row, row + 1]),
      ...rowOf(opened ? entryKey(opened) : null),
      // 열의 수나 책 목록이 바뀌면 이 칸이 옮겨 간 곳을 보고 스크롤한다.
      ...rowOf(held?.key ?? null),
    ];
    const visible = Array.from({ length: end - first }, (_, i) => first + i);
    return cellsOf([...visible, ...kept], columns, items.length);
  });

  function placeOf(index: number): Place {
    const row = Math.floor(index / columns);
    const at =
      row >= first && row < end ? null : { top: tops[row], left: (index % columns) * pitch };
    return { position: index + 1, count: items.length, at, stop: index === stop };
  }

  const cells = () => [...list.children] as HTMLElement[];

  function hold(cell: HTMLElement | undefined) {
    if (!cell) return null;
    const { top } = cell.getBoundingClientRect();
    const inGrid = top - box.getBoundingClientRect().top;
    return { key: cell.dataset.entry!, top, inGrid, scrollY: window.scrollY };
  }

  /** 제자리에 둘 칸을 고른다. 초점이 있던 칸이 보이면 그 칸이고, 아니면 보이는 첫 칸이다. */
  function pick() {
    const visible = cells().filter((cell) => {
      const { top, bottom } = cell.getBoundingClientRect();
      return bottom > 0 && top < window.innerHeight;
    });
    return hold(visible.find((cell) => cell.dataset.entry === focused) ?? visible[0]);
  }

  /**
   * 크기가 바뀐 것을 처음 재기 전에 독자가 스크롤했으면, 바뀌기 전의 배치에서 그 자리에 있던 칸을 고른다.
   * 옮겨 간 곳에 그려 둔 칸이 없을 수 있고, 있어도 줄이 새로 나뉘는 중이라 다른 칸이다(#161).
   * `tops`와 `columns`를 새로 정하기 전에 부른다.
   */
  function pickByOldRows() {
    const from = -box.getBoundingClientRect().top;
    // 줄 아래의 빈 곳만 걸친 줄은 보이는 줄이 아니다.
    const [row, after] = rowsBetween(tops, from + gap, from + windowHeight);
    const index = (focused === null ? undefined : indexes.get(focused)) ?? -1;
    const focusedRow = Math.floor(index / columns);
    const seen = focusedRow >= row && focusedRow < after;
    const item = items[seen ? index : row * columns];
    if (!item) return null;
    const inGrid = tops[seen ? focusedRow : row];
    return { key: entryKey(item), top: inGrid - from, inGrid, scrollY: window.scrollY };
  }

  /**
   * 앞에서 고른 칸이 옮겨 갔으면 창에서는 제자리에 있게 스크롤한다. `resized`면 줄의 자리가 모두 달라진다.
   * `relisted`면 `items`와 `tops`가 이미 새 목록의 것이라 바뀌기 전의 배치를 모른다.
   */
  function keepPlace(resized: boolean, relisted: boolean) {
    const before = held;
    const find = () => hold(cells().find((cell) => cell.dataset.entry === before?.key));
    const now = find();
    if (!before || !now) return resized && !relisted ? pickByOldRows() : pick();
    // 문서가 짧아지면 브라우저가 스크롤을 끝으로 당긴다. 격자 위가 바뀌면 격자의 위쪽 끝이 제자리에 있게 맞춘다.
    const pulled = now.scrollY < before.scrollY && isAtBottom(document.documentElement);
    const matched = Math.abs(now.top - now.inGrid - (before.top - before.inGrid)) < 1;
    // 열의 수를 바꿔 다시 그리는 사이의 스크롤은 브라우저가 옮긴 것이다. 크기와 목록이 함께 바뀌면 독자의 것과 가를
    // 수 없다. 두 경우 모두 앞에서 고른 칸을 그대로 둔다.
    const unclear = columns !== drawnColumns || (resized && relisted);
    const byReader = now.scrollY !== before.scrollY && !pulled && !matched && !unclear;
    if (byReader && resized) return pickByOldRows();
    // 독자가 스크롤한 만큼은 되돌리지 않는다.
    const moved = byReader ? now.inGrid - before.inGrid : now.top - before.top;
    // 첫 줄이 보이면 위에 가려진 줄이 없다. 브라우저의 스크롤 보정처럼 그대로 둔다.
    if (Math.abs(moved) >= 1 && now.inGrid > now.top) window.scrollBy(0, moved);
    if (byReader) return pick();
    const after = find()!;
    // 스크롤은 물리 픽셀에 맞춰진다. 남은 오차를 새 자리로 삼으면 되풀이할 때마다 조금씩 밀린다.
    return Math.abs(after.top - before.top) < 1 ? { ...after, top: before.top } : after;
  }

  /** 지금의 배치를 재서 그릴 줄을 정한다. 격자의 너비를 바꾼 뒤에는 바로 부른다. */
  export function settle(): void {
    const { gridTemplateColumns, columnGap, rowGap } = getComputedStyle(list);
    const tracks = gridTemplateColumns.split(' ');
    const { fontSize } = getComputedStyle(document.documentElement);
    // 처음 잴 때는 바뀌기 전의 배치가 없다.
    const resized = textSize !== '' && (fontSize !== textSize || tracks.length !== columns);
    if (fontSize !== textSize) heights.clear();
    textSize = fontSize;
    let changed = false;
    for (const cell of cells()) {
      const key = cell.dataset.entry!;
      const index = indexes.get(key);
      if (index === undefined) continue;
      const { height } = cell.getBoundingClientRect();
      changed = heights.note(key, shapeOf(items[index]), height) || changed;
    }
    held = keepPlace(resized, items !== settled);
    settled = items;
    columns = tracks.length;
    pitch = parseFloat(tracks[0]) + parseFloat(columnGap);
    gap = parseFloat(rowGap);
    if (changed) measured += 1;
    scrolled = -box.getBoundingClientRect().top;
    windowHeight = window.innerHeight;
  }

  $effect(() => {
    void [shown, tops];
    const drawn = columns;
    untrack(settle);
    drawnColumns = drawn;
  });

  onMount(() => {
    // 글자 크기나 스크롤 막대처럼 알려 주지 않고 바뀌는 것도 있다. 관찰하는 그 자리에서 다시 그리면
    // 관찰이 끝나지 않았다는 오류가 나므로 다음 프레임에 맞춘다.
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(settle);
    });
    observer.observe(box);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  });

  /** 칸을 그린다. 화면에서 멀면 그리지 않은 상태라 초점을 줄 수 없다. */
  export async function draw(item: LibraryItem): Promise<void> {
    focused = entryKey(item);
    await tick();
  }

  /** 그려 둔 칸을 창의 위쪽에서 `top`(px)에 둔다. 스크롤한 곳의 줄을 그려 재면 자리가 달라져 되풀이한다. */
  export async function place(item: LibraryItem, top: number): Promise<void> {
    const key = entryKey(item);
    for (let i = 0; i < 5; i += 1) {
      const cell = list && cells().find((each) => each.dataset.entry === key);
      if (!cell) return;
      const off = cell.getBoundingClientRect().top - top;
      if (Math.abs(off) < 1) return;
      const before = window.scrollY;
      window.scrollBy(0, off);
      // 문서의 끝이라 더 갈 수 없다.
      if (window.scrollY === before) return;
      settle();
      await tick();
    }
  }

  function onfocusin({ target }: FocusEvent) {
    const cell = (target as Element).closest('li');
    if (!cell?.dataset.entry) return;
    focused = cell.dataset.entry;
    held = null;
    const index = indexes.get(focused);
    if (index !== undefined) onreach(items[index]);
  }

  function onkeydown(event: KeyboardEvent) {
    const cell = (event.target as Element).closest('li');
    const from = indexes.get(cell?.dataset.entry ?? '');
    if (from === undefined) return;
    const to = cellKey(event, from, columns, items.length);
    if (to === null) return;
    // 끝에서 더 갈 곳이 없어도 화면이 따로 스크롤되지 않게 한다.
    event.preventDefault();
    const key = entryKey(items[to]);
    // 키를 누르고 있으면 다음 키가 바로 온다. 갈 칸과 그 앞뒤 줄을 먼저 그려야 초점이 끊기지 않는다.
    flushSync(() => (focused = key));
    const next = cells().find((each) => each.dataset.entry === key);
    // 칸이 다 보이게 하려고 브라우저의 스크롤 대신 맞춘다. 단추만 보이면 고른 표시가 잘린다.
    next?.querySelector<HTMLElement>('.open')?.focus({ preventScroll: true });
    next?.scrollIntoView({ block: 'nearest' });
  }
</script>

<svelte:window onscroll={settle} onresize={settle} />

<div class={['grid', { partial }]} bind:this={box}>
  <div style:height="{tops[first]}px"></div>
  <!-- 화살표는 칸의 단추에서 올라온 것이다. -->
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <ul class={{ picking }} aria-labelledby={labelledby} bind:this={list} {onfocusin} {onkeydown}>
    {#each shown as index (entryKey(items[index]))}
      {@render card(items[index], placeOf(index))}
    {/each}
  </ul>
  <div style:height="{tops[rows] - tops[end]}px"></div>
</div>

<style>
  /* 흐름에서 뺀 칸의 기준이다. 늘 두면 정보 패널을 열 때 표지의 글자가 그려지는 모양이 달라진다. */
  .partial {
    position: relative;
  }

  /*
   * 격자 안에서 줄이 바뀐 것은 스크립트가 맞춘다. 브라우저의 스크롤 보정은 격자의 위쪽 끝만 보고, 띠가 뜨는 것처럼
   * 격자 위에서 바뀐 것을 맞춘다.
   */
  .grid > * {
    overflow-anchor: none;
  }

  ul {
    display: grid;
    /* 줄에 맞춰 늘어나면 칸마다의 높이를 잴 수 없다. */
    align-items: start;
    margin: 0;
    padding: 0;
    gap: 30px 34px;
    grid-template-columns: repeat(auto-fill, 148px);
    list-style: none;
  }

  /* 화살표로 옮긴 칸의 둘레 선까지 창 안에 들어온다. */
  ul > :global(li) {
    scroll-margin: var(--space-16);
  }

  /* 고르는 동안에는 위에 붙은 막대가 칸을 가리지 않게 그만큼 더 내린다. */
  .picking > :global(li) {
    scroll-margin-top: 6rem;
  }
</style>
