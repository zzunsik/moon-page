<!-- 고른 책을 넣을 묶음을 고르거나 새로 만든다. 다른 묶음에서 옮겨 오는 책을 먼저 알린다(LIB-13). -->
<script lang="ts">
  import { onMount } from 'svelte';
  import type { ShelfGroup } from '../ipc/types/ShelfGroup';
  import { showModal } from '../modal';
  import { activeTheme } from '../state/theme.svelte';
  import { text } from '../strings/ko';
  import type { Moving } from '../work-entries';
  import Button from './Button.svelte';
  import Select from './Select.svelte';
  import TextField from './TextField.svelte';

  interface Props {
    /** 고를 수 있는 묶음. */
    groups: readonly ShelfGroup[];
    /** 이미 정한 묶음. 있으면 옮겨 오는 책만 알린다. */
    target: number | null;
    /** 고른 책이 지금 든 묶음. */
    moving: readonly Moving[];
    /** `to`는 있던 묶음의 번호나 새 묶음의 이름이다. 이름이 너무 길면 `too_long`을 돌려준다. */
    onconfirm: (to: number | string) => Promise<'done' | 'too_long'>;
    onclose: () => void;
  }

  let { groups, target, moving, onconfirm, onclose }: Props = $props();

  const id = $props.id();
  const NEW = 'new';
  // svelte-ignore state_referenced_locally
  let chosen = $state(target === null ? NEW : String(target));
  let title = $state('');
  let error = $state<string | null>(null);
  let saving = false;
  let dialog: HTMLDialogElement;
  let input = $state<TextField>();

  const options = $derived([
    { value: NEW, label: text('group.new') },
    ...groups.map((group) => ({ value: String(group.group), label: group.title })),
  ]);
  const leaving = $derived(moving.filter(({ from }) => String(from.group) !== chosen));

  onMount(() => {
    const gone = showModal(dialog);
    input?.focus();
    return gone;
  });

  async function confirm(event: SubmitEvent) {
    event.preventDefault();
    if (saving) return;
    if (chosen === NEW && !title.trim()) return fail(text('group.title.required'));
    saving = true;
    const result = await onconfirm(chosen === NEW ? title : Number(chosen));
    saving = false;
    if (result === 'too_long') fail(text('group.title.too_long'));
    else dialog.close();
  }

  function fail(message: string) {
    error = message;
    input?.focus();
  }
</script>

<dialog bind:this={dialog} {onclose} data-theme={activeTheme.base} aria-labelledby="{id}-title">
  <form onsubmit={confirm}>
    <h2 id="{id}-title">{text('group.put')}</h2>
    {#if target === null}
      {#if groups.length > 0}
        <div class="choose">
          <Select label={text('group.choose')} bind:value={chosen} {options} />
        </div>
      {/if}
      {#if chosen === NEW}
        <TextField
          bind:this={input}
          bind:value={title}
          label={text('group.title')}
          {error}
          oninput={() => (error = null)}
        />
      {/if}
    {/if}
    {#each leaving as { from, count } (from.group)}
      <p>{text('group.moves', { title: from.title, count })}</p>
    {/each}
    <footer>
      <Button kind="ghost" onclick={() => dialog.close()}>{text('action.cancel')}</Button>
      <Button kind="primary" type="submit">{text('group.put')}</Button>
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

  .choose {
    margin-bottom: var(--space-12);
  }

  /* 묶음 이름은 500자까지 쓸 수 있다. */
  .choose :global(select) {
    min-width: 0;
    flex: 1;
  }

  p {
    margin: var(--space-12) 0 0;
    padding: var(--space-12);
    border: 1px solid var(--line);
    border-radius: var(--radius-control);
    color: var(--fg);
    font-size: var(--ui-md);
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
