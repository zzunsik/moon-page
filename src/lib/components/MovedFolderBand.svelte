<!-- 이름이 바뀌거나 옮겨진 폴더를 서재에 반영할지 묻는 띠(docs/DESIGN.md 8장, LIB-13). -->
<script lang="ts">
  import { movedFolders } from '../state/moved-folders.svelte';
  import { text } from '../strings/ko';
  import { movedText } from '../moved-text';
  import Band from './Band.svelte';
  import Button from './Button.svelte';

  interface Props {
    /** 띠의 단추가 사라진 뒤. 거기 있던 초점을 화면이 옮긴다. */
    ongone: () => void;
  }

  let { ongone }: Props = $props();

  const asked = $derived(movedFolders.asked);
  const only = $derived(asked.length === 1 ? asked[0] : undefined);

  async function answer(keep: boolean) {
    if (!only) return;
    await movedFolders.resolve([{ change: only.change, keep }]);
    ongone();
  }

  function close() {
    movedFolders.dismiss();
    ongone();
  }
</script>

{#if asked.length > 0 || movedFolders.late > 0}
  <Band>
    {#if movedFolders.late > 0}
      <p>{text('folder.moved.late', { count: movedFolders.late })}</p>
    {/if}
    {#if only}
      <p class="names">{movedText(only)}</p>
      {#if only.joined}<p>{text('folder.moved.joined')}</p>{/if}
      <p>{text('folder.moved.note')}</p>
    {:else if asked.length > 1}
      <p>{text('folder.moved.many', { count: asked.length })}</p>
    {/if}
    {#snippet buttons()}
      {#if only}
        <Button kind="primary" onclick={() => void answer(false)}>
          {text('folder.moved.change')}
        </Button>
        <Button onclick={() => void answer(true)}>{text('folder.moved.keep')}</Button>
      {:else if asked.length > 1}
        <Button kind="primary" onclick={() => (movedFolders.choosing = asked)}>
          {text('folder.moved.review')}
        </Button>
      {/if}
      <Button kind="ghost" onclick={close}>{text('action.close')}</Button>
    {/snippet}
  </Band>
{/if}

<style>
  /* 폴더 이름은 255자까지 쓸 수 있다. */
  .names {
    overflow-wrap: anywhere;
  }
</style>
