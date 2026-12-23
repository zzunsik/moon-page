<!-- 설정 시트에서 지금 읽는 책에만 쓰는 구역(docs/DESIGN.md 7.3절, OPEN-07, OPEN-08). -->
<script lang="ts">
  import { isHeldPress, isSecondClick } from '../reader/press';
  import { encodingName, text } from '../strings/ko';
  import Button from './Button.svelte';
  import SettingsSection from './SettingsSection.svelte';
  import Switch from './Switch.svelte';

  interface Props {
    encoding: string;
    unwrap: boolean;
    onencoding: () => void;
    onunwrap: (unwrap: boolean) => Promise<unknown>;
  }

  let { encoding, unwrap, onencoding, onunwrap }: Props = $props();

  const id = $props.id();
  /** 스위치를 움직이고 아직 바뀌지 않은 값. 앞서 고른 것의 답이 와도 스위치가 되돌아가지 않게 한다. */
  let wanted = $state<boolean | null>(null);
  let turns = 0;

  async function setUnwrap(on: boolean) {
    turns += 1;
    const mine = turns;
    wanted = on;
    await onunwrap(on);
    if (mine === turns) wanted = null;
  }

  // 대화 상자를 닫으면 초점이 여기로 돌아온다. 그때 누르고 있던 키가 다시 열지 않게 한다.
  function onkeydown(event: KeyboardEvent) {
    if (isHeldPress(event)) event.preventDefault();
  }
</script>

<SettingsSection title={text('settings.book')}>
  <div class="row">
    <span class="label">{text('encoding.label')}</span>
    <span class="value" id="{id}-value">{encodingName(encoding)}</span>
    <Button
      aria-label={text('encoding.change')}
      aria-describedby="{id}-value"
      {onkeydown}
      onclick={(event) => !isSecondClick(event) && onencoding()}
    >
      {text('encoding.change.short')}
    </Button>
  </div>
  <Switch
    label={text('settings.unwrap')}
    bind:checked={() => wanted ?? unwrap, (on) => void setUnwrap(on)}
  />
</SettingsSection>

<style>
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: var(--space-4) var(--space-12);
    font-size: var(--ui-md);
  }

  /* 글자를 키우면 이름을 꺾지 않고 값과 단추를 다음 줄로 내린다. */
  .label {
    flex: 1 0 auto;
  }

  .value {
    color: var(--muted);
  }
</style>
