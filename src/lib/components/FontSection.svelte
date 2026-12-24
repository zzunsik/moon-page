<!-- 설정 시트의 글꼴 구역(docs/DESIGN.md 7.3절, 8장). -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { isShown, type ShownCode } from '../errors';
  import type { Font } from '../ipc/types/Font';
  import type { Settings } from '../ipc/types/Settings';
  import { alerts } from '../state/alerts.svelte';
  import { fonts } from '../state/fonts.svelte';
  import { settings } from '../state/settings.svelte';
  import { text } from '../strings/ko';
  import Icon from './Icon.svelte';
  import SettingsSection from './SettingsSection.svelte';

  let { current }: { current: Settings } = $props();

  const id = $props.id();
  let importing = $state(false);
  /** 고른 파일을 거절한 까닭. */
  let refused = $state<ShownCode | null>(null);

  onMount(() => void fonts.refresh());

  interface Row {
    font: Font;
    name: string;
    note?: string;
    /** 이름을 그 글꼴로 보일 때. */
    family?: string;
  }

  const rows = $derived<Row[]>([
    {
      font: 'maru_buri',
      name: text('font.maru_buri'),
      note: text('font.maru_buri.note'),
      family: fonts.family('maru_buri'),
    },
    {
      font: 'malgun_gothic',
      name: text('font.malgun_gothic'),
      note: text('font.malgun_gothic.note'),
    },
    ...fonts.list.map(({ id, family }) => ({
      font: { user: id },
      name: family,
      note: fonts.broken.includes(id) ? text('font.unusable') : undefined,
    })),
  ]);

  const key = (font: Font) => (typeof font === 'object' ? font.user : font);

  async function pickFile() {
    if (importing) return;
    importing = true;
    refused = null;
    const error = await fonts.import();
    importing = false;
    if (!error || !isShown(error)) return;
    // 파일 탓이 아닌 것은 여기서 고칠 수 없다.
    if (error.code === 'font_invalid' || error.code === 'font_too_large') refused = error.code;
    else alerts.show(error);
  }
</script>

<SettingsSection title={text('settings.font')}>
  <div class="fonts" role="radiogroup" aria-label={text('settings.font')}>
    {#each rows as { font, name, note, family } (key(font))}
      <label>
        <input
          type="radio"
          name="{id}-font"
          checked={key(current['typo.font']) === key(font)}
          onchange={() => void settings.save({ 'typo.font': font })}
        />
        <span class="name" style:font-family={family}>{name}</span>
        {#if note}<span class="note">{note}</span>{/if}
      </label>
    {/each}
  </div>
  <button
    type="button"
    aria-disabled={importing}
    aria-describedby={refused ? `${id}-refused` : undefined}
    onclick={pickFile}
  >
    <Icon name="plus" />{text('font.import')}
  </button>
  <div role="status">
    {#if refused}
      <p id="{id}-refused">
        <span class="icon"><Icon name="alert" /></span>
        <span>
          {text(`error.${refused}.title`)}
          <span class="action">{text(`error.${refused}.action`)}</span>
        </span>
      </p>
    {/if}
  </div>
</SettingsSection>

<style>
  .fonts {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }

  label {
    position: relative;
    display: flex;
    min-height: 30px;
    box-sizing: border-box;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-12);
    padding: var(--space-4) var(--space-12);
    border: 1px solid transparent;
    border-radius: var(--radius-control);
    font-size: var(--ui-lg);
    /* 대비 테마가 고른 줄의 테두리 색을 지운다. 토큰이 이미 시스템 색이라 그대로 쓴다. */
    forced-color-adjust: none;
  }

  label:hover {
    background: var(--hover);
  }

  label:has(:checked) {
    border-color: var(--accent);
    background: var(--hover);
  }

  label:has(:focus-visible) {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
  }

  .name {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .note {
    flex: none;
    color: var(--muted);
    font-size: var(--ui-xs);
  }

  button {
    display: flex;
    min-height: 30px;
    align-items: center;
    align-self: start;
    gap: var(--space-8);
    padding: var(--space-4) var(--space-12);
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--accent);
    font: inherit;
    font-size: var(--ui-md);
    text-align: left;
  }

  button:hover {
    text-decoration: underline;
  }

  button[aria-disabled='true'] {
    opacity: 0.45;
    text-decoration: none;
  }

  p {
    display: flex;
    gap: var(--space-8);
    margin: 0 var(--space-12);
    font-size: var(--ui-md);
    word-break: keep-all;
  }

  .icon {
    display: flex;
    height: calc(1.5 * var(--ui-md));
    align-items: center;
    color: var(--accent);
  }

  .action {
    color: var(--muted);
  }
</style>
