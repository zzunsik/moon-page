<!-- 조각 하나의 글(docs/architecture.md 4.2절). 모양은 읽기 화면이 준 CSS 변수를 따른다. -->
<script lang="ts">
  import type { Segment } from '../ipc/types/Segment';
  import { splitNumber } from '../reader/headings';

  let { segment }: { segment: Segment } = $props();
</script>

<!-- 글자 위치를 세므로 요소 사이에 빈칸을 넣지 않는다. -->
{#each segment.paragraphs as { b, t, heading }, i (i)}
  {#if heading}
    {@const parts = splitNumber(t)}
    <h2 data-b={b} data-p={i}>
      {#if parts}<span class="number">{parts[0]}</span>{parts[1]}{:else}{t}{/if}
    </h2>
  {:else}
    <p data-b={b} data-p={i} class:continued={i === 0 && segment.continued}>{t}</p>
  {/if}
{/each}

<style>
  p {
    margin: 0;
    text-indent: var(--indent);
  }

  p + p {
    margin-top: var(--paragraph-gap);
  }

  .continued {
    text-indent: 0;
  }

  h2 {
    margin: 1.2em 0 1.8em;
    break-after: avoid;
    font-size: 1.3em;
    font-weight: 600;
    text-align: center;
  }

  h2:first-child {
    margin-top: 0;
  }

  .number {
    display: block;
    margin-bottom: 0.2em;
    color: var(--muted);
    font-size: 0.62em;
    font-weight: 400;
  }
</style>
