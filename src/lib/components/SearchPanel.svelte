<!-- 서랍의 검색 탭(docs/DESIGN.md 7.5절). -->
<script lang="ts">
  import { onMount } from 'svelte';
  import type { Contents } from '../reader/book.svelte';
  import { winsOverControl } from '../reader/keys';
  import type { BookSearch } from '../reader/search.svelte';
  import { text } from '../strings/ko';
  import Button from './Button.svelte';
  import Icon from './Icon.svelte';
  import SearchResults from './SearchResults.svelte';
  import TextField from './TextField.svelte';
  import ToolbarButton from './ToolbarButton.svelte';

  interface Props {
    search: BookSearch;
    toc: Contents | 'pending' | 'failed';
    /** 결과를 고른다. `byMouse`는 키보드가 아니라 마우스로 골랐는지다. */
    onpick: (index: number, byMouse: boolean) => void;
  }

  let { search, toc, onpick }: Props = $props();

  let field: TextField;
  let results = $state<SearchResults>();

  const count = $derived(search.hits.length.toLocaleString('ko'));
  const status = $derived.by(() => {
    switch (search.status) {
      case 'idle':
        return '';
      case 'searching':
        return text('search.searching');
      case 'stopped':
        return text('search.stopped', { count });
      case 'done':
        return search.hits.length === 0 ? text('search.none') : text('search.done', { count });
    }
  });

  /** 바로 새 말을 쓸 수 있게 검색 칸으로 간다. */
  export function focus(): void {
    field.focus();
    field.select();
  }

  onMount(() => {
    // 탭을 화살표로 고르는 중이면 초점을 빼앗지 않는다.
    if (!document.activeElement?.closest('[role="tablist"]')) focus();
  });

  function onsubmit(event: SubmitEvent) {
    event.preventDefault();
    search.start();
    if (search.problem !== null) field.focus();
  }

  function oninput() {
    search.problem = null;
    // 칸을 비우면 본문의 강조도 지운다.
    if (search.query === '') search.clear();
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.key !== 'ArrowDown' || event.isComposing || search.hits.length === 0) return;
    if (winsOverControl(event)) return;
    event.preventDefault();
    results?.focus();
  }
</script>

<div class="search">
  <!-- 화살표는 글자 칸에서 올라온 것이다. -->
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <form {onsubmit} {onkeydown}>
    <TextField
      bind:this={field}
      bind:value={search.query}
      label={text('search.query')}
      hideLabel
      error={search.problem}
      {oninput}
    />
    <Button type="submit">{text('search.start')}</Button>
  </form>
  <div class={['status', { empty: search.status === 'idle' }]}>
    <!-- 개수는 자주 바뀌어, 찾는 동안에는 화면 읽기 프로그램이 읽는 글에 넣지 않는다. -->
    <p>
      <span role="status">{status}</span>
      {#if search.status === 'searching'}{text('search.count', { count })}{/if}
    </p>
    {#if search.status === 'searching'}
      <Button kind="ghost" onclick={() => search.cancel()}>{text('action.cancel')}</Button>
    {/if}
    {#if search.hits.length > 0}
      <ToolbarButton
        label={text('search.prev')}
        shortcut="prev_result"
        data-repeats
        onclick={() => search.step('prev')}
      >
        {#snippet icon()}<Icon name="up" size={18} />{/snippet}
      </ToolbarButton>
      <ToolbarButton
        label={text('search.next')}
        shortcut="next_result"
        data-repeats
        onclick={() => search.step('next')}
      >
        {#snippet icon()}<Icon name="down" size={18} />{/snippet}
      </ToolbarButton>
    {/if}
  </div>
  {#if search.hits.length > 0}
    <SearchResults bind:this={results} hits={search.hits} picked={search.picked} {toc} {onpick} />
  {/if}
  {#if search.truncated}<p class="end">{text('search.truncated')}</p>{/if}
</div>

<style>
  .search {
    display: flex;
    height: 100%;
    flex-direction: column;
  }

  form {
    display: grid;
    flex: none;
    align-items: start;
    padding: var(--space-4) var(--space-12);
    gap: var(--space-8);
    grid-template-columns: 1fr auto;
  }

  .status {
    display: flex;
    min-height: 36px;
    flex: none;
    align-items: center;
    padding: 0 var(--space-12);
  }

  .status.empty {
    min-height: 0;
  }

  p {
    flex: 1;
    margin: 0;
    color: var(--muted);
    font-size: var(--ui-md);
    font-variant-numeric: tabular-nums;
    word-break: keep-all;
  }

  .end {
    flex: none;
    padding: var(--space-8) var(--space-12);
    border-top: 1px solid var(--line);
  }
</style>
