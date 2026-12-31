<!-- 고른 책을 작품으로 묶기 전에 제목을 정하고, 다른 작품에서 옮겨 오는 책을 알린다(LIB-11). -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { showModal } from '../modal';
  import { activeTheme } from '../state/theme.svelte';
  import { text } from '../strings/ko';
  import Button from './Button.svelte';
  import Icon from './Icon.svelte';

  interface Props {
    /** 새 작품 제목의 처음 값. 있던 작품에 더할 때는 `null`이다. */
    suggested: string | null;
    /** 고른 책이 들었던 다른 작품이 어떻게 되는지. */
    moving: string[];
    /** 고른 책의 묶음이 서로 다를 때, 작품이 어느 묶음에 들어가는지. */
    place: string | null;
    /** 묶는다. 제목이 너무 길면 `too_long`을 돌려준다. */
    onconfirm: (title: string) => Promise<'done' | 'too_long'>;
    onclose: () => void;
  }

  let { suggested, moving, place, onconfirm, onclose }: Props = $props();

  const id = $props.id();
  // svelte-ignore state_referenced_locally
  let title = $state(suggested ?? '');
  let error = $state('');
  let saving = false;
  let dialog: HTMLDialogElement;
  let input = $state<HTMLInputElement>();

  onMount(() => {
    const gone = showModal(dialog);
    input?.select();
    return gone;
  });

  async function confirm(event: SubmitEvent) {
    event.preventDefault();
    if (saving) return;
    if (suggested !== null && !title.trim()) return fail(text('book.title.required'));
    saving = true;
    const result = await onconfirm(title);
    saving = false;
    if (result === 'too_long') fail(text('work.title.too_long'));
    else dialog.close();
  }

  function fail(message: string) {
    error = message;
    input?.focus();
  }

  // 한글을 조합하는 중의 Enter는 조합만 끝낸다.
  function onkeydown(event: KeyboardEvent) {
    if (event.key === 'Enter' && event.isComposing) event.preventDefault();
  }
</script>

<dialog bind:this={dialog} {onclose} data-theme={activeTheme.base} aria-labelledby="{id}-title">
  <form onsubmit={confirm}>
    <h2 id="{id}-title">{text(suggested === null ? 'work.add' : 'work.group')}</h2>
    {#if suggested !== null}
      <label for="{id}-name">{text('work.group.title')}</label>
      <input
        bind:this={input}
        bind:value={title}
        id="{id}-name"
        type="text"
        autocomplete="off"
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        {onkeydown}
        oninput={() => (error = '')}
      />
      {#if error}<p class="error" id="{id}-error"><Icon name="alert" />{error}</p>{/if}
      <p>{text('work.group.order')}</p>
    {/if}
    <!-- 제목이 같은 작품이 있을 수 있어 글로는 가려내지 못한다. -->
    {#each moving as notice, index (index)}
      <p class="moving">{notice}</p>
    {/each}
    {#if place}<p class="moving">{place}</p>{/if}
    <footer>
      <Button kind="ghost" onclick={() => dialog.close()}>{text('action.cancel')}</Button>
      <Button kind="primary" type="submit">
        {text(suggested === null ? 'work.pick.add.confirm' : 'work.pick.group')}
      </Button>
    </footer>
  </form>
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
    margin: 0 0 var(--space-16);
    font-size: var(--ui-2xl);
    font-weight: 600;
  }

  label {
    display: block;
    margin-bottom: var(--space-4);
    font-size: var(--ui-md);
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

  p {
    margin: var(--space-8) 0 0;
    color: var(--muted);
    font-size: var(--ui-md);
    overflow-wrap: anywhere;
  }

  .error {
    display: flex;
    align-items: center;
    gap: var(--space-4);
    color: var(--accent);
  }

  .moving {
    padding: var(--space-12);
    border: 1px solid var(--line);
    border-radius: var(--radius-control);
    color: var(--fg);
  }

  footer {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--space-8);
    margin-top: var(--space-24);
  }
</style>
