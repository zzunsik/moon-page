<!-- 책 끝의 "다음 파일 이어 읽기" 카드(docs/DESIGN.md 7.1절, LIB-11). -->
<script lang="ts">
  import { onMount, tick } from 'svelte';
  import type { NextFile } from '../ipc/types/NextFile';
  import { activeTheme } from '../state/theme.svelte';
  import { text } from '../strings/ko';
  import Button from './Button.svelte';

  interface Props {
    next: NextFile;
    /** 본문의 너비 px. */
    width: number;
    /** 쪽 하나를 차지하는 카드인지. 나오면 초점을 받아 Enter로 넘어간다. */
    page?: boolean;
    onopen: () => void;
    onrelocate: () => Promise<void>;
  }

  let { next, width, page = false, onopen, onrelocate }: Props = $props();

  const id = $props.id();
  let card = $state<HTMLElement>();

  const focus = () => card?.querySelector('button')?.focus({ preventScroll: true });
  onMount(() => {
    if (page) focus();
  });

  /** 찾으면 단추가 바뀐다. 초점을 새 단추에 둔다. */
  async function relocate() {
    await onrelocate();
    await tick();
    if (document.activeElement === document.body) focus();
  }
</script>

<div class="end" style:width="{width}px">
  <p class="mark" aria-hidden="true">· · ·</p>
  <!-- 바탕이 --panel이라 글자도 정해진 테마의 색을 쓴다. -->
  <section
    bind:this={card}
    data-next-file
    data-theme={activeTheme.base}
    aria-label={text('next.label')}
    aria-describedby="{id}-finished {id}-next"
  >
    <p id="{id}-finished">{text('next.finished', { name: next.finished })}</p>
    <p class="next" id="{id}-next">{text('next.file', { name: next.file_name })}</p>
    {#if next.missing}<p class="missing">{text('next.missing')}</p>{/if}
    <div class="action">
      {#if next.missing}
        <Button kind="primary" aria-describedby="{id}-next" onclick={() => void relocate()}>
          {text('library.relocate')}
        </Button>
      {:else}
        <Button kind="primary" aria-describedby="{id}-next" onclick={onopen}>
          {text('next.open')}
        </Button>
        {#if page}<kbd>{text('next.key')}</kbd>{/if}
        <span>{text(page ? 'next.hint' : 'next.hint.scroll')}</span>
      {/if}
    </div>
  </section>
</div>

<style>
  .end {
    max-width: 100%;
    margin: 0 auto;
    padding-bottom: var(--space-24);
    font-family: var(--font-ui);
    line-height: 1.5;
    text-align: left;
    word-break: keep-all;
  }

  .mark {
    margin: var(--space-24) 0;
    color: var(--muted);
    font-size: var(--ui-2xl);
    text-align: center;
  }

  /* 낮은 창에서는 자리를 카드에 준다. 초점을 받은 단추가 창 아래로 밀려나지 않는다(NF-A11Y-11). */
  @media (max-height: 340px) {
    .mark {
      display: none;
    }
  }

  section {
    padding: var(--space-16) var(--space-20);
    border: 1px solid var(--line);
    border-radius: var(--radius-card);
    background: var(--panel);
    color: var(--fg);
  }

  section p {
    margin: 0;
    color: var(--muted);
    font-size: var(--ui-sm);
    overflow-wrap: anywhere;
  }

  section .next {
    display: -webkit-box;
    margin: var(--space-4) 0 var(--space-12);
    overflow: hidden;
    -webkit-box-orient: vertical;
    color: var(--fg);
    font-family: var(--font-body);
    font-size: var(--ui-2xl);
    font-weight: 600;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }

  section .missing {
    margin-bottom: var(--space-12);
    color: var(--accent);
  }

  .action {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-8);
    color: var(--muted);
    font-size: var(--ui-sm);
  }

  kbd {
    padding: 0 var(--space-8);
    border: 1px solid var(--line);
    border-radius: var(--radius-control);
    font-family: var(--font-ui);
    font-size: var(--ui-xs);
  }
</style>
