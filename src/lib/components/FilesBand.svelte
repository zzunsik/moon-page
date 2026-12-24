<!-- 여러 파일을 한꺼번에 넣은 결과. 한 권이면 바로 열리므로 띠가 뜨지 않는다. -->
<script lang="ts">
  import { files, type AddedFiles } from '../state/files.svelte';
  import { text } from '../strings/ko';
  import Band from './Band.svelte';
  import Button from './Button.svelte';

  const message = ({ added, existing, failed }: AddedFiles) =>
    [
      added > 0 && text('files.added', { count: added }),
      existing > 0 && text('files.existing', { count: existing }),
      failed > 0 && text('files.failed', { count: failed }),
    ]
      .filter(Boolean)
      .join(' ');
</script>

{#if files.added}
  <Band>
    <p>{message(files.added)}</p>
    {#snippet buttons()}
      <Button kind="ghost" onclick={files.dismiss}>{text('action.close')}</Button>
    {/snippet}
  </Band>
{/if}
