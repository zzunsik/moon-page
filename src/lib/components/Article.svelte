<!-- 조각 하나의 글(docs/architecture.md 4.2절). 모양은 읽기 화면이 준 CSS 변수를 따른다. -->
<script lang="ts">
  import type { Segment } from '../ipc/types/Segment';
  import { foundIn, getFound } from '../reader/found';
  import { splitNumber } from '../reader/headings';
  import { rangeOf } from '../reader/places';

  let { segment }: { segment: Segment } = $props();

  const HIGHLIGHT = 'found';
  const found = getFound();

  // 글을 감싸는 요소를 더하지 않아 글자 위치와 배치가 그대로다.
  $effect(() => {
    const current = found();
    const place = current && foundIn(segment, current);
    const article = place && document.querySelector(`[data-seg="${segment.start}"]`);
    const range = article && rangeOf(article, place, place.length);
    if (!range) return;
    let highlight = CSS.highlights.get(HIGHLIGHT);
    if (!highlight) CSS.highlights.set(HIGHLIGHT, (highlight = new Highlight()));
    highlight.add(range);
    return () => highlight.delete(range);
  });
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
    /* 번호 줄과 이름 줄이 두 쪽으로 갈라지지 않게 한다. 한 쪽보다 긴 제목은 그래도 나뉜다. */
    break-inside: avoid;
    break-after: avoid;
    font-size: 1.3em;
    font-weight: 600;
    text-align: center;
  }

  h2:first-child {
    margin-top: 0;
  }

  :global(::highlight(found)) {
    background: var(--accent);
    color: var(--accent-fg);
  }

  @media (forced-colors: active) {
    :global(::highlight(found)) {
      background: Highlight;
      color: HighlightText;
    }
  }

  .number {
    display: block;
    margin-bottom: 0.2em;
    color: var(--muted);
    font-size: 0.62em;
    font-weight: 400;
  }
</style>
