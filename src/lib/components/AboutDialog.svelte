<!-- 앱 정보(docs/DESIGN.md 7.3절, APP-05). -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { appInfo, appOpenExternal } from '../ipc/commands';
  import { alerts } from '../state/alerts.svelte';
  import { ProblemReportCopy } from '../state/problem-report.svelte';
  import { activeTheme } from '../state/theme.svelte';
  import { text } from '../strings/ko';
  import Button from './Button.svelte';
  import Icon from './Icon.svelte';
  import NoticesDialog from './NoticesDialog.svelte';

  let { onclose }: { onclose: () => void } = $props();

  const id = $props.id();
  const report = new ProblemReportCopy();
  const info = appInfo();
  let readingNotices = $state(false);
  let dialog: HTMLDialogElement;

  onMount(() => dialog.showModal());

  async function openRepository() {
    try {
      await appOpenExternal('repository');
    } catch (reason) {
      alerts.show(reason);
    }
  }

  // 대화 상자를 연 키를 아직 누르고 있으면, 초점이 옮겨 온 단추까지 눌려 바로 닫힌다.
  function onkeydown(event: KeyboardEvent) {
    const held = event.repeat && (event.key === 'Enter' || event.key === ' ');
    if (held && event.target instanceof HTMLButtonElement) event.preventDefault();
  }
</script>

<!-- 안의 단추에서 올라온 키다. -->
<dialog
  bind:this={dialog}
  {onclose}
  {onkeydown}
  data-theme={activeTheme.base}
  aria-labelledby="{id}-title"
>
  <h2 id="{id}-title">{text('about.title')}</h2>
  {#await info}
    <p>{text('start.version.loading')}</p>
  {:then { version, webview_version, notices_available }}
    <dl>
      <dt>{text('app.name')}</dt>
      <dd>{version}</dd>
      <dt>{text('about.webview')}</dt>
      <dd>{webview_version ?? text('about.webview.unknown')}</dd>
    </dl>
    {#if !notices_available}<p>{text('about.notices.none')}</p>{/if}
  {:catch}
    <p>{text('start.version.failed')}</p>
  {/await}
  <div class="actions">
    {#await info then { notices_available }}
      {#if notices_available}
        <Button onclick={() => (readingNotices = true)}>{text('about.notices')}</Button>
      {/if}
    {:catch}<!-- 고지가 있는지 모른다. 까닭은 위에 보인다. -->{/await}
    <Button onclick={() => void openRepository()}>{text('about.repository')}</Button>
    <Button onclick={report.copy}><Icon name="copy" />{text('report.copy')}</Button>
  </div>
  <p class="result" role="status">{report.message}</p>
  <footer>
    <Button kind="primary" autofocus onclick={() => dialog.close()}>{text('action.close')}</Button>
  </footer>
  {#if readingNotices}<NoticesDialog onclose={() => (readingNotices = false)} />{/if}
</dialog>

<style>
  dialog {
    box-sizing: border-box;
    width: 460px;
    max-width: calc(100vw - 2 * var(--space-24));
    max-height: calc(100vh - 2 * var(--space-24));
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

  dl {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: var(--space-4) var(--space-16);
    margin: var(--space-12) 0 0;
    font-size: var(--ui-lg);
  }

  dt {
    color: var(--muted);
  }

  dd {
    margin: 0;
    overflow-wrap: anywhere;
    /* 문제를 알릴 때 옮겨 적기 쉽게 한다. */
    user-select: text;
  }

  p {
    margin: var(--space-8) 0 0;
    color: var(--muted);
    font-size: var(--ui-lg);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-8);
    margin-top: var(--space-16);
  }

  .result {
    color: var(--fg);
  }

  .result:empty {
    margin: 0;
  }

  footer {
    display: flex;
    justify-content: flex-end;
    margin-top: var(--space-24);
  }
</style>
