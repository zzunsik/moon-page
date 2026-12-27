<!-- 제목 글자로 만든 표지(docs/DESIGN.md 3.5절). 제목과 작가는 옆의 글자가 전하므로 숨긴다. -->
<script lang="ts">
  interface Props {
    /** 색을 정한다. 제목을 고쳐도 표지 색이 그대로다. */
    book: number;
    title: string;
    author: string | null;
    size?: 'grid' | 'card' | 'panel';
    /** 파일이 없는 책. */
    faded?: boolean;
  }

  let { book, title, author, size = 'grid', faded = false }: Props = $props();

  // 이어지는 번호의 색이 멀어지게 황금각으로 돌린다.
  const hue = $derived(Math.round(book * 137.5) % 360);
</script>

<div class={['cover', size, { faded }]} style:--h={hue} aria-hidden="true">
  <span class="title">{title}</span>
  {#if author}<span class="author">{author}</span>{/if}
</div>

<style>
  /* 그림이라 글자도 px다. 글자만 키워도 표지 안에서 넘치지 않는다. */
  .cover {
    --saturation: 22%;
    --background: 86%;
    --text: 18%;

    display: flex;
    box-sizing: border-box;
    width: 148px;
    aspect-ratio: 5 / 7;
    flex: none;
    flex-direction: column;
    justify-content: space-between;
    padding: 18px 14px;
    overflow: hidden;
    border-radius: var(--radius-cover);
    background: hsl(var(--h) var(--saturation) var(--background));
    box-shadow: inset 3px 0 0 rgb(0 0 0 / 6%);
    color: hsl(var(--h) 30% var(--text));
    text-align: left;
  }

  :global([data-theme='dark']) .cover {
    --saturation: 16%;
    --background: 27%;
    --text: 86%;
  }

  :global([data-theme='sepia']) .cover {
    --saturation: 26%;
    --background: 80%;
  }

  .title {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    font-family: var(--font-body);
    font-size: 15px;
    font-weight: 600;
    -webkit-line-clamp: 6;
    line-clamp: 6;
    line-height: 1.35;
    overflow-wrap: anywhere;
    word-break: keep-all;
  }

  .author {
    overflow: hidden;
    flex: none;
    font-size: 11px;
    opacity: 0.8;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /*
   * 바탕만 흐린다(불투명도 0.38). 글자까지 흐리면 대비가 4.5:1보다 낮아진다.
   */
  .faded {
    background: color-mix(
      in srgb,
      hsl(var(--h) var(--saturation) var(--background)) 38%,
      var(--bg)
    );
    color: var(--muted);
  }

  .faded .author {
    opacity: 1;
  }

  .card {
    width: 92px;
    padding: 10px 9px;
  }

  .card .title {
    font-size: 12px;
  }

  .panel {
    width: 64px;
    padding: 8px 6px;
  }

  .panel .title {
    font-size: 10px;
    -webkit-line-clamp: 4;
    line-clamp: 4;
  }

  .panel .author {
    font-size: 9px;
  }

  /* 대비 테마에서는 표지 색을 없앤다(DESIGN.md 3.6절). */
  @media (forced-colors: active) {
    .cover {
      border: 1px solid var(--line);
    }
  }
</style>
