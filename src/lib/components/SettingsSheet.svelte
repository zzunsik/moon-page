<!--
  오른쪽 설정 시트(docs/DESIGN.md 7.3절). 지금은 테마와 앱 구역만 있다. 나머지 구역은 #33이 .sections에 더한다.
-->
<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { settings } from '../state/settings.svelte';
  import { activeTheme } from '../state/theme.svelte';
  import { text } from '../strings/ko';
  import AppSection from './AppSection.svelte';
  import Icon from './Icon.svelte';
  import ThemeSection from './ThemeSection.svelte';

  interface Props {
    /** 작은 창이라 본문을 덮는지. 덮을 때는 대화 상자로 읽힌다. */
    covering: boolean;
    onclose: () => void;
  }

  let { covering, onclose }: Props = $props();

  const id = $props.id();
  let close: HTMLButtonElement;

  onMount(() => {
    const opener = document.activeElement as HTMLElement | null;
    close.focus();
    // 덮인 본문의 inert가 풀린 뒤에야 연 단추가 초점을 받는다.
    return () => void tick().then(() => opener?.focus());
  });

  function onkeydown(event: KeyboardEvent) {
    // 위에 뜬 오류 대화 상자의 Esc는 그 대화 상자만 닫는다.
    if (event.key !== 'Escape' || (event.target as Element).closest?.('dialog')) return;
    onclose();
  }
</script>

<svelte:window {onkeydown} />

<!-- 글자가 안 보이는 사용자 색을 골라도 되돌릴 수 있게, 시트의 글자와 바탕은 정해진 테마의 것을 쓴다. -->
<aside
  data-theme={activeTheme.base}
  role={covering ? 'dialog' : undefined}
  aria-modal={covering ? 'true' : undefined}
  aria-labelledby="{id}-title"
>
  <header>
    <h2 id="{id}-title">{text('settings.title')}</h2>
    <button bind:this={close} type="button" aria-label={text('action.close')} onclick={onclose}>
      <Icon name="close" size={18} />
    </button>
    <p>{text('settings.note')}</p>
  </header>
  <div class="sections">
    {#if settings.current}
      <ThemeSection current={settings.current} />
      <AppSection current={settings.current} />
    {:else}
      <p>{text(settings.failed ? 'settings.failed' : 'settings.loading')}</p>
    {/if}
  </div>
</aside>

<style>
  aside {
    box-sizing: border-box;
    width: 380px;
    border-left: 1px solid var(--line);
    background: var(--panel);
    box-shadow: var(--shadow);
    color: var(--fg);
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

  .sections {
    padding: var(--space-16) var(--space-20);
  }

  .sections > :global(section + section) {
    margin-top: var(--space-16);
    padding-top: var(--space-16);
    border-top: 1px solid var(--line);
  }
</style>
