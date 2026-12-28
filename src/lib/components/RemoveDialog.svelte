<!-- 책을 서재에서 빼기 전에 묻는다(LIB-07). -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { showModal } from '../modal';
  import { activeTheme } from '../state/theme.svelte';
  import { text } from '../strings/ko';
  import Button from './Button.svelte';

  interface Props {
    title: string;
    onconfirm: (deleteHistory: boolean) => void;
    onclose: () => void;
  }

  let { title, onconfirm, onclose }: Props = $props();

  const id = $props.id();
  let deleteHistory = $state(false);
  let dialog: HTMLDialogElement;

  onMount(() => showModal(dialog));

  function confirm() {
    dialog.close();
    onconfirm(deleteHistory);
  }
</script>

<dialog
  bind:this={dialog}
  {onclose}
  data-theme={activeTheme.base}
  aria-labelledby="{id}-title"
  aria-describedby="{id}-book {id}-note"
>
  <h2 id="{id}-title">{text('book.remove.title')}</h2>
  <p class="book" id="{id}-book">{title}</p>
  <p id="{id}-note">{text('book.remove.note')}</p>
  <label>
    <input type="checkbox" bind:checked={deleteHistory} aria-describedby="{id}-history" />
    {text('book.remove.history')}
  </label>
  <p class="history" id="{id}-history">{text('book.remove.history.note')}</p>
  <footer>
    <Button kind="ghost" autofocus onclick={() => dialog.close()}>{text('action.cancel')}</Button>
    <Button kind="primary" onclick={confirm}>{text('book.remove.confirm')}</Button>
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

  .book {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    color: var(--fg);
    font-family: var(--font-body);
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow-wrap: anywhere;
  }

  label {
    display: flex;
    min-height: 24px;
    align-items: center;
    gap: var(--space-8);
    margin-top: var(--space-16);
    font-size: var(--ui-lg);
  }

  input {
    width: 16px;
    height: 16px;
    flex: none;
    margin: 0;
    accent-color: var(--accent);
  }

  .history {
    margin: 0 0 0 var(--space-24);
    font-size: var(--ui-sm);
  }

  footer {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--space-8);
    margin-top: var(--space-24);
  }
</style>
