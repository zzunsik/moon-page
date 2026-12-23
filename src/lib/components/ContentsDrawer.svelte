<!-- 왼쪽 목차 서랍(docs/DESIGN.md 7.4절). -->
<script lang="ts" module>
  export type DrawerTab = 'toc' | 'bookmarks';
</script>

<script lang="ts">
  import type { Bookmark } from '../ipc/types/Bookmark';
  import type { SeekTo } from '../ipc/types/SeekTo';
  import type { Contents } from '../reader/book.svelte';
  import { text } from '../strings/ko';
  import BookmarkList from './BookmarkList.svelte';
  import ChapterList from './ChapterList.svelte';
  import SidePanel from './SidePanel.svelte';
  import Tabs from './Tabs.svelte';

  interface Props {
    /** 책 제목. */
    title: string;
    toc: Contents | 'pending' | 'failed';
    /** 지금 읽는 장의 번호. */
    current: number | null;
    /** 아직 받지 못했으면 `null`이다. */
    bookmarks: readonly Bookmark[] | null;
    /** 지금 읽는 자리의 원본 바이트. */
    byte: number;
    tab: DrawerTab;
    /** 너비 px. */
    width: number;
    /** 작은 창이라 본문을 덮는지. */
    covering: boolean;
    /** 고른 곳으로 간다. `byMouse`는 키보드가 아니라 마우스로 골랐는지다. */
    onpick: (to: SeekTo, byMouse: boolean) => void;
    onremove: (bookmark: Bookmark) => Promise<void>;
    onclose: (byMouse: boolean) => void;
  }

  let {
    title,
    toc,
    current,
    bookmarks,
    byte,
    tab = $bindable(),
    width,
    covering,
    onpick,
    onremove,
    onclose,
  }: Props = $props();

  const id = $props.id();
  const count = $derived(bookmarks?.length.toLocaleString('ko'));
  const tabList = $derived([
    { id: 'toc', label: text('reader.toc') },
    {
      id: 'bookmarks',
      label: count === undefined ? text('reader.bookmark') : text('bookmark.tab', { count }),
    },
  ] as const);
</script>

{#snippet tabs()}
  <Tabs label={title} tabs={tabList} selected={tab} controls={id} onselect={(id) => (tab = id)} />
{/snippet}

{#snippet footer()}
  {#if typeof toc === 'object'}
    {text(`toc.${toc.kind}`, { count: toc.items.length.toLocaleString('ko') })}
  {/if}
{/snippet}

<SidePanel
  {title}
  side="left"
  {width}
  {covering}
  {onclose}
  {tabs}
  footer={tab === 'toc' && typeof toc === 'object' ? footer : undefined}
>
  <div {id} role="tabpanel" aria-label={text(tab === 'toc' ? 'reader.toc' : 'reader.bookmark')}>
    {#if tab === 'bookmarks'}
      {#if bookmarks?.length}
        <BookmarkList
          items={bookmarks}
          {toc}
          {byte}
          onpick={({ byte }, byMouse) => onpick({ byte }, byMouse)}
          {onremove}
        />
      {:else if bookmarks}
        <p>{text('bookmark.empty')}</p>
      {/if}
    {:else if typeof toc === 'object'}
      <ChapterList
        items={toc.items}
        {current}
        onpick={(chapter, byMouse) => onpick({ chapter }, byMouse)}
      />
    {:else}
      <p role="status">{text(`toc.${toc}`)}</p>
    {/if}
  </div>
</SidePanel>

<style>
  p {
    margin: var(--space-8) var(--space-12);
    color: var(--muted);
    font-size: var(--ui-md);
    word-break: keep-all;
  }
</style>
