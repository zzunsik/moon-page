<!--
  서재에서 고른 책을 보이는 칸(docs/DESIGN.md 7.6절). 넓은 창의 오른쪽에 늘 있고 초점을 가져가지 않는다.
  화살표로 책을 옮겨 다니는 동안에는 내용만 바뀐다.
-->
<script lang="ts">
  import { percentOf } from '../reading-status';
  import { movedFolders } from '../state/moved-folders.svelte';
  import { activeTheme } from '../state/theme.svelte';
  import { text } from '../strings/ko';
  import { entryTitle, groupStatus, isGroup, type Entry } from '../work-entries';
  import Cover from './Cover.svelte';
  import GroupCover from './GroupCover.svelte';
  import Icon from './Icon.svelte';
  import LostFolder from './LostFolder.svelte';
  import ReadingInfo from './ReadingInfo.svelte';

  interface Props {
    /** 고른 칸. 고르지 않았으면 `undefined`다. */
    item: Entry | undefined;
    onopen: (book: number) => void;
    onrelocate: (book: number) => void;
    onclose: () => void;
  }

  let { item: entry, onopen, onrelocate, onclose }: Props = $props();

  const group = $derived(entry && isGroup(entry) ? entry : undefined);
  const item = $derived(entry && !isGroup(entry) ? entry : undefined);

  /** 화살표를 누르고 있는 동안에는 지나가는 책의 장을 묻지 않는다. 이만큼 멈추면 묻는다(ms). */
  const REST_MS = 150;

  const id = $props.id();
  let closing = $state<HTMLElement>();
  const title = $derived(item && entryTitle(item));
  const percent = $derived(item ? percentOf(item.work ?? item) : null);
  const place = $derived(
    item?.work &&
      text('work.place', { position: item.work.position, count: item.work.volumes.length }),
  );
  const status = $derived.by(() => {
    if (!item) return '';
    if (item.missing) return text('library.status.missing');
    if (item.last_opened_at === null) return text('library.status.new');
    if (percent === 100) return text('library.status.done');
    return percent === null ? '' : `${percent}%`;
  });
</script>

<!-- 바탕이 --panel이라 글자도 정해진 테마의 색을 쓴다. 사용자 색의 글자는 안 보일 수 있다. -->
<aside data-theme={activeTheme.base} aria-labelledby="{id}-label">
  <div class="content">
    <header>
      <h2 id="{id}-label">{text('library.details')}</h2>
      <button
        bind:this={closing}
        type="button"
        aria-label={text('library.details.close')}
        onclick={onclose}
      >
        <Icon name="close" size={18} />
      </button>
    </header>
    {#if group}
      <div class="book">
        <GroupCover {group} />
        <div class="name">
          <h3>{entryTitle(group)}</h3>
          <p>{groupStatus(group)}</p>
        </div>
      </div>
      {#if movedFolders.lostIn(group) !== undefined}
        <p class="status missing">{text('group.lost')}</p>
      {/if}
      <LostFolder {group} ongone={() => closing?.focus()} />
      <p class="status">{text('group.details')}</p>
    {:else if item && title !== undefined}
      <div class="book">
        <Cover
          book={item.work?.work ?? item.book}
          {title}
          author={item.author}
          size="card"
          faded={item.missing}
        />
        <div class="name">
          <h3>{title}</h3>
          {#if item.author}<p>{item.author}</p>{/if}
          {#if place}<p>{place}</p>{/if}
        </div>
      </div>
      {#if percent !== null}
        <div class="bar"><i style:width="{percent}%"></i></div>
      {/if}
      {#if status}<p class={['status', { missing: item.missing }]}>{status}</p>{/if}
      <ReadingInfo {item} {title} rest={REST_MS} kind="primary" {onopen} {onrelocate} />
    {:else}
      <p>{text('library.details.empty')}</p>
    {/if}
  </div>
</aside>

<style>
  aside {
    box-sizing: border-box;
    width: 300px;
    border-left: 1px solid var(--line);
    background: var(--panel);
    color: var(--fg);
  }

  /* 서재를 한참 내린 뒤에도 보이는 자리에 있다. */
  .content {
    position: sticky;
    top: 0;
    box-sizing: border-box;
    max-height: 100vh;
    padding: var(--space-12) var(--space-20) var(--space-20);
    overflow-y: auto;
  }

  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: var(--space-12);
  }

  h2 {
    margin: 0;
    color: var(--muted);
    font-size: var(--ui-md);
    font-weight: 600;
  }

  header button {
    display: grid;
    width: 32px;
    height: 32px;
    padding: 0;
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--muted);
    place-items: center;
  }

  header button:hover {
    background: var(--hover);
  }

  .book {
    display: flex;
    gap: var(--space-16);
  }

  .name {
    min-width: 0;
    flex: 1;
  }

  h3 {
    display: -webkit-box;
    margin: 0 0 var(--space-4);
    overflow: hidden;
    -webkit-box-orient: vertical;
    font-family: var(--font-body);
    font-size: var(--ui-2xl);
    font-weight: 600;
    -webkit-line-clamp: 4;
    line-clamp: 4;
    overflow-wrap: anywhere;
    word-break: keep-all;
  }

  p {
    margin: 0;
    color: var(--muted);
    font-size: var(--ui-md);
    overflow-wrap: anywhere;
    word-break: keep-all;
  }

  /* 작가는 500자까지 쓸 수 있다. */
  .name p {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }

  .bar {
    height: 3px;
    margin-top: var(--space-16);
    border-radius: 2px;
    background: var(--line);
  }

  .bar i {
    display: block;
    height: 100%;
    border-radius: 2px;
    background: var(--accent);
  }

  .status {
    margin: var(--space-8) 0 var(--space-16);
  }

  .missing {
    color: var(--accent);
  }

  @media (forced-colors: active) {
    .bar i {
      forced-color-adjust: none;
    }
  }
</style>
