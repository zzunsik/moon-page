<!-- 설정 시트의 구역 하나(docs/DESIGN.md 7.3절). -->
<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    title: string;
    children: Snippet;
  }

  let { title, children }: Props = $props();

  const id = $props.id();
</script>

<section aria-labelledby={id}>
  <h3 {id}>{title}</h3>
  {@render children()}
</section>

<style>
  section {
    display: flex;
    flex-direction: column;
    gap: var(--space-8);
  }

  h3 {
    margin: 0;
    color: var(--muted);
    font-size: var(--ui-sm);
    font-weight: 600;
  }
</style>
