<!-- 서재 화면(docs/DESIGN.md 7.6절). -->
<script lang="ts">
  import { tick } from 'svelte';
  import type { LibrarySort } from '../ipc/types/LibrarySort';
  import { appInfo } from '../ipc/commands';
  import { lastBookWritten } from '../reader/book.svelte';
  import { files } from '../state/files.svelte';
  import { folder } from '../state/folder.svelte';
  import { library } from '../state/library.svelte';
  import { settings } from '../state/settings.svelte';
  import { view } from '../state/view.svelte';
  import { text } from '../strings/ko';
  import BookCard from './BookCard.svelte';
  import BookPanel from './BookPanel.svelte';
  import Button from './Button.svelte';
  import ContinueCard from './ContinueCard.svelte';
  import Icon from './Icon.svelte';
  import Select from './Select.svelte';
  import SettingsSheet from './SettingsSheet.svelte';
  import ToolbarButton from './ToolbarButton.svelte';

  interface Props {
    /** 작은 창이라 오른쪽 패널이 본문을 덮는지. */
    covering: boolean;
    /** 오른쪽 패널이 열려 있는지. */
    panelOpen: boolean;
  }

  let { covering, panelOpen = $bindable() }: Props = $props();

  const id = $props.id();
  const info = appInfo();
  const sorts = (['recent', 'title', 'added'] as const).map((value) => ({
    value,
    label: text(`library.sort.${value}`),
  }));

  /** 열린 패널. 숫자는 정보를 보는 책이다. */
  let panel = $state<'settings' | number | null>(null);
  let heading: HTMLHeadingElement;

  const items = $derived(library.current?.items ?? []);
  const infoItem = $derived(items.find(({ book }) => book === panel));
  const covered = $derived(panelOpen && covering);
  // 설정을 읽지 못했으면 기본 정렬로 보인다. 읽기 전에는 정렬을 몰라 기다린다.
  const sort = $derived(
    settings.current?.['library.sort'] ?? (settings.failed ? 'recent' : undefined),
  );

  $effect(() => {
    if (sort) void load(sort);
  });

  async function load(sort: LibrarySort) {
    // 방금 읽은 책의 진행률이 나오게 한다.
    await lastBookWritten();
    await library.load(sort);
    await focusBook();
  }

  $effect(() => {
    panelOpen = panel === 'settings' || infoItem !== undefined;
    return () => (panelOpen = false);
  });

  // 서재를 열면 Enter로 이어 읽게 하고(LIB-02), 책을 열다 말고 돌아왔으면 그 책에 둔다.
  // 그사이 사용자가 옮긴 초점은 빼앗지 않는다.
  let focused = false;
  async function focusBook() {
    if (focused) return;
    focused = true;
    await tick();
    const opened = view.lastBook;
    const card = opened === null || library.current?.continue?.item.book === opened;
    const button =
      (card ? null : document.getElementById(`${id}-${opened}`)) ??
      document.getElementById(`${id}-continue`);
    const take = () => {
      if (document.activeElement === document.body) button?.focus();
    };
    // 책을 열지 못한 까닭을 알리는 대화 상자가 떠 있으면 닫은 뒤에 옮긴다.
    const dialog = document.querySelector('dialog[open]');
    if (dialog) dialog.addEventListener('close', take, { once: true });
    else take();
  }

  function focus(element: string) {
    document.getElementById(element)?.focus();
  }

  function setSort(value: LibrarySort) {
    void settings.save({ 'library.sort': value });
  }

  function openBook(book: number) {
    view.openBook(book);
  }

  async function toggleInfo(book: number) {
    panel = panel === book ? null : book;
    // 패널이 자리를 차지하면 격자의 열이 줄어 보던 책이 화면 밖으로 밀린다.
    await tick();
    document.getElementById(`${id}-${book}`)?.scrollIntoView({ block: 'nearest' });
  }

  /** 누른 "다시 찾기"가 사라지므로 책을 여는 단추로 초점을 옮긴다. */
  async function relocate(book: number, button: string) {
    if (!(await library.relocate(book))) return;
    await tick();
    focus(button);
  }

  async function removed() {
    panel = null;
    // 닫힌 패널이 초점을 돌려줄 책이 이제 없다.
    await tick();
    heading.focus();
  }
</script>

