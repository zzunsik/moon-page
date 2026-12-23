<!-- 왼쪽 목차 서랍(docs/DESIGN.md 7.4·7.5절). -->
<script lang="ts" module>
  export type DrawerTab = 'toc' | 'search';
</script>

<script lang="ts">
  import type { Contents } from '../reader/book.svelte';
  import type { BookSearch } from '../reader/search.svelte';
  import { text } from '../strings/ko';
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
    tab: DrawerTab;
    /** 너비 px. */
    width: number;
    /** 작은 창이라 본문을 덮는지. */
    covering: boolean;
    /** 고른 장으로 간다. */
    onpick: (chapter: number) => void;
    /** 검색 결과를 고른다. `byMouse`는 키보드가 아니라 마우스로 골랐는지다. */
    onfound: (index: number, byMouse: boolean) => void;
    onclose: () => void;
  }

  let {
    title,
    toc,
    current,
    search,
    tab = $bindable(),
    width,
    covering,
    onpick,
    onfound,
    onclose,
  }: Props = $props();

  const id = $props.id();
  const tabList = [
    { id: 'toc', label: text('reader.toc') },
    { id: 'search', label: text('search.tab') },
  ] as const;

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
  {tabs}
  footer={tab === 'toc' && typeof toc === 'object' ? footer : undefined}
>
  <div
    {id}
    role="tabpanel"
    aria-label={text(tab === 'toc' ? 'reader.toc' : 'search.tab')}
    class:fill={tab === 'search'}
  >
    {#if tab === 'search'}
      <SearchPanel bind:this={searchPanel} {search} {toc} onpick={onfound} />
    {:else if typeof toc === 'object'}
      <ChapterList items={toc.items} {current} {onpick} />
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
