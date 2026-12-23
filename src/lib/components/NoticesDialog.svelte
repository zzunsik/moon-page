<!-- 라이선스 고지. 글자 그대로 보이고 HTML로 해석하지 않는다(docs/architecture.md 3.3절). -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { appNotices } from '../ipc/commands';
  import { activeTheme } from '../state/theme.svelte';
  import { text } from '../strings/ko';
  import Button from './Button.svelte';

  let { onclose }: { onclose: () => void } = $props();

  const id = $props.id();
  let notices = $state('');
  let status = $state<'loading' | 'ready' | 'failed'>('loading');
  let dialog: HTMLDialogElement;
  let body: HTMLElement;

  onMount(() => {
    dialog.showModal();
    void load();
  });

  async function load() {
    status = 'loading';
    // 다시 시도 단추가 사라지므로 초점을 글로 옮긴다. 바로 방향키로 읽을 수 있다.
    body.focus();
    try {
      notices = await appNotices();
      status = 'ready';
    } catch {
      status = 'failed';
    }
  }
</script>

<dialog bind:this={dialog} {onclose} data-theme={activeTheme.base} aria-labelledby="{id}-title">
  <div class="frame">
    <h2 id="{id}-title">{text('about.notices')}</h2>
    <p class="status" role="status">
      {#if status !== 'ready'}{text(`notices.${status}`)}{/if}
    </p>
    <!-- 초점을 받아야 키보드로 스크롤한다. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div bind:this={body} class="body" role="region" aria-labelledby="{id}-title" tabindex="0">
      {notices}
    </div>
    <footer>
      {#if status === 'failed'}
        <Button onclick={() => void load()}>{text('action.retry')}</Button>
      {/if}
      <Button kind="primary" onclick={() => dialog.close()}>{text('action.close')}</Button>
    </footer>
  </div>
</dialog>

<style>
  dialog {
    box-sizing: border-box;
    width: 720px;
    max-width: calc(100vw - 2 * var(--space-24));
    max-height: calc(100vh - 2 * var(--space-24));
    padding: 0;
    border: 1px solid var(--line);
    border-radius: var(--radius-dialog);
    background: var(--panel);
    box-shadow: var(--shadow);
    color: var(--fg);
  }

  dialog::backdrop {
    background: var(--scrim);
  }

  /* 글을 읽어 오는 동안에도 크기가 같고, 글자를 키워도 단추는 보인다. */
  .frame {
    display: flex;
    box-sizing: border-box;
    height: calc(100vh - 2 * var(--space-24) - 2px);
    flex-direction: column;
    padding: var(--space-24);
  }

  h2 {
    margin: 0;
    font-size: var(--ui-2xl);
    font-weight: 600;
  }

  .status {
    margin: var(--space-8) 0;
    color: var(--muted);
    font-size: var(--ui-lg);
  }

  .body {
    overflow-y: auto;
    min-height: 0;
    flex: 1;
    padding: var(--space-12);
    border: 1px solid var(--line);
    border-radius: var(--radius-tile);
    font-size: var(--ui-md);
    line-height: 1.5;
    overflow-wrap: anywhere;
    user-select: text;
    white-space: pre-wrap;
  }

  .body:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  footer {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--space-8);
    margin-top: var(--space-16);
  }
</style>
