<script lang="ts">
  import { untrack } from 'svelte';
  import AlertBand from './lib/components/AlertBand.svelte';
  import DropTarget from './lib/components/DropTarget.svelte';
  import ErrorDialog from './lib/components/ErrorDialog.svelte';
  import FilesBand from './lib/components/FilesBand.svelte';
  import FolderBand from './lib/components/FolderBand.svelte';
  import Library from './lib/components/Library.svelte';
  import Reader from './lib/components/Reader.svelte';
  import ReleaseNotesDialog from './lib/components/ReleaseNotesDialog.svelte';
  import ShortcutsDialog from './lib/components/ShortcutsDialog.svelte';
  import UpdateBands from './lib/components/UpdateBands.svelte';
  import { ComposedKey } from './lib/keys/composed-key';
  import { HeldPress } from './lib/keys/held-press';
  import { isModalOpen } from './lib/modal';
  import { LeftoverPress } from './lib/reader/press';
  import {
    endPress,
    followFocus,
    followPress,
    followTab,
    restoreTabStart,
  } from './lib/reader/tab-start';
  import { alerts } from './lib/state/alerts.svelte';
  import { files } from './lib/state/files.svelte';
  import { fonts } from './lib/state/fonts.svelte';
  import { fullscreen } from './lib/state/fullscreen.svelte';
  import { keys } from './lib/state/keys.svelte';
  import { releaseNotes } from './lib/state/release-notes.svelte';
  import { settings } from './lib/state/settings.svelte';
  import { activeTheme } from './lib/state/theme.svelte';
  import { view, type View } from './lib/state/view.svelte';
  import { setTheme } from './lib/theme/theme';

  let panelOpen = $state(false);
  let library = $state<Library>();
  /** 서재에서 작품으로 묶거나 묶음에 넣을 책을 고르는 중인지. */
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

  /** 업데이트한 뒤의 새로워진 점을 띄웠는지. */
  let notesOpen = $state(false);
  // 읽기를 막지 않고 서재에서만 띄운다. 이미 뜬 것이나 덮은 패널이 있으면 닫힌 뒤에 띄운다. 띄운 채로 책이 열리거나
  // 오류를 알리면 확인한 것으로 적지 않고 치웠다가 다시 띄운다. 오류와 겹쳐 두면 웹뷰가 Esc 한 번에 둘 다 닫기도 한다.
  // 사용자가 누르지 않았는데 뜬 것들은 한 묶음으로 닫기 때문이다(https://html.spec.whatwg.org/#close-watchers).
  $effect(() => {
    const { unseen } = releaseNotes;
    if (unseen.length === 0 || view.current.name !== 'library' || alerts.dialogs.length > 0)
      notesOpen = false;
    else if (!isModalOpen() && !(panelOpen && covering)) notesOpen = true;
  });

  const composedKey = new ComposedKey();
  const heldPress = new HeldPress();
  const leftoverPress = new LeftoverPress(() => view.current);
  /** 단축키 목록을 띄운 화면. 새 책이 열려 화면이 바뀌면 목록도 닫혀 책을 가리지 않는다. */
  let shortcutsOver = $state.raw<View | null>(null);

  /** 작품이나 묶음에서 나가는 Backspace인지. 글자를 지우거나 패널에서 누른 것은 아니다. */
  function isLeaving(event: KeyboardEvent): boolean {
    if (event.key !== 'Backspace' || event.repeat || event.isComposing || pickingBooks)
      return false;
    if (event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return false;
    const target = event.target as Element;
    if (panelOpen && (covering || target.closest('aside'))) return false;
    return !target.closest('input, textarea, select');
  }

  function onkeydown(event: KeyboardEvent) {
    const action = keys.current.actionOf(event);
    if (action === 'fullscreen') {
      event.preventDefault();
      if (!event.repeat) fullscreen.toggle();
      return;
    }
    // 대화 상자가 떠 있으면 그 자리의 키가 먼저다. 연 책이나 단축키 목록이 대화 상자와 겹치지 않는다.
    const inDialog = document.querySelector('dialog[open]') !== null;
    if (action === 'shortcuts') {
      event.preventDefault();
      if (!event.repeat && !inDialog) shortcutsOver = view.current;
      return;
    }
    // 읽기 화면의 Esc는 막대까지 닫은 뒤라야 하므로 Reader가 본다.
    if (action === 'close' && view.current.name === 'library') {
      // 패널, 책 고르기, 대화 상자는 스스로 닫는다. 하나씩 닫게 작품이나 묶음과 전체 화면은 그대로 둔다. 앞의 것을 닫은
      // 키를 계속 누르고 있을 때도 그렇다.
      if (panelOpen || pickingBooks || inDialog || event.repeat) return;
      if (!library?.leave() && fullscreen.on) fullscreen.toggle();
      return;
    }
    if (action !== 'open_files') {
      if (!inDialog && isLeaving(event)) library?.leave();
      return;
    }
    // 웹뷰가 자기 파일 열기 창을 띄우지 않게 한다.
    event.preventDefault();
    if (!event.repeat && !inDialog) void files.pick();
  }
</script>

<svelte:window
  bind:innerWidth={windowWidth}
  onkeydowncapture={(event) => {
    composedKey.keydown(event);
    heldPress.keydown(event);
    restoreTabStart(event);
  }}
  onkeyupcapture={composedKey.keyup}
  onfocusincapture={followFocus}
  onpointerdowncapture={followPress}
  onpointerupcapture={followPress}
  onmousedowncapture={(event) => {
    if (!leftoverPress.stop(event)) followPress(event);
  }}
  onclickcapture={leftoverPress.stop}
  ondblclickcapture={leftoverPress.stop}
  onmouseupcapture={endPress}
  onblur={composedKey.release}
  onkeydown={(event) => {
    followTab(event);
    onkeydown(event);
  }}
/>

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
  <Library bind:this={library} {covering} bind:panelOpen bind:pickingBooks />
{/if}

<!-- 앞의 것 하나만 보인다. close 이벤트는 다음 알림이 뜬 뒤에 오므로 onclose를 그 알림에 묶는다. -->
<div data-theme={activeTheme.base}>
  {#each alerts.dialogs.slice(0, 1) as alert (alert)}
    <ErrorDialog {alert} onclose={() => alerts.close(alert)} />
  {/each}
  {#if shortcutsOver === view.current}
    <ShortcutsDialog onclose={() => (shortcutsOver = null)} />
  {/if}
  {#if notesOpen}
    <ReleaseNotesDialog releases={releaseNotes.unseen} onclose={releaseNotes.seen} />
  {/if}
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
