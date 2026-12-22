<script lang="ts">
  import AlertBand from './lib/components/AlertBand.svelte';
  import ErrorDialog from './lib/components/ErrorDialog.svelte';
  import UpdateBands from './lib/components/UpdateBands.svelte';
  import { appInfo } from './lib/ipc/commands';
  import { alerts } from './lib/state/alerts.svelte';
  import { text } from './lib/strings/ko';

  const info = appInfo();
</script>

<!-- 띠가 나타나기 전부터 있어야 화면 읽기 프로그램이 새 띠를 읽는다. -->
<div role="status" aria-atomic="false">
  {#each alerts.bands as alert (alert)}
    <AlertBand {alert} onclose={() => alerts.close(alert)} />
  {/each}
  <UpdateBands />
</div>

<main>
  <h1>{text('app.name')}</h1>
  <p>{text('start.notice')}</p>
  <p class="version" aria-live="polite">
    {#await info}
      {text('start.version.loading')}
    {:then { version }}
      {text('start.version.ready', { version })}
    {:catch}
      {text('start.version.failed')}
    {/await}
  </p>
</main>

<!-- 앞의 것 하나만 보인다. close 이벤트는 다음 알림이 뜬 뒤에 오므로 onclose를 그 알림에 묶는다. -->
{#each alerts.dialogs.slice(0, 1) as alert (alert)}
  <ErrorDialog {alert} onclose={() => alerts.close(alert)} />
{/each}

<style>
  :global(#app) {
    display: flex;
    min-height: 100vh;
    flex-direction: column;
  }

  main {
    display: flex;
    box-sizing: border-box;
    flex: 1;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--space-8);
    padding: var(--space-32);
    text-align: center;
  }

  h1 {
    margin: 0;
    font-family: var(--font-body);
    font-size: var(--title-lg);
    font-weight: 600;
  }

  p {
    margin: 0;
    font-size: var(--ui-lg);
  }

  .version {
    color: var(--muted);
    font-size: var(--ui-sm);
  }
</style>
