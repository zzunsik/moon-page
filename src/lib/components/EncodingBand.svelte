<!-- 글자가 깨진 것 같을 때 본문 위에 뜨는 배너(docs/DESIGN.md 9장, OPEN-07). -->
<script lang="ts">
  import { isHeldPress, isSecondClick } from '../reader/press';
  import { text } from '../strings/ko';
  import Band from './Band.svelte';
  import Button from './Button.svelte';
  import Icon from './Icon.svelte';

  interface Props {
    onchange: () => void;
    /** 지금 인코딩이 맞다. */
    onkeep: () => void;
  }

  let { onchange, onkeep }: Props = $props();

  // 대화 상자를 닫으면 초점이 여기로 돌아온다. 그때 누르고 있던 키가 다시 열지 않게 한다.
  function onkeydown(event: KeyboardEvent) {
    if (isHeldPress(event)) event.preventDefault();
  }
</script>

<Band>
  {#snippet icon()}<Icon name="alert" />{/snippet}
  <p>{text('encoding.suspect')}</p>
  {#snippet buttons()}
    <Button {onkeydown} onclick={(event) => !isSecondClick(event) && onchange()}>
      {text('encoding.change')}
    </Button>
    <Button kind="ghost" {onkeydown} onclick={onkeep}>{text('action.close')}</Button>
  {/snippet}
</Band>
