<script lang="ts">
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

  const report = new ProblemReportCopy();
  const primary = $derived(alert.primary);

  function act(run: () => void) {
    onclose();
    run();
  }
</script>

<div class="band">
  <span class="icon"><Icon name="alert" /></span>
  <div class="message">
    <p>{alert.title} {alert.action}</p>
    {#if report.message}<p>{report.message}</p>{/if}
  </div>
  <div class="buttons">
    {#if primary && primary !== 'report'}
      <Button onclick={() => act(primary.run)}>{primary.label}</Button>
    {/if}
    <Button onclick={report.copy}><Icon name="copy" />{text('report.copy')}</Button>
    <Button kind="ghost" onclick={onclose}>{text('action.close')}</Button>
  </div>
</div>

<style>
  .band {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-8) var(--space-12);
    padding: var(--space-8) var(--space-64);
    border-bottom: 1px solid var(--line);
    background: var(--hover);
    font-size: var(--ui-md);
    word-break: keep-all;
  }

  .icon {
    display: flex;
    color: var(--accent);
  }

  .message {
    min-width: 0;
    flex: 1;
  }

  p {
    margin: 0;
  }

  .buttons {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-8);
    margin-left: auto;
  }
</style>
