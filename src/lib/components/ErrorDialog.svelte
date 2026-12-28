<script lang="ts">
  import { onMount } from 'svelte';
  import { showModal } from '../modal';
  import type { Alert } from '../state/alerts.svelte';
  import { ProblemReportCopy } from '../state/problem-report.svelte';
  import { text } from '../strings/ko';
  import Button from './Button.svelte';
  import Icon from './Icon.svelte';

  interface Props {
    alert: Alert;
    onclose: () => void;
  }

  let { alert, onclose }: Props = $props();

  const id = $props.id();
  const report = new ProblemReportCopy();
  const primary = $derived(alert.primary);
  let dialog: HTMLDialogElement;

  onMount(() => {
    const gone = showModal(dialog);
    alert.isClosed = () => !dialog.open;
    return gone;
  });

  function act(run: () => void) {
    dialog.close();
    // close 이벤트는 나중에 온다. 먼저 치워야 run에서 같은 오류가 다시 나도 알린다.
    onclose();
    run();
  }
</script>

<dialog bind:this={dialog} {onclose} aria-labelledby="{id}-title" aria-describedby="{id}-action">
  <header>
    <span class="icon"><Icon name="alert" size={22} /></span>
    <h2 id="{id}-title">{alert.title}</h2>
  </header>
  <p id="{id}-action">{alert.action}</p>
  <p class="result" role="status">{report.message}</p>
  <footer>
    {#if primary}
      <Button kind="ghost" onclick={() => dialog.close()}>{text('action.close')}</Button>
    {/if}
    <Button
      kind={primary === 'report' ? 'primary' : 'normal'}
      autofocus={primary === 'report'}
      onclick={report.copy}
    >
      <Icon name="copy" />{text('report.copy')}
    </Button>
    {#if !primary}
      <Button kind="primary" autofocus onclick={() => dialog.close()}>
        {text('action.close')}
      </Button>
    {:else if primary !== 'report'}
      <Button kind="primary" autofocus onclick={() => act(primary.run)}>{primary.label}</Button>
    {/if}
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

  header {
    display: flex;
    gap: var(--space-8);
  }

  .icon {
    display: flex;
    height: calc(1.5 * var(--ui-2xl));
    align-items: center;
    color: var(--accent);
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

  .result {
    color: var(--fg);
  }

  .result:empty {
    margin: 0;
  }

  footer {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--space-8);
    margin-top: var(--space-24);
  }
</style>
