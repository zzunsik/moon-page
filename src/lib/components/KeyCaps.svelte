<!-- 키캡으로 적은 키 조합(docs/DESIGN.md 8·10장). -->
<script lang="ts">
  import { keyNames } from '../keys/key-map';

  let { combo }: { combo: string } = $props();
</script>

<span class="combo">
  {#each keyNames(combo) as name, i (i)}
    {#if i > 0}<span class="plus">+</span>{/if}<kbd>{name}</kbd>
  {/each}
</span>

<style>
  .combo {
    display: inline-flex;
    align-items: center;
    gap: var(--space-4);
    white-space: nowrap;
  }

  .plus {
    color: var(--muted);
    font-size: var(--ui-xs);
  }

  kbd {
    min-width: 1.5em;
    box-sizing: border-box;
    padding: 1px var(--space-8);
    border: 1px solid var(--line);
    border-bottom-width: 2px;
    border-radius: var(--radius-control);
    background: var(--panel);
    font-family: var(--font-ui);
    font-size: var(--ui-sm);
    text-align: center;
  }
</style>
