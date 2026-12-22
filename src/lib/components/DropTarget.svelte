<!-- 파일을 창 위로 끄는 동안 창 전체를 덮는 표시(docs/DESIGN.md 7.6절). -->
<script lang="ts">
  import { text } from '../strings/ko';
</script>

<div class="target">
  <p>{text('files.drop')}</p>
</div>

<style>
  .target {
    position: fixed;
    z-index: 3;
    inset: 0;
    display: flex;
    box-sizing: border-box;
    align-items: center;
    justify-content: center;
    padding: var(--space-24);
    border: 2px dashed var(--accent);
    background: var(--scrim);
    pointer-events: none;
  }

  p {
    margin: 0;
    padding: var(--space-16) var(--space-24);
    border-radius: var(--radius-dialog);
    background: var(--panel);
    box-shadow: var(--shadow);
    color: var(--fg);
    font-size: var(--ui-2xl);
    text-align: center;
    word-break: keep-all;
  }
</style>
