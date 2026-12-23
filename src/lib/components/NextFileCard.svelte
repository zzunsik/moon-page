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

  /**
   * 누르고 있어 되풀이된 키는 단추에 닿지 않게 한다. 카드가 나오거나 단추가 바뀌기 전부터 누르던 키로
   * 다음 파일이 열리면 안 된다.
   */
  function onkeydown(event: KeyboardEvent) {
    if (event.repeat && (event.key === ' ' || event.key === 'Enter')) event.preventDefault();
  }
</script>

<div class="end" style:width="{width}px">
  <p class="mark" aria-hidden="true">· · ·</p>
  <!-- 바탕이 --panel이라 글자도 정해진 테마의 색을 쓴다. 카드의 단추에 온 키를 받는다. -->
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <section
    bind:this={card}
    data-next-file
    data-theme={activeTheme.base}
    aria-label={text('next.label')}
    aria-describedby="{id}-finished {id}-next"
    {onkeydown}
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
