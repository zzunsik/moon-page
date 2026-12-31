<!-- 작품의 파일 순서(docs/DESIGN.md 7.7절). 끌기, 단추, Alt+↑/↓가 같은 일을 한다. -->
<script lang="ts">
  import { tick, untrack } from 'svelte';
  import type { Volume } from '../ipc/types/Volume';
  import { isActivation, notePress } from '../reader/press';
  import { keys } from '../state/keys.svelte';
  import { text } from '../strings/ko';
  import { moved, volumeStatus } from '../work-entries';
  import Icon from './Icon.svelte';

  interface Props {
    volumes: Volume[];
    labelledby: string;
    /** 순서를 저장한다. 끝나면 `volumes`가 새 순서다. */
    onreorder: (books: number[]) => Promise<unknown>;
    onopen: (book: number) => void;
    oninfo: (book: number) => void;
    /** 옮긴 파일을 찾았는지를 돌려준다. */
    onrelocate: (book: number) => Promise<boolean>;
  }

  let { volumes, labelledby, onreorder, onopen, oninfo, onrelocate }: Props = $props();

  /** 아직 저장되지 않은 순서. 저장이 끝나면 `volumes`를 따른다. */
  let draft = $state.raw<Volume[] | null>(null);
  let dragged = $state<{ book: number; offset: number } | null>(null);
  let announcement = $state('');
  let saving = false;
  let list: HTMLUListElement;
  /** 손잡이를 잡은 포인터와 그때의 순서, 잡은 곳에서 줄 위쪽까지의 거리. */
  let grab: { pointer: number; from: Volume[]; y: number } | null = null;

  const shown = $derived(draft ?? volumes);
  const indexOf = (book: number) => shown.findIndex(({ item }) => item.book === book);
  const rowOf = (book: number) => list.querySelector<HTMLElement>(`[data-volume="${book}"]`)!;

  // 목록을 다시 받으면 끌던 책이 없을 수 있다.
  $effect(() => {
    void volumes;
    untrack(cancel);
  });

  /** 순서를 바꿔 그린다. 줄이 옮겨지거나 단추가 꺼지면 초점을 잃으므로 다시 준다. */
  async function arrange(order: Volume[] | null) {
    const focused = document.activeElement;
    draft = order;
    await tick();
    if (!(focused instanceof HTMLElement) || !list?.contains(focused)) return;
    const off = focused.matches(':disabled');
    const place = off ? focused.closest('li')?.querySelector<HTMLElement>('.name') : focused;
    place?.focus({ preventScroll: true });
  }

  async function save() {
    if (saving) return;
    saving = true;
    // 저장하는 동안 또 옮겼으면 마지막 순서만 다시 저장한다.
    let sent: Volume[] | null = null;
    while (draft && draft !== sent) {
      sent = draft;
      await onreorder(sent.map(({ item }) => item.book));
    }
    saving = false;
    draft = null;
  }

  /** 누른 "다시 찾기"가 사라지므로 파일 이름으로 초점을 옮긴다. */
  async function relocate(book: number) {
    if (!(await onrelocate(book))) return;
    await tick();
    rowOf(book).querySelector<HTMLElement>('.name')?.focus();
  }

  function announce(book: number) {
    announcement = text('work.moved', { position: indexOf(book) + 1 });
  }

  async function move(book: number, step: -1 | 1) {
    const from = indexOf(book);
    const to = from + step;
    if (grab || to < 0 || to >= shown.length) return;
    const arranged = arrange(moved(shown, from, to));
    announce(book);
    void save();
    await arranged;
    rowOf(book).scrollIntoView({ block: 'nearest' });
  }

  function onkeydown(event: KeyboardEvent, book: number) {
    const action = keys.current.actionOf(event);
    if (action !== 'volume_up' && action !== 'volume_down') return;
    event.preventDefault();
    void move(book, action === 'volume_up' ? -1 : 1);
  }

  function start(event: PointerEvent, book: number) {
    if (event.button !== 0 || grab || saving) return;
    event.preventDefault();
    // 줄은 끄는 동안 DOM에서 옮겨져 포인터를 놓친다. 옮겨지지 않는 목록이 받는다.
    list.setPointerCapture(event.pointerId);
    const y = event.clientY - rowOf(book).getBoundingClientRect().top;
    grab = { pointer: event.pointerId, from: shown, y };
    dragged = { book, offset: 0 };
  }

  async function drag(event: PointerEvent) {
    if (!grab || !dragged || event.pointerId !== grab.pointer) return;
    // 놓은 것을 알지 못했다. 보이는 자리에 내려놓는다.
    if (!(event.buttons & 1)) return drop(event);
    const { book } = dragged;
    const from = indexOf(book);
    // 줄마다 높이가 다를 수 있다. 가운데를 지난 줄과 자리를 바꾼다.
    const middles = shown.map(({ item }) => {
      const { top, height } = rowOf(item.book).getBoundingClientRect();
      return top + height / 2;
    });
    let to = from;
    while (to > 0 && event.clientY < middles[to - 1]) to -= 1;
    while (to < shown.length - 1 && event.clientY > middles[to + 1]) to += 1;
    if (to !== from) {
      await arrange(moved(shown, from, to));
      if (!grab) return;
      rowOf(book).scrollIntoView({ block: 'nearest' });
    }
    dragged = { book, offset: event.clientY - grab.y - rowOf(book).getBoundingClientRect().top };
  }

  function drop({ pointerId }: PointerEvent) {
    if (!grab || !dragged || pointerId !== grab.pointer) return;
    const { from } = grab;
    const { book } = dragged;
    letGo();
    if (from.findIndex(({ item }) => item.book === book) !== indexOf(book)) announce(book);
    if (draft) void save();
  }

  function cancel() {
    if (!grab) return;
    letGo();
    void arrange(null);
  }

  function letGo() {
    const { pointer } = grab!;
    grab = null;
    dragged = null;
    if (list.hasPointerCapture(pointer)) list.releasePointerCapture(pointer);
  }

  function lost({ pointerId }: PointerEvent) {
    if (pointerId === grab?.pointer) cancel();
  }

  function onescape(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !grab) return;
    // 끄는 것만 그만두고 패널은 열어 둔다.
    event.stopImmediatePropagation();
    cancel();
  }
