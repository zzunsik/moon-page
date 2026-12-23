<!-- 설정 시트의 앱 구역(docs/DESIGN.md 7.3절). -->
<script lang="ts">
  import type { Settings } from '../ipc/types/Settings';
  import { alerts } from '../state/alerts.svelte';
  import { updates } from '../state/updates.svelte';
  import { text } from '../strings/ko';
  import AboutDialog from './AboutDialog.svelte';
  import Button from './Button.svelte';
  import Switch from './Switch.svelte';

  interface Props {
    /** 설정을 읽지 못했으면 `null`이다. 저장소가 손상됐을 때도 데이터 폴더는 열 수 있어야 한다. */
    current: Settings | null;
  }

  let { current }: Props = $props();

  const id = $props.id();
  let about = $state(false);

  // 고르면 스위치가 먼저 움직이고, 저장이 끝나거나 실패하면 current에서 다시 계산한다.
  // 설정의 기본값은 켬이지만 질문에 답하기 전에는 확인하지 않으므로 꺼진 것으로 보인다.
  let updateCheck = $derived(current?.['update.enabled'] === true && !updates.asking);

  function setUpdateCheck(on: boolean) {
    updateCheck = on;
    void updates.setEnabled(on);
  }
</script>

<section aria-labelledby="{id}-title">
  <h3 id="{id}-title">{text('settings.app')}</h3>
  {#if current}
    <Switch label={text('settings.update')} bind:checked={() => updateCheck, setUpdateCheck} />
  {/if}
  <div class="actions">
    <Button aria-describedby="{id}-copy" onclick={() => void alerts.openDataFolder()}>
      {text('action.open_data_folder')}
    </Button>
    <Button onclick={() => (about = true)}>{text('about.title')}</Button>
  </div>
  <p id="{id}-copy">{text('settings.data_folder.note')}</p>
  {#if about}<AboutDialog onclose={() => (about = false)} />{/if}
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

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-8);
  }

  p {
    margin: 0;
    color: var(--muted);
    font-size: var(--ui-sm);
  }
</style>
