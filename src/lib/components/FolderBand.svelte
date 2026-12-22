<!-- 폴더를 추가하는 동안의 진행과 그 결과(docs/DESIGN.md 8장). -->
<script lang="ts">
  import { tick } from 'svelte';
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

  let line = $state<HTMLElement>();

  // 끝나면 [취소]가 사라진다. 거기 있던 초점을 결과로 옮긴다. [닫기]로 옮기면 잇달아 누른 Enter가
  // 결과를 읽기 전에 닫는다.
  $effect.pre(() => {
    if (folder.progress || !line?.closest('.band')?.contains(document.activeElement)) return;
    void tick().then(() => line?.focus());
  });
</script>

{#if folder.progress || folder.result}
  <Band>
    <p bind:this={line} tabindex="-1">
      {folder.result ? message(folder.result) : text('folder.adding')}
    </p>
    {#if folder.progress && folder.progress.scanned > 0}
      <!-- 100개마다 바뀐다. 화면 읽기 프로그램이 그때마다 읽지 않게 한다. -->
      <p aria-live="off">
        {text('folder.progress', {
          scanned: number(folder.progress.scanned),
          added: number(folder.progress.added),
        })}
      </p>
    {/if}
    {#snippet buttons()}
      {#if folder.progress}
        <Button onclick={folder.cancel}>{text('action.cancel')}</Button>
      {/if}
      <!-- 훑는 동안에도 자리를 지킨다. [취소] 자리에 나타나면 잇달아 누른 것이 결과를 닫는다. -->
      <Button kind="ghost" disabled={folder.progress !== null} onclick={folder.dismiss}>
        {text('action.close')}
      </Button>
    {/snippet}
  </Band>
{/if}
