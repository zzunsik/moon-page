<!-- 책 정보 패널(docs/DESIGN.md 7.6절). 제목과 작가를 고치고 책을 서재에서 뺀다. -->
<script lang="ts">
  import type { LibraryItem } from '../ipc/types/LibraryItem';
  import { statusText } from '../reading-status';
  import { library } from '../state/library.svelte';
  import { text } from '../strings/ko';
  import Button from './Button.svelte';
  import Cover from './Cover.svelte';
  import GroupSection from './GroupSection.svelte';
  import Icon from './Icon.svelte';
  import ReadingInfo from './ReadingInfo.svelte';
  import RemoveDialog from './RemoveDialog.svelte';
  import SidePanel from './SidePanel.svelte';
  import TextField from './TextField.svelte';

  interface Props {
    item: LibraryItem;
    covering: boolean;
    onclose: () => void;
    /** 책을 뺀 뒤. */
    onremoved: () => void;
    onopen: (book: number) => void;
    onrelocate: (book: number) => void;
    /** 이 책과 함께 작품으로 묶을 책을 고르기 시작한다. 묶을 수 없으면 비운다. */
    ongroup?: () => void;
    /** 이 책과 함께 묶음에 넣을 책을 고르기 시작한다. 작품에 든 책이면 비운다. */
    onput?: () => void;
  }

  let { item, covering, onclose, onremoved, onopen, onrelocate, ongroup, onput }: Props = $props();

  // 고치는 동안 목록을 다시 받아도 쓰던 글을 덮지 않게 처음 값만 가져온다.
  // svelte-ignore state_referenced_locally
  let title = $state(item.title);
  // svelte-ignore state_referenced_locally
  let author = $state(item.author ?? '');
  /** 칸 아래에 보일 오류. */
  let error = $state<{ field: 'title' | 'author'; message: string } | null>(null);
  let saving = $state(false);
  let asking = $state(false);
  let titleInput: TextField;
  let authorInput: TextField;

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
</script>

<SidePanel title={text('book.info')} width={400} {covering} {onclose}>
  <div class="book">
    <Cover book={item.book} title={item.title} author={item.author} size="panel" />
    <div>
      <h3>{item.title}</h3>
      <p>{item.missing ? text('library.status.missing') : statusText(item)}</p>
    </div>
  </div>
  <div class="reading"><ReadingInfo {item} title={item.title} {onopen} {onrelocate} /></div>

  <form onsubmit={save}>
    <TextField
      bind:this={titleInput}
      bind:value={title}
      label={text('book.title')}
      error={error?.field === 'title' ? error.message : null}
      oninput={() => (error = null)}
    />
    <TextField
      bind:this={authorInput}
      bind:value={author}
      label={text('book.author')}
      error={error?.field === 'author' ? error.message : null}
      oninput={() => (error = null)}
    />
    <div class="save"><Button type="submit" kind="primary">{text('book.save')}</Button></div>
  </form>

  {#if ongroup}
    <div class="section">
      <Button onclick={ongroup}><Icon name="layers" />{text('work.group')}</Button>
      <p>{text('work.group.note')}</p>
    </div>
  {/if}

  {#if onput}<GroupSection {item} {onput} />{/if}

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

  .reading {
    margin-top: var(--space-16);
  }

  form {
    display: grid;
    margin-top: var(--space-20);
    gap: var(--space-16);
  }

  .save {
    display: flex;
    justify-content: flex-end;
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
