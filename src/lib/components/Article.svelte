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
    {const parts = $derived(splitNumber(t))}
    <h2 data-b={b} data-p={i}>
      {#if parts}<span class="number">{parts[0]}</span>{parts[1]}{:else}{t}{/if}
    </h2>
  {:else}
    <p data-b={b} data-p={i} class={{ continued: i === 0 && segment.continued }}>{t}</p>
  {/if}
{/each}

<style>
  /* 화면 읽기 프로그램이 읽을 곳을 알리느라 잠깐만 초점을 받는다(reading-cursor.ts). */
  :is(p, h2):focus {
    outline: none;
  }

  p {
    margin: 0;
    text-indent: var(--indent);
    /* 파일이 문단 안에서 줄을 바꾼 곳(LF)에서 줄을 바꾼다. 그 앞뒤의 빈칸은 그리지 않는다(#239). */
    white-space: pre-line;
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
    /*
      줄 사이에서 쪽이 나뉘지 않게 한다. break-inside: avoid로 하면 제목이 이어질 때 Chromium이
      break-after와 함께 저버려, 제목이 갈라지거나 본문과 떨어진다(#128). 제목 둘과 본문 첫 줄이
      한 쪽에 들어가지 않으면 갈라지거나 떨어진다.
    */
    orphans: 99;
    widows: 99;
    font-size: 1.3em;
    font-weight: 600;
    text-align: center;
  }

  /* 목차처럼 제목이 이어지면 제목 사이에서 쪽을 나눈다. 마지막 둘(부 제목과 장 제목)은 본문과 붙는다. */
  h2:has(+ h2 + h2) {
    break-after: auto;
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
    break-after: avoid;
    margin-bottom: 0.2em;
    color: var(--muted);
    font-size: 0.62em;
    font-weight: 400;
  }
</style>
