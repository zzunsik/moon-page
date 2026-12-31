<!-- 책 정보와 작품 정보에서 묶음에 넣고 빼는 구역(docs/DESIGN.md 7.6절, LIB-13). -->
<script lang="ts">
  import type { LibraryItem } from '../ipc/types/LibraryItem';
  import { library } from '../state/library.svelte';
  import { text } from '../strings/ko';
  import { entryBooks } from '../work-entries';
  import Button from './Button.svelte';
  import Icon from './Icon.svelte';

  interface Props {
    /** 책이나 작품. */
    item: LibraryItem;
    /** 묶음에 넣을 책을 고르기 시작한다. */
    onput: () => void;
  }

  let { item, onput }: Props = $props();

  const id = $props.id();
  const group = $derived(library.current?.groups?.find(({ group }) => group === item.group));

  const home = $derived(library.current?.groups?.find(({ group }) => group === item.folder_group));

  async function putBack() {
    if (await library.putBackInFolder(entryBooks(item)))
      document.getElementById(`${id}-put`)?.focus();
  }

  async function takeOut() {
    // 누른 단추가 사라지므로 옆의 단추로 초점을 옮긴다.
    if (await library.takeOutOfGroup(entryBooks(item)))
      document.getElementById(`${id}-put`)?.focus();
  }
</script>

<div class="section">
  {#if group}<p class="in">{text('group.in', { title: group.title })}</p>{/if}
  <div class="buttons">
    <Button id="{id}-put" onclick={onput}>
      <Icon name="group" />{text(group ? 'group.put.other' : 'group.put')}
    </Button>
    {#if group}
      <Button kind="ghost" onclick={() => void takeOut()}>{text('group.take_out')}</Button>
    {/if}
  </div>
  {#if !group}<p>{text('group.put.note')}</p>{/if}
  {#if home}
    <!-- 묶음에서 빼거나 다른 묶음에 넣은 책은 폴더를 다시 추가해도 옮기지 않는다. 되돌리는 길은 여기뿐이다. -->
    <p class="in">{text('group.folder.of', { title: home.title })}</p>
    <Button onclick={() => void putBack()}>{text('group.put_back')}</Button>
  {/if}
</div>

<style>
  .section {
    display: grid;
    justify-items: start;
    margin-top: var(--space-20);
    padding-top: var(--space-20);
    border-top: 1px solid var(--line);
    gap: var(--space-8);
  }

  .buttons {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-8);
  }

  p {
    margin: 0;
    color: var(--muted);
    font-size: var(--ui-sm);
    word-break: keep-all;
  }

  /* 묶음 이름은 500자까지 쓸 수 있다. */
  .in {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    overflow-wrap: anywhere;
  }
</style>
