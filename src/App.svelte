<script lang="ts">
  import AlertBand from './lib/components/AlertBand.svelte';
  import Button from './lib/components/Button.svelte';
  import DropTarget from './lib/components/DropTarget.svelte';
  import ErrorDialog from './lib/components/ErrorDialog.svelte';
  import FilesBand from './lib/components/FilesBand.svelte';
  import Icon from './lib/components/Icon.svelte';
  import Reader from './lib/components/Reader.svelte';
  import SettingsSheet from './lib/components/SettingsSheet.svelte';
  import ToolbarButton from './lib/components/ToolbarButton.svelte';
  import UpdateBands from './lib/components/UpdateBands.svelte';
  import { appInfo } from './lib/ipc/commands';
  import { alerts } from './lib/state/alerts.svelte';
  import { files } from './lib/state/files.svelte';
  import { settings } from './lib/state/settings.svelte';
  import { activeTheme } from './lib/state/theme.svelte';
  import { view } from './lib/state/view.svelte';
  import { text } from './lib/strings/ko';
  import { setTheme } from './lib/theme/theme';

  const info = appInfo();

  let settingsOpen = $state(false);
  let windowWidth = $state(window.innerWidth);
  // 작은 창에서는 시트가 본문을 덮는다(docs/DESIGN.md 6.1절).
  const covering = $derived(windowWidth < 960);
  const covered = $derived(settingsOpen && covering && view.current.name === 'library');

  $effect(() => {
    if (settings.current) setTheme(settings.current);
  });

  function onkeydown(event: KeyboardEvent) {
    const { ctrlKey, altKey, shiftKey, metaKey } = event;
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
  <div inert={covered}>
    {#each alerts.bands as alert (alert)}
      <AlertBand {alert} onclose={() => alerts.close(alert)} />
    {/each}
    <FilesBand />
    <UpdateBands />
  </div>
</div>

{#if view.current.name === 'reader'}
  <!-- 책을 바꾸면 화면도 새로 만든다. 같은 책을 다시 열 때도 그렇다. -->
  {#key view.current}
    <Reader bookId={view.current.bookId} />
  {/key}
{:else}
  <!-- 서재(#35)가 생기면 이 단추는 서재 머리로 옮긴다. -->
  <header inert={covered}>
    <ToolbarButton
      label={text('settings.open')}
      open={settingsOpen}
      onclick={() => (settingsOpen = !settingsOpen)}
    >
      {#snippet icon()}<Icon name="settings" size={20} />{/snippet}
    </ToolbarButton>
  </header>

  <div class="body" class:covering>
    {#if settingsOpen}
      {#if covering}<div class="scrim"></div>{/if}
      <SettingsSheet {covering} onclose={() => (settingsOpen = false)} />
    {/if}
    <main inert={covered}>
      <!-- 서재(#35)가 들어올 자리다. -->
      <div class="start">
        <h1>{text('app.name')}</h1>
        <p>{text('start.notice')}</p>
        <Button kind="primary" onclick={files.pick}>{text('files.open')}</Button>
        <p class="version" aria-live="polite">
          {#await info}
            {text('start.version.loading')}
          {:then { version }}
            {text('start.version.ready', { version })}
          {:catch}
            {text('start.version.failed')}
          {/await}
        </p>
      </div>
    </main>
  </div>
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

  header {
    display: flex;
    justify-content: flex-end;
    padding: var(--space-8) var(--space-12);
  }

  .bands {
    color: var(--fg);
  }

  /* 초점 순서가 막대, 시트, 본문이라 시트가 본문보다 앞에 있다(docs/DESIGN.md 11.1절). */
  .body {
    display: grid;
    flex: 1;
    grid-template-columns: 1fr auto;
  }

  .body > :global(aside) {
    grid-area: 1 / 2;
  }

  main {
    grid-area: 1 / 1;
  }

  /* 작은 창에서는 본문, 가림막, 시트를 한 칸에 겹친다. */
  .covering {
    grid-template-columns: 1fr;
  }

  .covering > :global(aside) {
    z-index: 2;
    grid-area: 1 / 1;
    justify-self: end;
  }

  .scrim {
    z-index: 1;
    grid-area: 1 / 1;
    background: var(--scrim);
  }

  .start {
    display: flex;
    height: 100%;
    box-sizing: border-box;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--space-8);
    padding: var(--space-32);
    text-align: center;
  }

  h1 {
    margin: 0;
    font-family: var(--font-body);
    font-size: var(--title-lg);
    font-weight: 600;
  }

  p {
    margin: 0;
    font-size: var(--ui-lg);
  }

  .version {
    color: var(--muted);
    font-size: var(--ui-sm);
  }
</style>