<header inert={covered}>
  <h1 bind:this={heading} tabindex="-1">{text('library.title')}</h1>
  {#if items.length > 0}
    <span class="count">
      {text('library.count', { count: items.length.toLocaleString('ko') })}
    </span>
  {/if}
  <div class="tools">
    {#if items.length > 0 && sort}
      <Select label={text('library.sort')} bind:value={() => sort, setSort} options={sorts} />
      <Button onclick={files.pick}>{text('files.open')}</Button>
      <Button onclick={folder.add}>{text('folder.add')}</Button>
    {/if}
    <ToolbarButton
      label={text('settings.open')}
      open={panel === 'settings'}
      onclick={() => (panel = panel === 'settings' ? null : 'settings')}
    >
      {#snippet icon()}<Icon name="settings" size={20} />{/snippet}
    </ToolbarButton>
  </div>
</header>

<!-- 초점 순서가 머리, 패널, 본문이라 패널이 본문보다 앞에 있다(docs/DESIGN.md 11.1절). -->
<div class="body" class:covering>
  {#if covered}<div class="scrim"></div>{/if}
  {#if panel === 'settings'}
    <SettingsSheet {covering} onclose={() => (panel = null)} />
  {:else if infoItem}
    {#key infoItem.book}
      <BookPanel
        item={infoItem}
        {covering}
        onclose={() => (panel = null)}
        onremoved={() => void removed()}
      />
    {/key}
  {/if}
  <main inert={covered}>
    {#if library.current?.items.length === 0}
      <div class="empty">
        <span class="moon"><Icon name="moon" size={40} /></span>
        <h2>{text('library.empty.title')}</h2>
        <p>{text('library.empty.note')}</p>
        <div class="add">
          <Button kind="primary" onclick={files.pick}>{text('files.open')}</Button>
          <Button onclick={folder.add}>{text('folder.add')}</Button>
        </div>
        <p class="drop">{text('library.empty.drop')}</p>
      </div>
    {:else if library.current}
      {#if library.current.continue}
        <ContinueCard
          card={library.current.continue}
          buttonId="{id}-continue"
          onopen={openBook}
          onrelocate={(book) => void relocate(book, `${id}-continue`)}
        />
      {/if}
      <h2 class="all" id="{id}-all">{text('library.all')}</h2>
      <ul aria-labelledby="{id}-all">
        {#each items as item (item.book)}
          <BookCard
            {item}
            buttonId="{id}-{item.book}"
            infoOpen={panel === item.book}
            onopen={() => openBook(item.book)}
            onrelocate={() => void relocate(item.book, `${id}-${item.book}`)}
            oninfo={() => void toggleInfo(item.book)}
          />
        {/each}
      </ul>
    {:else if library.failed}
      <div class="empty">
        <p>{text('library.failed')}</p>
        <Button onclick={() => void library.load()}>{text('action.retry')}</Button>
      </div>
    {:else}
      <div class="empty"><p>{text('library.loading')}</p></div>
    {/if}
    <footer>
      <span>{text('app.name')}</span>
      <span class="version" aria-live="polite">
        {#await info}
          {text('start.version.loading')}
        {:then { version }}
          {text('start.version.ready', { version })}
        {:catch}
          {text('start.version.failed')}
        {/await}
      </span>
    </footer>
  </main>
</div>

<style>
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-8) var(--space-12);
    padding: var(--space-32) var(--space-64) var(--space-24);
  }

  h1 {
    margin: 0;
    font-family: var(--font-body);
    font-size: var(--title-lg);
    font-weight: 600;
    line-height: 1.25;
  }

  /* 책을 뺀 뒤 읽기 위치만 옮기는 곳이다. 누를 수 없으므로 표시하지 않는다. */
  h1:focus {
    outline: none;
  }

  .count {
    margin-top: var(--space-8);
    color: var(--muted);
    font-size: var(--ui-md);
  }

  /* 가운데로 맞추면 소수 픽셀에 놓여 고르기 상자의 글자가 1px 어긋나 그려지기도 한다. */
  .tools {
    display: flex;
    align-items: center;
    align-self: flex-end;
    gap: var(--space-12);
    margin-left: auto;
  }

  .tools :global(label) {
    flex: none;
    color: var(--muted);
  }

  .body {
    display: grid;
    flex: 1;
    grid-template-columns: minmax(0, 1fr) auto;
  }

  .body > :global(aside) {
    grid-area: 1 / 2;
  }

  main {
    display: flex;
    box-sizing: border-box;
    flex-direction: column;
    grid-area: 1 / 1;
    padding: 0 var(--space-64) var(--space-32);
  }

  /* 작은 창에서는 본문, 가림막, 패널을 한 칸에 겹친다. */
  .covering {
    grid-template-columns: minmax(0, 1fr);
  }

  .covering > :global(aside) {
    z-index: 2;
    grid-area: 1 / 1;
    justify-self: end;
  }

  /* 함께 못 쓰게 된 머리와 띠도 가린다. */
  .scrim {
    position: fixed;
    z-index: 1;
    inset: 0;
    background: var(--scrim);
  }

  .all {
    margin: var(--space-32) 0 var(--space-16);
    color: var(--muted);
    font-size: var(--ui-md);
    font-weight: 600;
  }

  ul {
    display: grid;
    margin: 0;
    padding: 0;
    gap: 30px 34px;
    grid-template-columns: repeat(auto-fill, 148px);
    list-style: none;
  }

  .empty {
    display: flex;
    flex: 1;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--space-12);
    text-align: center;
    word-break: keep-all;
  }

  .add {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: var(--space-8);
  }

  .moon {
    color: var(--accent);
  }

  .empty h2 {
    margin: 0;
    font-family: var(--font-body);
    font-size: var(--title-md);
    font-weight: 600;
  }

  p {
    margin: 0;
    color: var(--muted);
    font-size: var(--ui-lg);
  }

  .drop {
    padding: var(--space-16) var(--space-24);
    border: 1px dashed var(--muted);
    border-radius: var(--radius-control);
    font-size: var(--ui-md);
  }

  footer {
    margin-top: var(--space-32);
    color: var(--muted);
    font-size: var(--ui-sm);
    text-align: center;
  }
</style>
