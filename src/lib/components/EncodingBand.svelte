<!-- 글자가 깨진 것 같을 때 본문 위에 뜨는 배너(docs/DESIGN.md 9장, OPEN-07). -->
<script lang="ts">
  import { isSecondClick } from '../reader/press';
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
</script>

<Band>
  {#snippet icon()}<Icon name="alert" />{/snippet}
  <p>{text('encoding.suspect')}</p>
  {#snippet buttons()}
    <Button onclick={(event) => !isSecondClick(event) && onchange()}>
      {text('encoding.change')}
    </Button>
    <Button kind="ghost" onclick={onkeep}>{text('action.close')}</Button>
  {/snippet}
</Band>
