<!-- 읽기 화면(docs/DESIGN.md 7.1절). 도구 막대와 진행 정보는 #32, 2단은 #31이 더한다. -->
<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { belongsToControl, shortcut, turnKey } from '../reader/keys';
  import { OpenBook } from '../reader/book.svelte';
  import { defaultTypo, margins, textBox, type Typo } from '../reader/layout';
  import { fonts } from '../state/fonts.svelte';
  import { settings } from '../state/settings.svelte';
  import { view } from '../state/view.svelte';
  import { text } from '../strings/ko';
  import Button from './Button.svelte';
  import CandidateDialog from './CandidateDialog.svelte';
  import PageView from './PageView.svelte';
  import ScrollView from './ScrollView.svelte';
  import ToastBar from './ToastBar.svelte';

  interface Props {
    bookId: number;
    /** 다시 연 것이면 앞의 세션. */
    resume: number | null;
  }

  let { bookId, resume }: Props = $props();

  let width = $state(0);
  let height = $state(0);
  let content = $state<PageView | ScrollView>();

  // 어느 길로 나가든 아직 알리지 않은 위치를 먼저 저장한다.
  view.beforeLeave(() => {
    content?.flush();
    view.lastBook = book.id;
  });

  const book = untrack(
    () =>
      new OpenBook({
        book: bookId,
        resume,
        reopen: view.reopen,
        leave: view.showLibrary,
        shows: (at) => content?.shows(at) ?? false,
      }),
  );
  onDestroy(() => book.close());

  const typo = $derived<Typo>(settings.current ?? defaultTypo);
  const mode = $derived(settings.current?.['reader.mode'] ?? 'page');
  const box = $derived(textBox({ width, height }, typo));
  const margin = $derived(margins[typo['typo.margin']]);
  const line = $derived(typo['typo.size'] * typo['typo.line_height']);

  // 사용자 글꼴은 다 불러온 뒤에 바뀐다. 그때도 설정을 바꾼 것처럼 자리를 지킨다.
  const font = $derived(fonts.family(typo['typo.font']));
  const look = $derived({ ...typo, font });

  // 글을 다시 배치하면 알리지 않은 자리를 찾을 수 없다. 화면을 바꾸기 전에 알린다.
  $effect.pre(() => {
    void [box, look, line];
    untrack(() => content?.flush());
  });

  function onkeydown(event: KeyboardEvent) {
    // 한글을 조합하는 중이거나 대화 상자가 떠 있으면 읽기 화면의 키가 아니다.
    if (event.isComposing || event.defaultPrevented || document.querySelector('dialog[open]')) {
      return;
    }
    const command = shortcut(event);
    if (command) {
      event.preventDefault();
      if (event.repeat) return;
      if (command === 'library') view.showLibrary();
      else changeMode();
      return;
    }
    const direction = turnKey(event);
    if (!direction || !content || belongsToControl(event.target, event.key)) return;
    event.preventDefault();
    void content.turn(direction);
  }

  function changeMode() {
    content?.flush();
    const change = { 'reader.mode': mode === 'page' ? 'scroll' : 'page' } as const;
    // 저장을 기다리지 않고 바로 바꾼다.
    settings.preview(change);
    void settings.save(change);
  }
</script>

<svelte:window {onkeydown} />

<main
  class="reader"
  bind:clientWidth={width}
  bind:clientHeight={height}
  style:padding-top="{margin.top}px"
  style:font-family={font}
  style:font-size="{typo['typo.size']}px"
  style:line-height="{line}px"
  style:text-align={typo['typo.align']}
  style:--indent={typo['typo.indent'] ? '1em' : '0'}
  style:--paragraph-gap="{typo['typo.paragraph_spacing']}em"
>
  <!-- 도구 막대(#32)가 생기면 그쪽으로 옮긴다. -->
  <div class="back">
    <Button kind="ghost" onclick={view.showLibrary}>{text('reader.back')}</Button>
  </div>
  {#if book.ready && book.at && height > 0}
    {@const Content = mode === 'page' ? PageView : ScrollView}
    <h1>{book.ready.title}</h1>
    {#key book.jumps}
      <Content
        bind:this={content}
        start={book.at}
        {box}
        {line}
        typo={look}
        label={text('reader.body')}
        load={(from, direction) => book.segment(from, direction)}
        onmove={(at) => book.moved(at)}
        onerror={(reason, retry) => book.failed(reason, retry)}
      />
    {/key}
  {:else if !book.candidates}
    <p class="opening" role="status">{text('reader.opening')}</p>
  {/if}
</main>

{#if book.candidates}
  <CandidateDialog
    candidates={book.candidates}
    picked={book.picked}
    onpick={(pick) => book.choose(pick)}
    oncancel={view.showLibrary}
  />
{/if}

<ToastBar />

<style>
  /* 본문은 창 안에 들어맞아야 한다. 알림 띠가 뜨면 그만큼 줄어든다. */
  :global(#app:has(> .reader)) {
    height: 100vh;
  }

  .reader {
    position: relative;
    display: flex;
    overflow: hidden;
    box-sizing: border-box;
    min-height: 0;
    flex: 1;
    flex-direction: column;
    align-items: center;
    line-break: strict;
    overflow-wrap: anywhere;
    word-break: normal;
  }

  .back {
    position: absolute;
    top: var(--space-8);
    left: var(--space-8);
    font-family: var(--font-ui);
  }

  .back > :global(button) {
    color: var(--muted);
  }

  /* 화면에는 #32의 도구 막대가 제목을 보인다. */
  h1 {
    position: absolute;
    overflow: hidden;
    width: 1px;
    height: 1px;
    margin: 0;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  /* 보통은 바로 열린다. 늦을 때만 보여 깜박이지 않게 한다. */
  .opening {
    margin: auto;
    animation: late 0s 400ms backwards;
    color: var(--muted);
    font: var(--ui-lg) var(--font-ui);
  }

  @keyframes late {
    from {
      visibility: hidden;
    }
  }
</style>
