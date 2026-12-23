<!-- 책 정보 패널(docs/DESIGN.md 7.6절). 제목과 작가를 고치고 책을 서재에서 뺀다. -->
<script lang="ts">
  import type { LibraryItem } from '../ipc/types/LibraryItem';
  import { statusText } from '../reading-status';
  import { library } from '../state/library.svelte';
  import { text } from '../strings/ko';
  import Button from './Button.svelte';
  import Cover from './Cover.svelte';
  import Icon from './Icon.svelte';
  import RemoveDialog from './RemoveDialog.svelte';
  import SidePanel from './SidePanel.svelte';

  interface Props {
    item: LibraryItem;
    covering: boolean;
    onclose: () => void;
    /** 책을 뺀 뒤. */
    onremoved: () => void;
    /** 이 책과 함께 작품으로 묶을 책을 고르기 시작한다. 묶을 수 없으면 비운다. */
    ongroup?: () => void;
  }

  let { item, covering, onclose, onremoved, ongroup }: Props = $props();

  const id = $props.id();
  // 고치는 동안 목록을 다시 받아도 쓰던 글을 덮지 않게 처음 값만 가져온다.
  // svelte-ignore state_referenced_locally
  let title = $state(item.title);
  // svelte-ignore state_referenced_locally
  let author = $state(item.author ?? '');
  /** 칸 아래에 보일 오류. */
  let error = $state<{ field: 'title' | 'author'; message: string } | null>(null);
  let saving = $state(false);
  let asking = $state(false);
  let titleInput: HTMLInputElement;
  let authorInput: HTMLInputElement;

  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (saving) return;
    if (!title.trim()) {
      fail('title', text('book.title.required'));
      return;
    }
    saving = true;
    const result = await library.updateMeta(item.book, title, author);
    saving = false;
    if (result === 'saved') onclose();
    // 상한은 Rust가 본다. 어느 칸인지는 알려 주지 않아 여기서 센다.
    if (result === 'too_long') {
      fail([...title.trim()].length > 500 ? 'title' : 'author', text('book.too_long'));
    }
  }

  function fail(field: 'title' | 'author', message: string) {
    error = { field, message };
    (field === 'title' ? titleInput : authorInput).focus();
  }

  async function remove(deleteHistory: boolean) {
    if (await library.remove(item.book, deleteHistory)) onremoved();
  }

  // 한글을 조합하는 중의 Enter는 조합만 끝낸다.
  function onkeydown(event: KeyboardEvent) {
    if (event.key === 'Enter' && event.isComposing) event.preventDefault();
  }
</script>

{#snippet problem(message: string)}
  <p class="error" id="{id}-error"><Icon name="alert" />{message}</p>
{/snippet}

<SidePanel title={text('book.info')} width={400} {covering} {onclose}>
  <div class="book">
    <Cover book={item.book} title={item.title} author={item.author} size="panel" />
    <div>
      <h3>{item.title}</h3>
      <p>{item.missing ? text('library.status.missing') : statusText(item)}</p>
    </div>
  </div>

  <form onsubmit={save}>
    <!-- maxlength를 두지 않는다. 붙여 넣은 글을 알리지 않고 자르고, 이모지를 두 글자로 센다. -->
    <label for="{id}-title">{text('book.title')}</label>
    <input
      bind:this={titleInput}
      bind:value={title}
      id="{id}-title"
      type="text"
      autocomplete="off"
      aria-invalid={error?.field === 'title' ? 'true' : undefined}
      aria-describedby={error?.field === 'title' ? `${id}-error` : undefined}
      {onkeydown}
      oninput={() => (error = null)}
    />
    {#if error?.field === 'title'}{@render problem(error.message)}{/if}
    <label for="{id}-author">{text('book.author')}</label>
    <input
      bind:this={authorInput}
      bind:value={author}
      id="{id}-author"
      type="text"
      autocomplete="off"
      aria-invalid={error?.field === 'author' ? 'true' : undefined}
      aria-describedby={error?.field === 'author' ? `${id}-error` : undefined}
      {onkeydown}
      oninput={() => (error = null)}
    />
    {#if error?.field === 'author'}{@render problem(error.message)}{/if}
    <div class="save"><Button type="submit" kind="primary">{text('book.save')}</Button></div>
  </form>

  {#if ongroup}
    <div class="section">
      <Button onclick={ongroup}><Icon name="layers" />{text('work.group')}</Button>
      <p>{text('work.group.note')}</p>
    </div>
  {/if}

  <div class="section">
    <Button onclick={() => (asking = true)}>{text('book.remove')}</Button>
    <p>{text('book.remove.note')}</p>
  </div>
</SidePanel>

{#if asking}
  <RemoveDialog title={item.title} onconfirm={remove} onclose={() => (asking = false)} />
{/if}

<style>
  .book {
    display: flex;
    align-items: center;
    gap: var(--space-16);
  }

  h3 {
    display: -webkit-box;
    margin: 0;
    overflow: hidden;
    -webkit-box-orient: vertical;
    font-family: var(--font-body);
    font-size: var(--ui-2xl);
    font-weight: 600;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    overflow-wrap: anywhere;
    word-break: keep-all;
  }

  p {
    margin: 0;
    color: var(--muted);
    font-size: var(--ui-sm);
    word-break: keep-all;
  }

  form {
    display: grid;
    margin-top: var(--space-20);
    gap: var(--space-4);
  }

  label {
    font-size: var(--ui-md);
  }

  input + label,
  .error + label {
    margin-top: var(--space-12);
  }

  input {
    box-sizing: border-box;
    width: 100%;
    min-height: 34px;
    padding: var(--space-4) var(--space-8);
    border: 1px solid var(--muted);
    border-radius: var(--radius-control);
    background: var(--bg);
    color: var(--fg);
    font: inherit;
    font-size: var(--ui-lg);
  }

  .error {
    display: flex;
    align-items: center;
    gap: var(--space-4);
    color: var(--accent);
  }

  .save {
    display: flex;
    justify-content: flex-end;
    margin-top: var(--space-12);
  }

  .section {
    display: grid;
    justify-items: start;
    margin-top: var(--space-20);
    padding-top: var(--space-20);
    border-top: 1px solid var(--line);
    gap: var(--space-8);
  }
</style>
