<!-- 서재 격자의 책 한 칸(docs/DESIGN.md 7.6절, 8장). -->
<script lang="ts">
  import type { LibraryItem } from '../ipc/types/LibraryItem';
  import { percentOf, statusText } from '../reading-status';
  import { text } from '../strings/ko';
  import Cover from './Cover.svelte';
  import Icon from './Icon.svelte';

  interface Props {
    item: LibraryItem;
    /** 여는 단추의 id. */
    buttonId: string;
    /** 이 책의 정보 패널이 열려 있는지. */
    infoOpen: boolean;
    onopen: () => void;
    onrelocate: () => void;
    oninfo: () => void;
  }

  let { item, buttonId, infoOpen, onopen, onrelocate, oninfo }: Props = $props();

  const percent = $derived(percentOf(item));
  const reading = $derived(item.last_opened_at !== null && percent !== null && percent < 100);
</script>

<li>
  <button class="open" id={buttonId} type="button" onclick={onopen}>
    <Cover book={item.book} title={item.title} author={item.author} faded={item.missing} />
    <span class="title" title={item.title}>{item.title}</span>
    {#if item.missing}
      <span class="status warning">{text('library.status.missing')}</span>
    {:else}
      <span class="status">{statusText(item)}</span>
      {#if reading}<span class="bar"><i style:width="{percent}%"></i></span>{/if}
    {/if}
  </button>
  <button
    class="info"
    type="button"
    aria-label={text('book.info.of', { title: item.title })}
    aria-expanded={infoOpen}
    title={text('book.info')}
    onclick={oninfo}
  >
    <Icon name="more" size={18} />
  </button>
  {#if item.missing}
    <button
      class="relocate"
      type="button"
      aria-label={text('library.relocate.book', { title: item.title })}
      onclick={onrelocate}
    >
      {text('library.relocate')}
    </button>
  {/if}
</li>

<style>
  li {
    position: relative;
    width: 148px;
  }

  button {
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
  }

  .open {
    display: block;
    width: 100%;
    text-align: left;
  }

  .open:hover :global(.cover) {
    box-shadow:
      inset 3px 0 0 rgb(0 0 0 / 6%),
      var(--shadow);
  }

  /* 포커스 표시는 표지 둘레에 그린다(DESIGN.md 11.1절). */
  .open:focus-visible {
    outline: none;
  }

  .open:focus-visible :global(.cover) {
    outline: 2px solid var(--accent);
    outline-offset: 6px;
  }

  .title {
    display: block;
    margin-top: var(--space-8);
    padding-right: 28px;
    overflow: hidden;
    font-family: var(--font-body);
    font-size: var(--ui-lg);
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .status {
    display: block;
    color: var(--muted);
    font-size: var(--ui-sm);
    word-break: keep-all;
  }

  .warning,
  .relocate {
    color: var(--accent);
  }

  .bar {
    display: block;
    height: 2px;
    margin-top: var(--space-8);
    background: var(--line);
  }

  .bar i {
    display: block;
    height: 100%;
    background: var(--accent);
  }

  /* 표지(148px의 7/5) 아래, 제목 줄의 오른쪽 끝. */
  .info {
    position: absolute;
    top: calc(148px * 7 / 5 + var(--space-4));
    right: 0;
    display: grid;
    width: 26px;
    height: 26px;
    border-radius: var(--radius-control);
    color: var(--muted);
    place-items: center;
  }

  .info:hover,
  .info[aria-expanded='true'] {
    background: var(--hover);
  }

  .info[aria-expanded='true'] {
    color: var(--accent);
  }

  .relocate {
    min-height: 24px;
    font-size: var(--ui-sm);
    /* 바로 위의 상태 글과 색이 같아, 누를 수 있다는 것을 밑줄로 보인다. */
    text-decoration: underline;
    text-underline-offset: 3px;
  }

  .relocate:hover {
    background: var(--hover);
  }

  @media (forced-colors: active) {
    .bar i {
      forced-color-adjust: none;
    }
  }
</style>