</script>

<svelte:window onkeydowncapture={onescape} onblur={cancel} />

<ul
  bind:this={list}
  class={{ dragging: dragged }}
  aria-labelledby={labelledby}
  onpointermove={(event) => void drag(event)}
  onpointerup={drop}
  onpointercancel={lost}
  onlostpointercapture={lost}
>
  {#each shown as volume, index (volume.item.book)}
    {const { item, file_name: name } = $derived(volume)}
    {const lifted = $derived(dragged?.book === item.book)}
    <!-- 줄 안의 단추에 초점이 있을 때 온 키를 받는다. -->
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <li
      data-volume={item.book}
      class={{ slot: lifted }}
      onkeydown={(event) => onkeydown(event, item.book)}
    >
      <div
        class={['row', { lifted }]}
        style:transform={lifted ? `translateY(${dragged!.offset}px)` : undefined}
      >
        <!-- 키보드로는 Alt+↑/↓와 단추로 옮긴다. -->
        <span class="grip" onpointerdown={(event) => start(event, item.book)} aria-hidden="true">
          <Icon name="grip" size={18} />
        </span>
        <span class="number">{index + 1}</span>
        <div class="file">
          <button
            class="name"
            type="button"
            aria-label={text('work.open', { name })}
            aria-describedby="{labelledby}-{item.book}"
            aria-keyshortcuts={keys.current.ariaKeys('volume_up', 'volume_down')}
            onmousedown={notePress}
            onclick={(event) => isActivation(event) && onopen(item.book)}
            ondblclick={() => onopen(item.book)}
          >
            {name}
          </button>
          <small id="{labelledby}-{item.book}" class={{ missing: item.missing }}>
            {item.missing ? text('library.status.missing') : volumeStatus(volume)}
          </small>
          {#if item.missing}
            <button
              class="relocate"
              type="button"
              aria-label={text('library.relocate.book', { title: name })}
              onclick={() => void relocate(item.book)}
            >
              {text('library.relocate')}
            </button>
          {/if}
        </div>
        <button
          class="tool"
          type="button"
          tabindex="-1"
          disabled={index === 0}
          aria-label={text('work.up', { name })}
          onclick={() => void move(item.book, -1)}
        >
          <Icon name="up" />
        </button>
        <button
          class="tool"
          type="button"
          tabindex="-1"
          disabled={index === shown.length - 1}
          aria-label={text('work.down', { name })}
          onclick={() => void move(item.book, 1)}
        >
          <Icon name="down" />
        </button>
        <button
          class="tool"
          type="button"
          aria-label={text('book.info.of', { title: name })}
          title={text('book.info')}
          onclick={() => oninfo(item.book)}
        >
          <Icon name="more" size={18} />
        </button>
      </div>
    </li>
  {/each}
</ul>
<p class="announcement" role="status">{announcement}</p>

<style>
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li {
    border: 1px solid transparent;
    border-top-color: var(--line);
  }

  li:first-child {
    border-top-color: transparent;
  }

  /* 놓으면 들어갈 자리. */
  .slot,
  .slot:first-child {
    border: 1px dashed var(--accent);
    border-radius: var(--radius-control);
  }

  .row {
    display: flex;
    align-items: center;
    gap: var(--space-4);
    padding: var(--space-8) 0;
    font-size: var(--ui-md);
  }

  .lifted {
    position: relative;
    z-index: 1;
    border-radius: var(--radius-tile);
    outline: 1px solid var(--accent);
    background: var(--panel);
    box-shadow: var(--shadow);
  }

  .grip {
    display: grid;
    width: 24px;
    height: 32px;
    flex: none;
    color: var(--muted);
    cursor: grab;
    place-items: center;
    touch-action: none;
  }

  .dragging,
  .lifted .grip {
    cursor: grabbing;
  }

  .number {
    min-width: 18px;
    flex: none;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }

  .file {
    min-width: 0;
    flex: 1;
  }

  button {
    padding: 0;
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: inherit;
    font: inherit;
  }

  .name {
    display: block;
    min-height: 24px;
    overflow-wrap: anywhere;
    text-align: left;
    word-break: keep-all;
  }

  /* 한 번 누르면 고르기만 한다. 눌린 것을 알 수 있게 줄을 칠한다. */
  .row:has(.name:focus) {
    border-radius: var(--radius-control);
    background: var(--hover);
  }

  .name:hover {
    text-decoration: underline;
    text-underline-offset: 3px;
  }

  small {
    display: block;
    color: var(--muted);
    font-size: var(--ui-xs);
  }

  .missing,
  .relocate {
    color: var(--accent);
  }

  .relocate {
    min-height: 24px;
    font-size: var(--ui-sm);
    text-decoration: underline;
    text-underline-offset: 3px;
  }

  .tool {
    display: grid;
    width: 26px;
    height: 26px;
    flex: none;
    color: var(--muted);
    place-items: center;
  }

  .tool:hover {
    background: var(--hover);
  }

  .tool:disabled {
    opacity: 0.45;
    pointer-events: none;
  }

  .announcement {
    position: absolute;
    overflow: hidden;
    width: 1px;
    height: 1px;
    margin: 0;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
