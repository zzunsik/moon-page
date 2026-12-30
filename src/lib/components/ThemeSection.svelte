<!-- 설정 시트의 테마 구역(docs/DESIGN.md 7.3절). -->
<script lang="ts">
  import type { CustomTheme } from '../ipc/types/CustomTheme';
  import type { Settings } from '../ipc/types/Settings';
  import type { Theme } from '../ipc/types/Theme';
  import { winsOverControl } from '../reader/keys';
  import { settings } from '../state/settings.svelte';
  import { activeTheme } from '../state/theme.svelte';
  import { text } from '../strings/ko';
  import { contrast, formatContrast, MIN_TEXT_CONTRAST } from '../theme/contrast';
  import { customBase, defaultCustom, themes } from '../theme/theme';
  import Button from './Button.svelte';
  import Icon from './Icon.svelte';
  import Select from './Select.svelte';
  import Switch from './Switch.svelte';

  let { current }: { current: Settings } = $props();

  const id = $props.id();
  const options = themes.map((value) => ({ value, label: text(`theme.${value}`) }));

  // 고르면 컨트롤이 먼저 움직이고, 저장이 끝나거나 실패하면 current에서 다시 계산한다.
  let followOs = $derived(current['theme.follow_os']);
  let picked = $derived(current['theme.follow_os'] ? activeTheme.name : current['theme.name']);
  let lightPair = $derived(current['theme.light_pair']);
  let darkPair = $derived(current['theme.dark_pair']);

  const custom = $derived(current['theme.custom'] ?? defaultCustom);
  const usesCustom = $derived(
    followOs ? [lightPair, darkPair].includes('custom') : picked === 'custom',
  );
  const ratio = $derived(contrast(custom.background, custom.text));

  const colorFields = [
    ['background', text('theme.background')],
    ['text', text('theme.text')],
  ] as const satisfies [keyof CustomTheme, string][];

  /** 직접 고르면 그 테마에 머문다. */
  function pick(name: Theme) {
    picked = name;
    void settings.save({ 'theme.name': name, 'theme.follow_os': false });
  }

  /** 이미 켜진 라디오는 change를 보내지 않는다. OS를 따르다 켜진 타일도 고르면 그 테마에 머문다. */
  function pickAgain(name: Theme) {
    if (followOs && picked === name) pick(name);
  }

  function setFollowOs(on: boolean) {
    followOs = on;
    // 끄는 순간 다른 테마로 튀지 않게 지금 보이는 테마를 고른 것으로 한다.
    void settings.save({
      'theme.follow_os': on,
      ...(on ? {} : { 'theme.name': activeTheme.name }),
    });
  }

  function setLightPair(name: Theme) {
    lightPair = name;
    void settings.save({ 'theme.light_pair': name });
  }

  function setDarkPair(name: Theme) {
    darkPair = name;
    void settings.save({ 'theme.dark_pair': name });
  }

  const withColor = (key: keyof CustomTheme, event: Event) => ({
    'theme.custom': { ...custom, [key]: (event.currentTarget as HTMLInputElement).value },
  });
</script>

