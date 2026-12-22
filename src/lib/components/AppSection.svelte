<!-- 설정 시트의 앱 구역(docs/DESIGN.md 7.3절). -->
<script lang="ts">
  import type { Settings } from '../ipc/types/Settings';
  import { updates } from '../state/updates.svelte';
  import { text } from '../strings/ko';
  import Switch from './Switch.svelte';

  let { current }: { current: Settings } = $props();

  const id = $props.id();

  // 고르면 스위치가 먼저 움직이고, 저장이 끝나거나 실패하면 current에서 다시 계산한다.
  // 설정의 기본값은 켬이지만 질문에 답하기 전에는 확인하지 않으므로 꺼진 것으로 보인다.
  let updateCheck = $derived(current['update.enabled'] && !updates.asking);

  function setUpdateCheck(on: boolean) {
    updateCheck = on;
    void updates.setEnabled(on);
  }
</script>

<section aria-labelledby="{id}-title">
  <h3 id="{id}-title">{text('settings.app')}</h3>
  <Switch label={text('settings.update')} bind:checked={() => updateCheck, setUpdateCheck} />
</section>

<style>
  section {
    display: flex;
    flex-direction: column;
    gap: var(--space-8);
  }

  h3 {
    margin: 0;
    color: var(--muted);
    font-size: var(--ui-sm);
    font-weight: 600;
  }
</style>
