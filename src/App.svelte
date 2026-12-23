<script lang="ts">
  import { untrack } from 'svelte';
  import AlertBand from './lib/components/AlertBand.svelte';
  import DropTarget from './lib/components/DropTarget.svelte';
  import ErrorDialog from './lib/components/ErrorDialog.svelte';
  import FilesBand from './lib/components/FilesBand.svelte';
  import FolderBand from './lib/components/FolderBand.svelte';
  import Library from './lib/components/Library.svelte';
  import Reader from './lib/components/Reader.svelte';
  import UpdateBands from './lib/components/UpdateBands.svelte';
  import { alerts } from './lib/state/alerts.svelte';
  import { files } from './lib/state/files.svelte';
  import { fonts } from './lib/state/fonts.svelte';
  import { fullscreen } from './lib/state/fullscreen.svelte';
  import { settings } from './lib/state/settings.svelte';
  import { activeTheme } from './lib/state/theme.svelte';
  import { view } from './lib/state/view.svelte';
  import { setTheme } from './lib/theme/theme';

  let panelOpen = $state(false);
  /** 서재에서 작품으로 묶을 책을 고르는 중인지. */
  let pickingBooks = $state(false);
  /** 읽기 화면의 패널이 본문을 덮고 있는지. 덮는 기준을 읽기 화면이 정한다. */
  let bodyCovered = $state(false);
  let windowWidth = $state(window.innerWidth);
  // 작은 창에서는 옆 패널이 본문을 덮는다(docs/DESIGN.md 6.1절).
  const covering = $derived(windowWidth < 960);

  $effect(() => {
    if (settings.current) setTheme(settings.current);
  });

  // 책을 열기 전에 미리 받아, 여는 순간 글꼴이 바뀌지 않게 한다.
  const userFont = $derived.by(() => {
    const font = settings.current?.['typo.font'];
    return typeof font === 'object' ? font.user : null;
  });
  $effect(() => {
    const id = userFont;
    untrack(() => void fonts.use(id));
  });

  function onkeydown(event: KeyboardEvent) {
    const { ctrlKey, altKey, shiftKey, metaKey } = event;
    if (event.key === 'F11' && !ctrlKey && !altKey && !shiftKey && !metaKey) {
      event.preventDefault();
      if (!event.repeat) fullscreen.toggle();
      return;
    }
    // 읽기 화면의 Esc는 막대까지 닫은 뒤라야 하므로 Reader가 본다.
    if (event.key === 'Escape' && view.current.name === 'library') {
      // 패널, 책 고르기, 대화 상자는 스스로 닫는다. 하나씩 닫게 전체 화면은 그대로 둔다.
      const busy =
        event.isComposing ||
        panelOpen ||
        pickingBooks ||
        document.querySelector('dialog[open]') !== null;
      if (!busy && fullscreen.on) fullscreen.toggle();
      return;
    }
    // 한글 입력 상태에서는 key가 'o'가 아니라서 자리(code)로 본다.
    if (event.code !== 'KeyO' || !ctrlKey || altKey || shiftKey || metaKey) return;
    // 웹뷰가 자기 파일 열기 창을 띄우지 않게 한다.
    event.preventDefault();
    // 오류 대화 상자가 떠 있으면 연 책이 그 뒤에 가린다.
    if (!event.repeat && alerts.dialogs.length === 0) void files.pick();
  }
</script>

<svelte:window bind:innerWidth={windowWidth} {onkeydown} />

<!-- 알림은 사용자 색을 어떻게 골라도 읽히게, 시트처럼 정해진 테마의 색으로 그린다. -->
<!-- 띠가 나타나기 전부터 있어야 화면 읽기 프로그램이 새 띠를 읽는다. -->
<!-- 덮인 동안 뜬 띠도 시트를 닫으면 읽히게, inert는 role="status"가 아니라 안쪽에 둔다. -->
<div class="bands" data-theme={activeTheme.base} role="status" aria-atomic="false">
  <div inert={bodyCovered || (panelOpen && covering)}>
    {#each alerts.bands as alert (alert)}
      <AlertBand {alert} onclose={() => alerts.close(alert)} />
    {/each}
    <FilesBand />
    <FolderBand />
    <UpdateBands />
  </div>
</div>

{#if view.current.name === 'reader'}
  <!-- 책을 바꾸면 화면도 새로 만든다. 같은 책을 다시 열 때도 그렇다. -->
  {#key view.current}
    <Reader bookId={view.current.bookId} resume={view.current.resume} {covering} bind:bodyCovered />
  {/key}
{:else}
  <Library {covering} bind:panelOpen bind:pickingBooks />
{/if}

<!-- 앞의 것 하나만 보인다. close 이벤트는 다음 알림이 뜬 뒤에 오므로 onclose를 그 알림에 묶는다. -->
<div data-theme={activeTheme.base}>
  {#each alerts.dialogs.slice(0, 1) as alert (alert)}
    <ErrorDialog {alert} onclose={() => alerts.close(alert)} />
  {/each}
  {#if files.dragging}<DropTarget />{/if}
</div>

<style>
  :global(#app) {
    display: flex;
    min-height: 100vh;
    flex-direction: column;
  }

  .bands {
    color: var(--fg);
  }
</style>
