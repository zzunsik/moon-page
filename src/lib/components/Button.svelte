<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';

  interface Props extends HTMLButtonAttributes {
    /** 강조 단추, 보통 단추, 숨은 단추(DESIGN.md 8절). */
    kind?: 'primary' | 'normal' | 'ghost';
    children: Snippet;
  }

  let { kind = 'normal', type = 'button', children, ...rest }: Props = $props();
</script>

<button {...rest} {type} class={kind}>{@render children()}</button>

<style>
  button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-4);
    min-height: 34px;
    padding: var(--space-4) var(--space-16);
    border: 1px solid var(--muted);
    border-radius: var(--radius-control);
    background: var(--panel);
    color: var(--fg);
    font: inherit;
    font-size: var(--ui-md);
  }

  button:hover,
  button:active {
    background: var(--hover);
  }

  .ghost {
    border-color: transparent;
    background: transparent;
  }

  .primary {
    border-color: var(--accent);
    background: var(--accent);
    color: var(--accent-fg);
    /* 대비 테마가 글자 뒤에 까는 바탕이 글자를 가린다. 토큰이 이미 시스템 색이라 그대로 쓴다. */
    forced-color-adjust: none;
  }

  .primary:hover {
    background: var(--accent);
    filter: brightness(0.94);
  }

  .primary:active {
    background: var(--accent);
    filter: brightness(0.88);
  }

  button:disabled {
    opacity: 0.45;
    pointer-events: none;
  }
</style>
