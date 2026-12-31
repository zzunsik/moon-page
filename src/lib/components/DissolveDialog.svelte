<!-- 작품이나 묶음을 풀기 전에 묻는다. 순서와 이름은 되돌릴 수 없다(LIB-11, LIB-13). -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { showModal } from '../modal';
  import { activeTheme } from '../state/theme.svelte';
  import { text } from '../strings/ko';
  import Button from './Button.svelte';

  interface Props {
    /** 무엇을 푸는지. 문구가 달라진다. */
    kind: 'work' | 'group';
    title: string;
    /** 더 알릴 것. */
    notes?: readonly string[];
    onconfirm: () => void;
    onclose: () => void;
  }

  let { kind, title, notes = [], onconfirm, onclose }: Props = $props();

  const id = $props.id();
  let dialog: HTMLDialogElement;

  onMount(() => showModal(dialog));

  function confirm() {
    dialog.close();
    onconfirm();
  }
</script>

<dialog
  bind:this={dialog}
  {onclose}
  data-theme={activeTheme.base}
  aria-labelledby="{id}-title"
  aria-describedby="{id}-work {id}-note"
>
  <h2 id="{id}-title">{text(`${kind}.dissolve.title`)}</h2>
  <p class="work" id="{id}-work">{title}</p>
  <div id="{id}-note">
    <p>{text(`${kind}.dissolve.note`)}</p>
    {#each notes as note (note)}<p>{note}</p>{/each}
  </div>
  <footer>
    <Button kind="ghost" autofocus onclick={() => dialog.close()}>{text('action.cancel')}</Button>
    <Button kind="primary" onclick={confirm}>{text(`${kind}.dissolve`)}</Button>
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

  .work {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    color: var(--fg);
    font-family: var(--font-body);
    -webkit-line-clamp: 2;
    line-clamp: 2;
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
