<!-- 왼쪽 목차 서랍(docs/DESIGN.md 7.4·7.5절). -->
<script lang="ts" module>
  export type DrawerTab = 'toc' | 'search' | 'bookmarks';
</script>

<script lang="ts">
  import type { Bookmark } from '../ipc/types/Bookmark';
  import type { SeekTo } from '../ipc/types/SeekTo';
  import type { Contents } from '../reader/book.svelte';
  import type { BookSearch } from '../reader/search.svelte';
  import { keys } from '../state/keys.svelte';
  import { keyAsObject, text } from '../strings/ko';
  import BookmarkList from './BookmarkList.svelte';
  import ChapterList from './ChapterList.svelte';
  import SearchPanel from './SearchPanel.svelte';
  import SidePanel from './SidePanel.svelte';
  import Tabs from './Tabs.svelte';

  interface Props {
    /** 책 제목. */
    title: string;
    toc: Contents | 'pending' | 'failed';
    /** 지금 읽는 장의 번호. */
    current: number | null;
    search: BookSearch;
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
    /** 검색 결과를 고른다. */
    onfound: (index: number, byMouse: boolean) => void;
    onremove: (bookmark: Bookmark) => Promise<void>;
    onclose: (byMouse: boolean) => void;
    /** 닫힐 때 초점을 연 단추로 돌려줄지. */
    returnsFocus: () => boolean;
  }

  let {
    title,
    toc,
    current,
    search,
    bookmarks,
    byte,
    tab = $bindable(),
    width,
    covering,
    onpick,
    onfound,
    onremove,
    onclose,
    returnsFocus,
  }: Props = $props();

  const id = $props.id();
  const bookmarkKey = $derived(keys.current.keyText('bookmark'));
  const count = $derived(bookmarks?.length.toLocaleString('ko'));
  const tabList = $derived([
    { id: 'toc', label: text('reader.toc') },
    { id: 'search', label: text('search.tab') },
    {
      id: 'bookmarks',
      label: count === undefined ? text('reader.bookmark') : text('bookmark.tab', { count }),
    },
  ] as const);
  const names = { toc: 'reader.toc', search: 'search.tab', bookmarks: 'reader.bookmark' } as const;

  let searchPanel = $state<SearchPanel>();

  /** 검색 탭이 열려 있으면 검색 칸으로 간다. */
  export function focusSearch(): void {
    searchPanel?.focus();
  }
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
  {returnsFocus}
  {tabs}
  footer={tab === 'toc' && typeof toc === 'object' ? footer : undefined}
>
  <div {id} role="tabpanel" aria-label={text(names[tab])} class={{ fill: tab === 'search' }}>
    {#if tab === 'search'}
      <SearchPanel bind:this={searchPanel} {search} {toc} onpick={onfound} />
    {:else if tab === 'bookmarks'}
      {#if bookmarks?.length}
        <BookmarkList
          items={bookmarks}
          {toc}
          {byte}
          onpick={({ byte }, byMouse) => onpick({ byte }, byMouse)}
          {onremove}
        />
      {:else if bookmarks}
        <p>
          {bookmarkKey === null
            ? text('bookmark.empty.no_key')
            : text('bookmark.empty', { key: keyAsObject(bookmarkKey) })}
        </p>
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
  /* 결과의 줄만 스크롤하고 검색 칸은 자리를 지킨다. */
  .fill {
    height: 100%;
  }

  p {
    margin: var(--space-8) var(--space-12);
    color: var(--muted);
    font-size: var(--ui-md);
    word-break: keep-all;
  }
</style>
