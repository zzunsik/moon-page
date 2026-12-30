<!-- 단축키를 모두 기본값으로 되돌리기 전에 묻는다. 바꾼 키는 되살릴 수 없다(KEY-04). -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { showModal } from '../modal';
  import { text } from '../strings/ko';
  import Button from './Button.svelte';

  let { onconfirm, onclose }: { onconfirm: () => void; onclose: () => void } = $props();

  const id = $props.id();
  let dialog: HTMLDialogElement;

  onMount(() => showModal(dialog));

  function confirm() {
    dialog.close();
    onconfirm();
  }
</script>

<dialog bind:this={dialog} {onclose} aria-labelledby="{id}-title" aria-describedby="{id}-note">
  <h2 id="{id}-title">{text('change_keys.reset_all.title')}</h2>
  <p id="{id}-note">{text('change_keys.reset_all.note')}</p>
  <footer>
    <Button kind="ghost" autofocus onclick={() => dialog.close()}>{text('action.cancel')}</Button>
    <Button kind="primary" onclick={confirm}>{text('change_keys.reset_all.yes')}</Button>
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
    font-size: var(--ui-lg);
  }

  footer {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--space-8);
    margin-top: var(--space-24);
  }
</style>
