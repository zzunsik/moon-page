<!-- 오른쪽 설정 시트(docs/DESIGN.md 7.3절). -->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { SettingsPatch } from '../ipc/commands';
  import { settings } from '../state/settings.svelte';
  import { text } from '../strings/ko';
  import AdvancedSection from './AdvancedSection.svelte';
  import AppSection from './AppSection.svelte';
  import FontSection from './FontSection.svelte';
  import SizeSection from './SizeSection.svelte';
  import SidePanel from './SidePanel.svelte';
  import ThemeSection from './ThemeSection.svelte';

  interface Props {
    /** 작은 창이라 본문을 덮는지. */
    covering: boolean;
    /** 지금 읽는 책에만 쓰는 구역. */
    book?: Snippet;
    onclose: () => void;
  }

  let { covering, book, onclose }: Props = $props();

  /** 글의 모양만 되돌린다. 테마, 읽기 방식, 앱 설정은 그대로다. */
  const defaults: SettingsPatch = {
    'reader.columns': null,
    'typo.font': null,
    'typo.size': null,
    'typo.line_height': null,
    'typo.paragraph_spacing': null,
    'typo.margin': null,
    'typo.max_line': null,
    'typo.align': null,
    'typo.indent': null,
  };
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
      <FontSection current={settings.current} />
      <SizeSection current={settings.current} />
      <ThemeSection current={settings.current} />
      <AdvancedSection current={settings.current} />
      {@render book?.()}
      <AppSection current={settings.current} />
    {:else}
      <p>{text(settings.failed ? 'settings.failed' : 'settings.loading')}</p>
      {#if settings.failed}<AppSection current={null} />{/if}
    {/if}
  </div>
  {#snippet footer()}
    {#if settings.current}
      <div class="reset">
        <span>{text('settings.instant')}</span>
        <button type="button" onclick={() => void settings.save(defaults)}>
          {text('settings.reset')}
        </button>
      </div>
    {/if}
  {/snippet}
</SidePanel>

<style>
  p {
    margin: 0;
    color: var(--muted);
    font-size: var(--ui-sm);
  }

  .sections > :global(section + section),
  .sections > :global(p + section) {
    margin-top: var(--space-16);
    padding-top: var(--space-16);
    border-top: 1px solid var(--line);
  }

  .reset {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0 var(--space-12);
  }

  button {
    min-height: 24px;
    padding: 0;
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--accent);
    font: inherit;
  }

  button:hover {
    text-decoration: underline;
  }
</style>
