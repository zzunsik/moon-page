<!-- 창 맨 위의 알림 띠(docs/DESIGN.md 8장). 화면을 막지 않는다. -->
<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    icon?: Snippet;
    /** `<p>`를 하나 이상 넣는다. */
    children: Snippet;
    buttons: Snippet;
  }

  let { icon, children, buttons }: Props = $props();
</script>

<div class="band">
  {#if icon}<span class="icon">{@render icon()}</span>{/if}
  <div class="message">{@render children()}</div>
  <div class="buttons">{@render buttons()}</div>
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

  .message > :global(p) {
    margin: 0;
  }

  .buttons {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-8);
    margin-left: auto;
  }
</style>
