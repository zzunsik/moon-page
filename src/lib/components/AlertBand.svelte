<script lang="ts">
  import type { Alert } from '../state/alerts.svelte';
  import { ProblemReportCopy } from '../state/problem-report.svelte';
  import { text } from '../strings/ko';
  import Band from './Band.svelte';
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

<Band>
  {#snippet icon()}<Icon name="alert" />{/snippet}
  <p>{alert.title} {alert.action}</p>
  {#if report.message}<p>{report.message}</p>{/if}
  {#snippet buttons()}
    {#if primary && primary !== 'report'}
      <Button onclick={() => act(primary.run)}>{primary.label}</Button>
    {/if}
    <Button onclick={report.copy}><Icon name="copy" />{text('report.copy')}</Button>
    <Button kind="ghost" onclick={onclose}>{text('action.close')}</Button>
  {/snippet}
</Band>
