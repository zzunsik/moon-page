<!-- 옆 패널의 틀(docs/DESIGN.md 7.3·7.4절, 8장). 설정 시트, 책 정보, 목차 서랍이 쓴다. -->
<script lang="ts">
  import { onMount, tick, type Snippet } from 'svelte';
  import { activeTheme } from '../state/theme.svelte';
  import { text } from '../strings/ko';
  import Icon from './Icon.svelte';

  interface Props {
    title: string;
    note?: string;
    /** 붙는 쪽. 왼쪽 서랍은 머리, 탭, 바닥을 두고 내용만 스크롤한다. */
    side?: 'left' | 'right';
    /** 서랍의 머리 아래에 두는 탭. */
    tabs?: Snippet;
    /** 바닥 한 줄. 패널 안을 스크롤해도 자리를 지킨다. */
    footer?: Snippet;
    /** 너비 px. */
    width: number;
    /** 작은 창이라 본문을 덮는지. 덮을 때는 대화 상자로 읽힌다. */
    covering: boolean;
    /** `byMouse`는 키보드가 아니라 마우스로 닫았는지다. */
    onclose: (byMouse: boolean) => void;
    children: Snippet;
  }

  let {
    title,
    note,
    side = 'right',
    tabs,
    footer,
    width,
    covering,
    onclose,
    children,
  }: Props = $props();

  const id = $props.id();
  let panel: HTMLElement;
  let close: HTMLButtonElement;
  let footerHeight = $state(0);
  const opener = document.activeElement as HTMLElement | null;

  onMount(() => {
    // 안의 내용이 스스로 초점을 가져갔으면 그대로 둔다.
    if (!panel.contains(document.activeElement)) close.focus();
    // 덮인 본문의 inert가 풀린 뒤에야 연 단추가 초점을 받는다. 다른 패널로 바뀌었으면 그 패널에 둔다.
    return () =>
      void tick().then(() => {
        if (document.activeElement === document.body) opener?.focus();
      });
  });

  function onkeydown(event: KeyboardEvent) {
    // 위에 뜬 대화 상자의 Esc는 그 대화 상자만, 한글을 조합하는 중의 Esc는 조합만 끝낸다.
    if (event.key !== 'Escape' || event.isComposing) return;
    if ((event.target as Element).closest?.('dialog')) return;
    // 읽기 화면의 Esc가 이어서 도구 막대까지 닫지 않게 한다.
    event.preventDefault();
    onclose(false);
  }
</script>

<svelte:window {onkeydown} />

<!-- 글자가 안 보이는 사용자 색을 골라도 되돌릴 수 있게, 패널의 글자와 바탕은 정해진 테마의 것을 쓴다. -->
<aside
  bind:this={panel}
  class={side}
  data-theme={activeTheme.base}
  role={covering ? 'dialog' : undefined}
  aria-modal={covering ? 'true' : undefined}
  aria-labelledby="{id}-title"
  style:width="{width}px"
  style:scroll-padding-bottom={side === 'right' ? `${footerHeight}px` : undefined}
>
  <header>
    <h2 id="{id}-title">{title}</h2>
    <button
      bind:this={close}
      type="button"
      aria-label={text('action.close')}
      onclick={({ detail }) => onclose(detail > 0)}
    >
      <Icon name="close" size={18} />
    </button>
    {#if note}<p>{note}</p>{/if}
  </header>
  {@render tabs?.()}
  <div class="content">{@render children()}</div>
  {#if footer}<footer bind:offsetHeight={footerHeight}>{@render footer()}</footer>{/if}
</aside>

<style>
  aside {
    /* 서재를 한참 내린 뒤에 열어도 보이는 자리에 온다. */
    position: sticky;
    top: 0;
    box-sizing: border-box;
    min-height: min(100%, 100vh);
    max-height: 100vh;
    align-self: start;
    overflow-y: auto;
    max-width: 100vw;
    background: var(--panel);
    box-shadow: var(--shadow);
    color: var(--fg);
  }

  .right {
    border-left: 1px solid var(--line);
  }

  .left {
    display: flex;
    flex-direction: column;
    overflow: hidden;
    border-right: 1px solid var(--line);
  }

  header {
    display: grid;
    grid-template-columns: 1fr auto;
    align-items: center;
    padding: var(--space-12) var(--space-20);
    border-bottom: 1px solid var(--line);
  }

  h2 {
    margin: 0;
    font-size: var(--ui-xl);
    font-weight: 600;
  }

  p {
    margin: 0;
    color: var(--muted);
    font-size: var(--ui-sm);
  }

  button {
    display: grid;
    width: 32px;
    height: 32px;
    padding: 0;
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--muted);
    place-items: center;
  }

  button:hover {
    background: var(--hover);
  }

  .content {
    padding: var(--space-16) var(--space-20);
  }

  .left > .content {
    position: relative;
    min-height: 0;
    flex: 1;
    overflow-y: auto;
    padding: var(--space-8);
  }

  .left > header {
    flex: none;
  }

  .left h2 {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  footer {
    flex: none;
    padding: var(--space-12) var(--space-20);
    border-top: 1px solid var(--line);
    color: var(--muted);
    font-size: var(--ui-sm);
  }

  /* 왼쪽 서랍은 내용만, 오른쪽 패널은 전체가 스크롤한다. */
  .right > footer {
    position: sticky;
    bottom: 0;
    background: var(--panel);
  }
</style>
