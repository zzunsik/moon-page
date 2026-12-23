<!-- 왼쪽 목차 서랍(docs/DESIGN.md 7.4절). -->
<script lang="ts">
  import type { Contents } from '../reader/book.svelte';
  import { text } from '../strings/ko';
  import ChapterList from './ChapterList.svelte';
  import SidePanel from './SidePanel.svelte';
  import Tabs from './Tabs.svelte';

  interface Props {
    /** 책 제목. */
    title: string;
    toc: Contents | 'pending' | 'failed';
    /** 지금 읽는 장의 번호. */
    current: number | null;
    /** 너비 px. */
    width: number;
    /** 작은 창이라 본문을 덮는지. */
    covering: boolean;
    /** 고른 장으로 간다. */
    onpick: (chapter: number) => void;
    onclose: () => void;
  }

  let { title, toc, current, width, covering, onpick, onclose }: Props = $props();

  const id = $props.id();
  const tabList = [{ id: 'toc', label: text('reader.toc') }] as const;
  let tab = $state<(typeof tabList)[number]['id']>('toc');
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
  footer={typeof toc === 'object' ? footer : undefined}
>
  <div {id} role="tabpanel" aria-label={text('reader.toc')}>
    {#if typeof toc === 'object'}
      <ChapterList items={toc.items} {current} {onpick} />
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
