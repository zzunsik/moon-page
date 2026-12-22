<!--
  오른쪽 설정 시트(docs/DESIGN.md 7.3절). 지금은 테마와 앱 구역만 있다. 나머지 구역은 #33이 .sections에 더한다.
-->
<script lang="ts">
  import { settings } from '../state/settings.svelte';
  import { text } from '../strings/ko';
  import AppSection from './AppSection.svelte';
  import SidePanel from './SidePanel.svelte';
  import ThemeSection from './ThemeSection.svelte';

  interface Props {
    /** 작은 창이라 본문을 덮는지. */
    covering: boolean;
    onclose: () => void;
  }

  let { covering, onclose }: Props = $props();
</script>

<SidePanel
  title={text('settings.title')}
  note={text('settings.note')}
  width={380}
  {covering}
  {onclose}
>
  <div class="sections">
    {#if settings.current}
      <ThemeSection current={settings.current} />
      <AppSection current={settings.current} />
    {:else}
      <p>{text(settings.failed ? 'settings.failed' : 'settings.loading')}</p>
    {/if}
  </div>
</SidePanel>

<style>
  p {
    margin: 0;
    color: var(--muted);
    font-size: var(--ui-sm);
  }

  .sections > :global(section + section) {
    margin-top: var(--space-16);
    padding-top: var(--space-16);
    border-top: 1px solid var(--line);
  }
</style>
