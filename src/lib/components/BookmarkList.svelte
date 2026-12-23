<!-- 북마크 탭의 줄(docs/DESIGN.md 7.4절). 몇 개든 Tab으로는 고른 줄의 두 단추에만 멈춘다. -->
<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import type { Bookmark } from '../ipc/types/Bookmark';
  import type { Contents } from '../reader/book.svelte';
  import { chapterAt } from '../reader/chapters';
  import { rowKey } from '../reader/keys';
  import { text } from '../strings/ko';
  import Icon from './Icon.svelte';

  interface Props {
    items: readonly Bookmark[];
    toc: Contents | 'pending' | 'failed';
    /** 지금 읽는 자리의 원본 바이트. */
    byte: number;
    /** `byMouse`는 키보드가 아니라 마우스로 골랐는지다. */
    onpick: (bookmark: Bookmark, byMouse: boolean) => void;
    onremove: (bookmark: Bookmark) => Promise<void>;
  }

  let { items, toc, byte, onpick, onremove }: Props = $props();

  /**
   * 이보다 짧은 사이에 이어 누른 것은 한 번으로 본다(ms). Windows가 두 번 누르기로 보는 기본 시간이다.
   * https://learn.microsoft.com/windows/win32/api/winuser/nf-winuser-setdoubleclicktime
   */
  const SAME_PRESS_MS = 500;

  let list: HTMLOListElement;
  /** 화살표로 옮긴 줄. 옮기지 않았으면 읽는 자리 바로 앞의 북마크다. */
  let moved = $state<number | null>(null);
  const stop = $derived(Math.min(moved ?? chapterAt(items, byte) ?? 0, items.length - 1));

  const buttonAt = (index: number, kind: string) =>
    list?.children[index]?.querySelector<HTMLElement>(`.${kind}`);

  function chapterOf(bookmark: Bookmark): string | null {
    if (toc === 'pending') return text('reader.pending');
    if (toc === 'failed') return null;
    const chapter = chapterAt(toc.items, bookmark.byte);
    return chapter === null ? null : toc.items[chapter].title;
  }

  onMount(() => {
    const row = buttonAt(stop, 'go');
    row?.scrollIntoView({ block: 'center' });
    // 탭을 화살표로 고르는 중이면 초점을 빼앗지 않는다.
    if (!list.closest('aside')?.contains(document.activeElement)) {
      row?.focus({ preventScroll: true });
    }
  });

  /** 마지막으로 삭제 단추를 누르기 시작했거나 줄이 바뀐 때. */
  let settled = -Infinity;
  /** 지금 누르고 있는 것을 누르기 시작한 때. */
  let pressed: number | null = null;

  // 줄을 지우면 다음 줄의 단추가 포인터와 초점 아래로 온다. 되돌릴 수 없으니 보고 누른 것만 듣는다.
  let shown = untrack(() => items);
  $effect(() => {
    if (items === shown) return;
    shown = items;
    settled = performance.now();
    pressed = null;
  });

  /** 앞의 누름에 이어진 것이 아니라 새로 누른 것인지. */
  function isNewPress({ detail, timeStamp }: MouseEvent): boolean {
    // 화면 읽기 프로그램은 누르기 시작한 것을 알리지 않고 click만 보낸다.
    const at = pressed ?? timeStamp;
    const fresh = detail <= 1 && at - settled >= SAME_PRESS_MS;
    pressed = null;
    settled = Math.max(settled, at);
    return fresh;
  }

  function onkeydown(event: KeyboardEvent) {
    if ((event.key === 'Enter' || event.key === ' ') && onRemove(event)) {
      // 누르고 있는 키가 지운 뒤 초점을 받은 다음 줄까지 누르지 않게 한다.
      if (event.repeat) event.preventDefault();
      else pressed = event.timeStamp;
      return;
    }
    const to = rowKey(event, stop, items.length);
    if (to === null) return;
    event.preventDefault();
    moved = to;
    buttonAt(to, onRemove(event) ? 'remove' : 'go')?.focus();
  }

  const onRemove = ({ target }: Event) => (target as Element).closest('.remove') !== null;

  async function remove(index: number, byMouse: boolean) {
    const drawer = list.closest('aside');
    await onremove(items[index]);
    await tick();
    // 지운 줄에 있던 초점은 갈 곳을 잃는다. 마우스로 지웠으면 본문의 키가 되게 그대로 둔다.
    if (byMouse || document.activeElement !== document.body) return;
    moved = Math.max(0, Math.min(index, items.length - 1));
    const tab = drawer?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    (buttonAt(moved, 'remove') ?? tab)?.focus();
  }
</script>

<!-- 화살표는 줄의 단추에서 올라온 것이다. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<ol
  bind:this={list}
  {onkeydown}
  onpointerdown={({ timeStamp }) => {
    pressed = timeStamp;
  }}
>
  {#each items as bookmark, i (bookmark.id)}
    {@const chapter = chapterOf(bookmark)}
    <li>
      <button
        class="go"
        type="button"
        tabindex={i === stop ? 0 : -1}
        onclick={({ detail }) => {
          moved = i;
          onpick(bookmark, detail > 0);
        }}
      >
        {#if chapter !== null}<small>{chapter}</small>{/if}
        <span>{bookmark.snippet}</span>
      </button>
      <button
        class="remove"
        type="button"
        aria-label={text('bookmark.remove', { snippet: bookmark.snippet })}
        title={text('bookmark.remove.short')}
        tabindex={i === stop ? 0 : -1}
        onclick={(event) => {
          if (isNewPress(event)) void remove(i, event.detail > 0);
        }}
      >
        <Icon name="close" size={16} />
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

  /* 목차와 달리 몇 줄 되지 않아 보이지 않는 줄도 그린다. */
  li {
    display: flex;
    align-items: center;
  }

  button {
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--fg);
  }

  button:hover {
    background: var(--hover);
  }

  /* 두 단추가 붙어 있어 포커스 표시를 안쪽에 그린다. */
  button:focus-visible {
    outline-offset: -2px;
  }

  .go {
    display: grid;
    min-width: 0;
    flex: 1;
    gap: var(--space-4);
    padding: var(--space-8) var(--space-12);
    font-family: var(--font-body);
    font-size: var(--ui-lg);
    overflow-wrap: anywhere;
    text-align: left;
  }

  small {
    color: var(--muted);
    font-family: var(--font-ui);
    font-size: var(--ui-sm);
  }

  .remove {
    display: grid;
    width: 32px;
    height: 32px;
    flex: none;
    padding: 0;
    color: var(--muted);
    place-items: center;
  }
</style>