<section aria-labelledby="{id}-title">
  <h3 id="{id}-title">{text('settings.theme')}</h3>

  <div class="tiles" role="radiogroup" aria-labelledby="{id}-title">
    {#each options as { value, label } (value)}
      <label class="tile">
        <input
          type="radio"
          name="{id}-theme"
          {value}
          checked={picked === value}
          onchange={() => pick(value)}
          onclick={() => pickAgain(value)}
          onkeydown={(event) => {
            // Chromium은 켜진 라디오에서 Space를 눌러도 click을 보내지 않는다. Ctrl+Space는 단축키일 수 있다.
            if (event.key === ' ' && !winsOverControl(event)) pickAgain(value);
          }}
        />
        {#if value === 'custom'}
          <span
            class="swatch"
            data-theme={customBase(custom)}
            style:--bg={custom.background}
            style:--fg={custom.text}
            aria-hidden="true"
          >
            {text('theme.sample')}
          </span>
        {:else}
          <span class="swatch" data-theme={value} aria-hidden="true">{text('theme.sample')}</span>
        {/if}
        {label}
      </label>
    {/each}
  </div>

  <Switch label={text('theme.follow_os')} bind:checked={() => followOs, setFollowOs} />
  {#if followOs}
    <div class="pairs">
      <Select
        label={text('theme.light_pair')}
        bind:value={() => lightPair, setLightPair}
        {options}
      />
      <Select label={text('theme.dark_pair')} bind:value={() => darkPair, setDarkPair} {options} />
    </div>
  {/if}

  {#if usesCustom}
    <div class="custom" role="group" aria-labelledby="{id}-custom">
      <h4 id="{id}-custom">{text('theme.custom')}</h4>
      {#each colorFields as [key, label] (key)}
        <div class="row">
          <label for="{id}-{key}">{label}</label>
          <input
            id="{id}-{key}"
            type="color"
            value={custom[key]}
            oninput={(event) => settings.preview(withColor(key, event))}
            onchange={(event) => settings.save(withColor(key, event))}
          />
          <span class="value">{custom[key].toUpperCase()}</span>
        </div>
      {/each}
      <div class="row">
        <span class="name">{text('theme.contrast')}</span>
        <span class="value">{text('theme.contrast.value', { ratio: formatContrast(ratio) })}</span>
      </div>
      <div role="status">
        {#if ratio < MIN_TEXT_CONTRAST}
          <p class="warning">
            <span class="icon"><Icon name="alert" /></span>{text('theme.contrast.low')}
          </p>
        {/if}
      </div>
      <Button onclick={() => settings.save({ 'theme.custom': null })}>
        {text('theme.custom.reset')}
      </Button>
    </div>
  {/if}
</section>

<style>
  section {
    display: flex;
    flex-direction: column;
    gap: var(--space-8);
  }

  h3,
  h4 {
    margin: 0;
    color: var(--muted);
    font-size: var(--ui-sm);
    font-weight: 600;
  }

  /* 글자를 키우면 두 칸씩 두 줄이 된다. */
  .tiles {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(4.5rem, 1fr));
    gap: var(--space-8);
  }

  .tile {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    padding: var(--space-8);
    border: 1px solid var(--muted);
    border-radius: var(--radius-tile);
    font-size: var(--ui-xs);
    text-align: center;
    /* 대비 테마가 고른 타일의 테두리 색을 지운다. 토큰이 이미 시스템 색이라 그대로 쓴다. */
    forced-color-adjust: none;
  }

  .tile:hover {
    background: var(--hover);
  }

  .tile:has(:checked) {
    border-color: var(--accent);
    box-shadow: 0 0 0 1px var(--accent);
  }

  .tile:has(:focus-visible) {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  .tile input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
  }

  .swatch {
    display: grid;
    min-height: 40px;
    border: 1px solid var(--line);
    border-radius: var(--radius-control);
    background: var(--bg);
    color: var(--fg);
    font-family: var(--font-body);
    font-size: var(--ui-2xl);
    place-items: center;
  }

  .pairs {
    padding: var(--space-8) var(--space-12);
    border-radius: var(--radius-control);
    background: var(--hover);
  }

  .custom {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    margin-top: var(--space-8);
  }

  .row {
    display: flex;
    align-self: stretch;
    min-height: 34px;
    align-items: center;
    gap: var(--space-12);
    font-size: var(--ui-md);
  }

  /* 글자를 키워 자리가 모자라면 이름 칸의 빈 곳부터 줄인다. */
  .row label,
  .name {
    min-width: max-content;
    flex: 0 1 5.75rem;
  }

  .value {
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }

  input[type='color'] {
    box-sizing: border-box;
    width: 48px;
    height: 28px;
    flex: none;
    padding: 2px;
    border: 1px solid var(--muted);
    border-radius: var(--radius-control);
    background: var(--panel);
  }

  .warning {
    display: flex;
    gap: var(--space-8);
    margin: 0 0 var(--space-8);
    font-size: var(--ui-md);
    word-break: keep-all;
  }

  .icon {
    display: flex;
    height: calc(1.5 * var(--ui-md));
    align-items: center;
    color: var(--accent);
  }
</style>
