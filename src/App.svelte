<script lang="ts">
  import { appInfo } from './lib/ipc/commands';
  import { text } from './lib/strings/ko';

  const info = appInfo();
</script>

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

<style>
  main {
    display: flex;
    box-sizing: border-box;
    min-height: 100vh;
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
