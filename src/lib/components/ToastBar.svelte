<!--
  본문 아래 여백의 토스트(docs/DESIGN.md 8장). 높이를 알려 읽기 화면이 본문을 가리지 않게 비킨다.
  화면 읽기 프로그램이 읽게, 비어 있어도 자리를 둔다.
-->
<script lang="ts">
  import { TOAST_BOTTOM } from '../reader/layout';
  import { activeTheme } from '../state/theme.svelte';
  import { toasts, type Toast } from '../state/toasts.svelte';
  import { text } from '../strings/ko';
  import Icon from './Icon.svelte';

  interface Props {
    /** 토스트가 차지한 높이(px). 없으면 0이다. */
    height?: number;
  }

  let { height = $bindable(0) }: Props = $props();

  const SHOWN_MS = 6000;

  const toast = $derived<Toast | undefined>(toasts.queue[0]);

  $effect(() => {
    if (!toast || toast.action || toast.stays) return;
    const shown = toast;
    const timer = setTimeout(() => toasts.close(shown), SHOWN_MS);
    return () => clearTimeout(timer);
  });

  function act({ action }: Toast) {
    toasts.close(toast!);
    action?.run();
  }
</script>

<div
  class="place"
  role="status"
  data-theme={activeTheme.base}
  bind:clientHeight={height}
  style:bottom="{TOAST_BOTTOM}px"
>
  {#if toast}
    <div class="toast">
      <span>{toast.message}</span>
      {#if toast.action}
        <button type="button" class="act" onclick={() => act(toast)}>{toast.action.label}</button>
      {/if}
      <button type="button" aria-label={text('action.close')} onclick={() => toasts.close(toast)}>
        <Icon name="close" size={16} />
      </button>
    </div>
  {/if}
</div>

<style>
  .place {
    position: absolute;
    right: var(--space-24);
    left: var(--space-24);
    display: flex;
    justify-content: center;
    pointer-events: none;
  }

  .toast {
    display: flex;
    max-width: 640px;
    align-items: center;
    gap: var(--space-12);
    padding: var(--space-8) var(--space-8) var(--space-8) var(--space-16);
    border: 1px solid transparent;
    border-radius: var(--radius-card);
    animation: appear 120ms;
    background: var(--fg);
    box-shadow: var(--shadow);
    color: var(--bg);
    font-size: var(--ui-md);
    pointer-events: auto;
    word-break: keep-all;
  }

  @keyframes appear {
    from {
      opacity: 0;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .toast {
      animation: none;
    }
  }

  button {
    display: grid;
    min-width: 28px;
    min-height: 28px;
    flex: none;
    padding: 0 var(--space-4);
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: inherit;
    font: inherit;
    place-items: center;
  }

  /* 바탕이 글자색이라 강조색 테두리는 잘 보이지 않는다. */
  button:focus-visible {
    outline-color: currentcolor;
    outline-offset: 0;
  }

  .act {
    padding: 0 var(--space-8);
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 3px;
  }

  /* 대비 테마는 글 뒤에 바탕색 판을 깐다. 글자색과 바탕색을 뒤집으면 글이 판과 같은 색이 된다. */
  @media (forced-colors: active) {
    .toast {
      background: Canvas;
      color: CanvasText;
    }
  }
</style>
