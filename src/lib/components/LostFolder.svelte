<!-- 제자리에 없는 폴더의 묶음에서 폴더를 다시 찾는다(docs/DESIGN.md 7.6절, LIB-13). -->
<script lang="ts">
  import { tick } from 'svelte';
  import { movedFolders } from '../state/moved-folders.svelte';
  import { text } from '../strings/ko';
  import type { GroupEntry } from '../work-entries';
  import Button from './Button.svelte';

  interface Props {
    group: GroupEntry;
    /** 찾아서 단추가 사라졌을 때, 거기 있던 초점을 옮긴다. */
    ongone: () => void;
  }

  let { group, ongone }: Props = $props();

  const lost = $derived(movedFolders.lostIn(group));
  let place = $state<HTMLElement>();

  $effect.pre(() => {
    if (lost !== undefined || !place?.contains(document.activeElement)) return;
    void tick().then(ongone);
  });
</script>

{#if lost !== undefined}
  <div bind:this={place}>
    <p>{text('group.lost.note')}</p>
    <Button onclick={() => void movedFolders.find(lost)}>{text('group.lost.find')}</Button>
  </div>
{/if}

<style>
  div {
    display: grid;
    justify-items: start;
    margin-top: var(--space-16);
    gap: var(--space-8);
  }

  p {
    margin: 0;
    color: var(--muted);
    font-size: var(--ui-sm);
    word-break: keep-all;
  }
</style>
