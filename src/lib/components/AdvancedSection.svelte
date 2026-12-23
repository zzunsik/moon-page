<!-- 설정 시트의 고급 설정 구역(docs/DESIGN.md 7.3절). -->
<script lang="ts">
  import type { Align } from '../ipc/types/Align';
  import type { Columns } from '../ipc/types/Columns';
  import type { Margin } from '../ipc/types/Margin';
  import type { ReaderMode } from '../ipc/types/ReaderMode';
  import type { Settings } from '../ipc/types/Settings';
  import { settings } from '../state/settings.svelte';
  import { text } from '../strings/ko';
  import Segments from './Segments.svelte';
  import SettingsSection from './SettingsSection.svelte';
  import Slider from './Slider.svelte';
  import Switch from './Switch.svelte';

  let { current }: { current: Settings } = $props();

  const modes = (['page', 'scroll'] satisfies ReaderMode[]).map((value) => ({
    value,
    label: text(`typo.mode.${value}`),
  }));
  const columns = (['auto', '1', '2'] satisfies Columns[]).map((value) => ({
    value,
    label: text(`typo.columns.${value}`),
  }));
  const aligns = (['left', 'justify'] satisfies Align[]).map((value) => ({
    value,
    label: text(`typo.align.${value}`),
  }));
  const margins: Margin[] = ['narrow', 'normal', 'wide'];

  const maxLine = $derived(current['typo.max_line']);
  const margin = $derived(current['typo.margin']);
  const spacing = $derived(current['typo.paragraph_spacing']);
</script>

<SettingsSection title={text('settings.advanced')}>
  <Segments
    label={text('typo.mode')}
    options={modes}
    bind:value={() => current['reader.mode'], (mode) => void settings.save({ 'reader.mode': mode })}
  />
  <div>
    <Segments
      label={text('typo.columns')}
      options={columns}
      bind:value={
        () => current['reader.columns'],
        (columns) => void settings.save({ 'reader.columns': columns })
      }
    />
    <p>{text('typo.columns.note')}</p>
  </div>
  <Slider
    label={text('typo.max_line')}
    bind:value={() => maxLine, (value) => settings.preview({ 'typo.max_line': value })}
    onchange={() => void settings.save({ 'typo.max_line': maxLine })}
    min={30}
    max={50}
    step={1}
    display={text('typo.max_line.value', { count: maxLine })}
  />
  <Slider
    label={text('typo.margin')}
    bind:value={
      () => margins.indexOf(margin), (index) => settings.preview({ 'typo.margin': margins[index] })
    }
    onchange={() => void settings.save({ 'typo.margin': margin })}
    min={0}
    max={margins.length - 1}
    step={1}
    display={text(`typo.margin.${margin}`)}
  />
  <Slider
    label={text('typo.paragraph_spacing')}
    bind:value={() => spacing, (value) => settings.preview({ 'typo.paragraph_spacing': value })}
    onchange={() => void settings.save({ 'typo.paragraph_spacing': spacing })}
    min={0}
    max={1.5}
    step={0.25}
    display={spacing === 0
      ? text('typo.paragraph_spacing.none')
      : text('typo.paragraph_spacing.value', { em: spacing })}
  />
  <Segments
    label={text('typo.align')}
    options={aligns}
    bind:value={() => current['typo.align'], (align) => void settings.save({ 'typo.align': align })}
  />
  <Switch
    label={text('typo.indent')}
    bind:checked={
      () => current['typo.indent'], (indent) => void settings.save({ 'typo.indent': indent })
    }
  />
  <Switch
    label={text('reader.turn_animation')}
    bind:checked={
      () => current['reader.turn_animation'],
      (animated) => void settings.save({ 'reader.turn_animation': animated })
    }
  />
</SettingsSection>

<style>
  p {
    margin: 0;
    color: var(--muted);
    font-size: var(--ui-sm);
  }
</style>
