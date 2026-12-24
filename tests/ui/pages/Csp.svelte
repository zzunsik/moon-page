<script lang="ts">
  import { fade } from 'svelte/transition';

  let width = $state(40);
  let shown = $state(false);
  const spread = { style: 'width: 70px' };
</script>

<!-- 값이 고정된 style="…"은 CSP 위반으로 기록되므로 쓰지 않는다(docs/architecture.md 13장). -->
<div data-testid="dynamic" style="width: {width}px">값</div>
<div data-testid="spread" {...spread}>펼침</div>
<button onclick={() => (width = 60)}>너비 바꾸기</button>
<button onclick={() => (shown = !shown)}>전환</button>
{#if shown}
  <p data-testid="faded" transition:fade={{ duration: 60_000 }}>나타남</p>
{/if}
