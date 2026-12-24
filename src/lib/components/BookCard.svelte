<!-- 서재 격자의 책 한 칸(docs/DESIGN.md 7.6절, 8장). -->
<script lang="ts">
  import type { LibraryItem } from '../ipc/types/LibraryItem';
  import type { Place } from '../library-grid';
  import { percentOf, statusText } from '../reading-status';
  import { text } from '../strings/ko';
  import { entryKey, entryTitle, isReading, workStatus } from '../work-entries';
  import Cover from './Cover.svelte';
  import Icon from './Icon.svelte';

  interface Props {
    item: LibraryItem;
    place: Place;
    /** 여는 단추의 id. */
    buttonId: string;
    /** 이 책의 정보 패널이 열려 있는지. */
    infoOpen: boolean;
    onopen: () => void;
    onrelocate: () => void;
    oninfo: () => void;
    /** 작품으로 묶을 책을 고르는 중이면 골랐는지. 누르면 열지 않고 고른다. */
    picked?: boolean;
    onpick?: () => void;
  }

  let {
    item,
    place,
    buttonId,
    infoOpen,
    onopen,
    onrelocate,
    oninfo,
    picked,
    onpick = () => {},
  }: Props = $props();

  const work = $derived(item.work);
  const title = $derived(entryTitle(item));
  const percent = $derived(percentOf(work ?? item));
</script>

{#snippet badge()}
  <span class="badge"><Icon name="layers" size={12} />{text('work.badge')}</span>
{/snippet}

{#snippet content()}
  <span class={['covers', { layered: work || picked !== undefined, work }]}>
    <Cover book={work?.work ?? item.book} {title} author={item.author} faded={item.missing} />
    {#if picked !== undefined}
      <span class={['check', { picked }]}>
        {#if picked}<Icon name="check" size={18} />{/if}
      </span>
    {/if}
  </span>
  <span class="title" {title}>{title}</span>
  {#if item.missing}
    <span class="status warning">
      {#if work}{@render badge()}{/if}{text('library.status.missing')}
    </span>
  {:else}
    <span class="status">
      {#if work}{@render badge()}{workStatus(item)}{:else}{statusText(item)}{/if}
    </span>
    {#if isReading(item)}<span class="bar"><i style:width="{percent}%"></i></span>{/if}
  {/if}
{/snippet}

<!-- 화면 근처의 칸만 그리므로 모두 몇 칸이고 몇 번째인지 따로 알린다. -->
<li
  class={{ apart: place.at }}
  data-entry={entryKey(item)}
  aria-setsize={place.count}
  aria-posinset={place.position}
  style:top={place.at && `${place.at.top}px`}
  style:left={place.at && `${place.at.left}px`}
>
  {#if picked === undefined}
    <button class="open" id={buttonId} type="button" onclick={onopen}>
      {@render content()}
    </button>
    <button
      class="info"
      type="button"
      aria-label={text(work ? 'work.info.of' : 'book.info.of', { title })}
      aria-expanded={infoOpen}
      title={text(work ? 'work.info' : 'book.info')}
      onclick={oninfo}
    >
      <Icon name="more" size={18} />
    </button>
    {#if item.missing}
      <button
        class="relocate"
        type="button"
        aria-label={text('library.relocate.book', { title })}
        onclick={onrelocate}
      >
        {text('library.relocate')}
      </button>
    {/if}
  {:else}
    <button
      class="open"
      id={buttonId}
      type="button"
      role="checkbox"
      aria-checked={picked}
      onclick={onpick}
    >
      {@render content()}
    </button>
  {/if}
</li>

<style>
  li {
    position: relative;
    width: 148px;
  }

  .apart {
    position: absolute;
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

  .covers {
    display: block;
  }

  /* 겹쳐 그리는 것이 있어도 표지의 그림자는 아래 글자의 뒤에 있어야 한다. */
  .open:has(> .layered) {
    isolation: isolate;
  }

  .layered {
    position: relative;
    z-index: -1;
  }

  /* 표지 뒤에 두 장이 더 겹쳐 보인다(docs/DESIGN.md 7.6절). */
  .work::before,
  .work::after {
    position: absolute;
    border: 1px solid var(--line);
    border-radius: var(--radius-cover);
    background: var(--hover);
    content: '';
    inset: 0;
    transform: translate(8px, -8px);
  }

  .work::after {
    transform: translate(4px, -4px);
  }

  .work > :global(.cover) {
    position: relative;
    z-index: 1;
  }

  .badge {
    display: inline-flex;
    align-items: center;
    margin-right: var(--space-4);
    padding: 0 6px;
    border: 1px solid var(--line);
    border-radius: 4px;
    color: var(--fg);
    font-size: var(--ui-xs);
    gap: var(--space-4);
    vertical-align: middle;
  }

  .check {
    position: absolute;
    z-index: 1;
    bottom: var(--space-8);
    right: var(--space-8);
    display: grid;
    width: 24px;
    height: 24px;
    border: 1px solid var(--muted);
    border-radius: var(--radius-control);
    background: var(--bg);
    place-items: center;
  }

  .picked {
    border-color: var(--accent);
    background: var(--accent);
    color: var(--accent-fg);
    forced-color-adjust: none;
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
