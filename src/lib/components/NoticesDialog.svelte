<!-- 라이선스 고지. 글자 그대로 보이고 HTML로 해석하지 않는다(docs/architecture.md 3.3절). -->
<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { appNotices } from '../ipc/commands';
  import { showModal } from '../modal';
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
    const gone = showModal(dialog);
    void load();
    return gone;
  });

  async function load() {
    status = 'loading';
    // 다시 시도 단추가 사라져도 초점이 남게 대화 상자에 둔다. 빈 글에 미리 두면 글이 온 뒤에
    // 다시 초점을 줘도 이벤트가 나지 않아, 화면 읽기 프로그램이 글로 가지 않는다(#192).
    dialog.focus();
    try {
      notices = await appNotices();
      status = 'ready';
    } catch {
      status = 'failed';
      return;
    }
    await tick();
    // 바로 방향키로 읽을 수 있게 글로 옮긴다. 기다리는 동안 사용자가 옮긴 초점은 빼앗지 않는다.
    if (document.activeElement === dialog) body.focus();
  }
</script>

<dialog
  bind:this={dialog}
  {onclose}
  tabindex="-1"
  data-theme={activeTheme.base}
  aria-labelledby="{id}-title"
  aria-describedby="{id}-status"
>
  <div class="frame">
    <h2 id="{id}-title">{text('about.notices')}</h2>
    <p id="{id}-status" class="status" role="status">
      {#if status !== 'ready'}{text(`notices.${status}`)}{/if}
    </p>
    <!-- 초점을 받아야 키보드로 스크롤한다. 읽을 글이 없는 동안에는 받지 않는다. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div
      bind:this={body}
      class="body"
      role="region"
      aria-labelledby="{id}-title"
      tabindex={status === 'ready' ? 0 : undefined}
    >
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
    width: 800px;
    max-width: calc(100vw - 2 * var(--space-24));
    max-height: calc(100vh - 2 * var(--space-24));
    padding: 0;
    border: 1px solid var(--line);
    border-radius: var(--radius-dialog);
    background: var(--panel);
    box-shadow: var(--shadow);
    color: var(--fg);
  }

  /* 바깥의 가림막 위에서는 대비가 3:1이 안 된다. 테두리 안쪽의 --panel 위에 그린다(DESIGN.md 11.1절). */
  dialog:focus-visible {
    outline-offset: -4px;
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
