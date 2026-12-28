<!--
  화면 읽기 프로그램이 책의 끝을 지나 읽는 "다음 파일 이어 읽기"(#204). 페이지 모드의 카드는 마지막 쪽을
  넘겨야 나오는데, 탐색 모드에서는 넘기는 키가 앱에 오지 않는다. 화면과 Tab 순서에는 나오지 않는다.
-->
<script lang="ts">
  import type { NextFile } from '../ipc/types/NextFile';
  import { text } from '../strings/ko';

  interface Props {
    next: NextFile;
    onopen: () => void;
    onrelocate: () => void;
  }

  let { next, onopen, onrelocate }: Props = $props();

  const id = $props.id();
</script>

<p>{text('next.finished', { name: next.finished })}</p>
<p id="{id}-next">{text('next.file', { name: next.file_name })}</p>
{#if next.missing}<p>{text('next.missing')}</p>{/if}
<!-- 찾은 뒤에도 같은 단추여야 읽던 자리와 초점을 잃지 않는다. -->
<button
  type="button"
  tabindex="-1"
  data-next-ahead
  aria-describedby="{id}-next"
  onclick={() => (next.missing ? onrelocate() : onopen())}
>
  {text(next.missing ? 'library.relocate' : 'next.open')}
</button>
