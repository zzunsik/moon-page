<!-- 설정 시트의 크기와 간격 구역(docs/DESIGN.md 7.3절). 값의 범위는 4.2절이고 Rust도 확인한다. -->
<script lang="ts">
  import type { Settings } from '../ipc/types/Settings';
  import { sizeRange } from '../reader/layout';
  import { settings } from '../state/settings.svelte';
  import { text } from '../strings/ko';
  import SettingsSection from './SettingsSection.svelte';
  import Slider from './Slider.svelte';
  import Stepper from './Stepper.svelte';

  let { current }: { current: Settings } = $props();

  const lineHeight = $derived(current['typo.line_height']);
</script>

<SettingsSection title={text('settings.size')}>
  <Stepper
    label={text('typo.size')}
    less={text('typo.size.smaller')}
    more={text('typo.size.larger')}
    bind:value={() => current['typo.size'], (size) => void settings.save({ 'typo.size': size })}
    {...sizeRange}
  />
  <Slider
    label={text('typo.line_height')}
    bind:value={() => lineHeight, (value) => settings.preview({ 'typo.line_height': value })}
    onchange={() => void settings.save({ 'typo.line_height': lineHeight })}
    min={1.4}
    max={2.4}
    step={0.05}
    display={lineHeight.toFixed(2)}
  />
</SettingsSection>
