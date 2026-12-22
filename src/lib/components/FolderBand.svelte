<!-- 폴더를 추가하는 동안의 진행과 그 결과(docs/DESIGN.md 8장). -->
<script lang="ts">
  import type { FolderResult } from '../ipc/types/FolderResult';
  import { folder } from '../state/folder.svelte';
  import { text } from '../strings/ko';
  import Band from './Band.svelte';
  import Button from './Button.svelte';

  const number = (count: number) => count.toLocaleString('ko');

  function message(result: FolderResult): string {
    const { added, skipped_existing, skipped_unreadable, limit_reached, cancelled } = result;
    const parts = [
      cancelled && text('folder.cancelled'),
      added > 0 && text('files.added', { count: number(added) }),
      skipped_existing > 0 && text('files.existing', { count: number(skipped_existing) }),
      skipped_unreadable > 0 && text('folder.unreadable', { count: number(skipped_unreadable) }),
      limit_reached && text(`folder.limit.${limit_reached}`),
    ].filter(Boolean);
    return parts.join(' ') || text('folder.empty');
  }
</script>

{#if folder.progress || folder.result}
  <Band>
    {#if folder.progress}
      <p>{text('folder.adding')}</p>
      {#if folder.progress.scanned > 0}
        <!-- 100개마다 바뀐다. 화면 읽기 프로그램이 그때마다 읽지 않게 한다. -->
        <p aria-live="off">
          {text('folder.progress', {
            scanned: number(folder.progress.scanned),
            added: number(folder.progress.added),
          })}
        </p>
      {/if}
    {:else if folder.result}
      <p>{message(folder.result)}</p>
    {/if}
    {#snippet buttons()}
      <!-- 단추 하나를 그대로 써서, 취소하거나 끝나도 초점이 띠에 남는다. -->
      <Button
        kind={folder.progress ? 'normal' : 'ghost'}
        onclick={folder.progress ? folder.cancel : folder.dismiss}
      >
        {text(folder.progress ? 'action.cancel' : 'action.close')}
      </Button>
    {/snippet}
  </Band>
{/if}
