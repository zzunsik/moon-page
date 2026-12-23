<!-- 아래 여백의 진행 정보 한 줄(docs/DESIGN.md 7.1절). -->
<script lang="ts">
  import { text } from '../strings/ko';

  interface Props {
    /** 장 이름. 색인이 끝나기 전이면 "준비 중"이고, 모르면 `null`이다. */
    chapter: string | null;
    /** 읽은 만큼(0~1). */
    progress: number;
    /** 본문 아래 여백(px). */
    margin: number;
  }

  let { chapter, progress, margin }: Props = $props();

  // 서재의 진행률(reading-status.ts)과 같게 반올림한다.
  const percent = $derived(text('reader.percent', { percent: Math.round(progress * 100) }));
</script>

<p style:--margin="{margin}px">
  {#if chapter !== null}
    <span class="chapter">{chapter}</span>
    <span>{text('reader.separator')}</span>
  {/if}
  <span>{percent}</span>
</p>

<style>
  /* 글자를 키워 여백이 모자라면 본문 대신 창 아래쪽으로 붙는다. */
  p {
    position: absolute;
    right: var(--space-24);
    bottom: min(30px, var(--margin) - 1.5em - 4px);
    left: var(--space-24);
    display: flex;
    justify-content: center;
    margin: 0;
    color: var(--muted);
    font-size: var(--ui-sm);
    line-height: 1.5;
    white-space: pre;
  }

  .chapter {
    overflow: hidden;
    min-width: 0;
    text-overflow: ellipsis;
  }

  span:not(.chapter) {
    flex: none;
  }
</style>
