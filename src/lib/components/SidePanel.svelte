<!-- 옆 패널의 틀(docs/DESIGN.md 7.3·7.4절, 8장). 설정 시트, 책 정보, 목차 서랍이 쓴다. -->
<script lang="ts">
  import { onMount, tick, type Snippet } from 'svelte';
  import { afterModals, restoreFocus } from '../modal';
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
    /** 닫힐 때 초점을 연 단추로 돌려줄지. 적지 않으면 돌려준다. */
    returnsFocus?: () => boolean;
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
    returnsFocus = () => true,
    children,
  }: Props = $props();

  /**
   * 초점이 있는 컨트롤의 위아래로 비워 둘 자리(px). 초점 표시의 간격 2px과 선 2px에 1px을 더했다. 라디오의
   * 표시는 테두리 1px만큼 더 큰 줄이나 타일에 그리고, 스크롤한 자리도 1px 안에서 어긋난다(#236).
   */
  const FOCUS_RING = 5;

  const id = $props.id();
  let panel: HTMLElement;
  let close: HTMLButtonElement;
  /** 창 안에서 패널 위에 있는 머리와 알림 띠의 높이(px). */
  let above = $state(0);
  /** 패널이 쓸 수 있는 높이(px). 얼마나 줄었는지 볼 때만 쓴다. 패널의 높이는 CSS가 정한다. */
  let room = $state(window.innerHeight);
  let bottomLine = $state<HTMLElement>();
  let footerHeight = $state(0);
  const opener = document.activeElement as HTMLElement | null;

  function fit() {
    // 패널은 창 위에 붙어 멈추므로, 함께 밀려 올라가는 부모로 잰다.
    above = Math.max(0, panel.parentElement!.getBoundingClientRect().top);
    // 글자를 키우고 띠가 여럿 뜨면 남는 곳이 거의 없다. 그때는 절반을 쓰고 문서를 내려서 본다.
    room = Math.max(window.innerHeight - above, window.innerHeight / 2);
    footerHeight = bottomLine?.offsetHeight ?? 0;
  }

  onMount(() => {
    fit();
    // 띠가 뜨거나 사라지면 부모가 줄거나 문서가 길어진다. 그 자리에서 높이를 바꾸면
    // 관찰이 끝나지 않았다는 오류가 나므로 다음 프레임에 맞춘다.
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    });
    observer.observe(panel.parentElement!);
    observer.observe(document.documentElement);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  });

  // 창이 줄거나 바닥 줄이 높아지면, 방금까지 보이던 초점이 그 밑에 깔린 만큼만 내린다.
  // 그전부터 가려 있었으면 다른 곳을 보던 중이므로 두고, 왼쪽 서랍은 내용이 스스로 맞춘다.
  let usable = Infinity;
  $effect(() => {
    const lost = usable - (room - footerHeight);
    usable = room - footerHeight;
    const focused = document.activeElement;
    if (side === 'left' || lost <= 0 || !focused || !panel.contains(focused)) return;
    if (focused.closest('footer')) return;
    const { bottom, height } = (focused.closest('label') ?? focused).getBoundingClientRect();
    // 창이 잠깐 아주 작아진 것이면 내려도 보이지 않고, 창이 돌아온 뒤에 내려간 자리만 남는다.
    if (height + FOCUS_RING > usable) return;
    const covered = bottom + FOCUS_RING - (panel.getBoundingClientRect().bottom - footerHeight);
    if (covered > 0 && covered <= lost + FOCUS_RING) panel.scrollTop += Math.ceil(covered);
  });

  onMount(() => {
    // 안의 내용이 스스로 초점을 가져갔으면 그대로 둔다.
    if (!panel.contains(document.activeElement)) close.focus();
    // 덮인 본문의 inert가 풀리고, 그사이 뜬 대화 상자도 닫힌 뒤에야 연 단추가 초점을 받는다. 다른 패널로 바뀌었으면 그 패널에 둔다.
    return () => {
      if (!returnsFocus()) return;
      void tick().then(() => afterModals(() => restoreFocus(opener)));
    };
  });

  function onkeydown(event: KeyboardEvent) {
    // 글자나 띠가 막 바뀌었으면 아직 옛 높이다. 초점이 옮겨 가며 스크롤하기 전에 맞춘다.
    if (event.key === 'Tab') fit();
    // 위에 뜬 대화 상자의 Esc는 그 대화 상자만, 한글을 조합하는 중의 Esc는 조합만 끝낸다.
    if (event.key !== 'Escape' || event.isComposing) return;
    if ((event.target as Element).closest?.('dialog')) return;
    // 읽기 화면의 Esc가 이어서 도구 막대까지 닫지 않게 한다.
    event.preventDefault();
    onclose(false);
  }
</script>

<svelte:window {onkeydown} onscroll={fit} onresize={fit} />

<!-- 글자가 안 보이는 사용자 색을 골라도 되돌릴 수 있게, 패널의 글자와 바탕은 정해진 테마의 것을 쓴다. -->
<aside
  bind:this={panel}
  class={side}
  data-theme={activeTheme.base}
  role={covering ? 'dialog' : undefined}
  aria-modal={covering ? 'true' : undefined}
  aria-labelledby="{id}-title"
  style:width="{width}px"
  style:--above="{above}px"
  style:scroll-padding-top={side === 'right' ? `${FOCUS_RING}px` : undefined}
  style:scroll-padding-bottom={side === 'right' ? `${footerHeight + FOCUS_RING}px` : undefined}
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
  {#if footer}<footer bind:this={bottomLine} bind:offsetHeight={footerHeight}>
      {@render footer()}
    </footer>{/if}
</aside>

<style>
  aside {
    /*
     * 위의 room과 같은 셈이다. innerHeight는 정수라, 화면 배율이 125%이면 실제 창보다 커서 문서가 1px쯤
     * 길어지기도 한다(#108). vh는 반올림하지 않는다.
     */
    --room: max(100vh - var(--above), 50vh);

    /* 서재를 한참 내린 뒤에 열어도 보이는 자리에 온다. */
    position: sticky;
    top: 0;
    box-sizing: border-box;
    min-height: min(100%, var(--room));
    max-height: var(--room);
    align-self: start;
    overflow-y: auto;
    /* 끝까지 내려도 뒤의 서재가 따라 움직이지 않는다. */
    overscroll-behavior: contain;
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
