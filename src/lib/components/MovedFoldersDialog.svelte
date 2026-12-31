<!-- 바뀐 폴더마다 서재에 반영할지 고른다(docs/DESIGN.md 8장, LIB-13). -->
<script lang="ts">
  import { onMount } from 'svelte';
  import type { FolderAnswer } from '../ipc/types/FolderAnswer';
  import type { MovedFolder } from '../ipc/types/MovedFolder';
  import { showModal } from '../modal';
  import { movedText } from '../moved-text';
  import { activeTheme } from '../state/theme.svelte';
  import { text } from '../strings/ko';
  import Button from './Button.svelte';
  import Segments from './Segments.svelte';

  interface Props {
    folders: readonly MovedFolder[];
    onconfirm: (answers: FolderAnswer[]) => void;
    onclose: () => void;
  }

  let { folders, onconfirm, onclose }: Props = $props();

  const id = $props.id();
  const options = (['change', 'keep'] as const).map((value) => ({
    value,
    label: text(`folder.moved.${value}`),
  }));
  let dialog: HTMLDialogElement;
  // svelte-ignore state_referenced_locally
  let answers = $state(folders.map(() => 'change' as 'change' | 'keep'));

  onMount(() => showModal(dialog));

  function confirm() {
    dialog.close();
    onconfirm(folders.map(({ change }, at) => ({ change, keep: answers[at] === 'keep' })));
  }
</script>

<dialog
  bind:this={dialog}
  {onclose}
  data-theme={activeTheme.base}
  aria-labelledby="{id}-title"
  aria-describedby="{id}-note"
>
  <h2 id="{id}-title">{text('folder.moved.title')}</h2>
  <p id="{id}-note">{text('folder.moved.note')}</p>
  <div class="folders">
    {#each folders as folder, at (folder.change)}
      <div class="folder" role="group" aria-labelledby="{id}-{at}">
        <p class="names" id="{id}-{at}">{movedText(folder)}</p>
        {#if folder.joined}<p>{text('folder.moved.joined')}</p>{/if}
        {#if folder.loose}<p>{text('folder.moved.loose', { ...folder.loose })}</p>{/if}
        <Segments label={text('folder.moved.choice')} bind:value={answers[at]} {options} />
      </div>
    {/each}
  </div>
  <footer>
    <Button kind="ghost" onclick={() => dialog.close()}>{text('action.cancel')}</Button>
    <Button kind="primary" onclick={confirm}>{text('folder.moved.apply')}</Button>
  </footer>
</dialog>

<style>
  dialog {
    box-sizing: border-box;
    width: 460px;
    max-width: calc(100vw - 2 * var(--space-24));
    padding: var(--space-24);
    border: 1px solid var(--line);
    border-radius: var(--radius-dialog);
    background: var(--panel);
    box-shadow: var(--shadow);
    color: var(--fg);
    word-break: keep-all;
  }

  dialog::backdrop {
    background: var(--scrim);
  }

  h2 {
    margin: 0;
    font-size: var(--ui-2xl);
    font-weight: 600;
  }

  p {
    margin: var(--space-8) 0 0;
    color: var(--muted);
    font-size: var(--ui-md);
  }

  .folders {
    display: grid;
    margin-top: var(--space-16);
    gap: var(--space-12);
  }

  .folder {
    display: grid;
    min-width: 0;
    padding: var(--space-12);
    border: 1px solid var(--line);
    border-radius: var(--radius-control);
    gap: var(--space-8);
  }

  .folder p {
    margin: 0;
  }

  /* 폴더 이름은 255자까지 쓸 수 있다. */
  .names {
    color: var(--fg);
    overflow-wrap: anywhere;
  }

  footer {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--space-8);
    margin-top: var(--space-24);
  }
</style>
