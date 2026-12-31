<!-- 묶음의 표지. 든 책의 작은 표지 네 장을 담은 판이다(docs/DESIGN.md 7.6절). 그림이라 숨긴다. -->
<script lang="ts">
  import { entryTitle, itemsIn, type GroupEntry } from '../work-entries';
  import Cover from './Cover.svelte';

  let { group }: { group: GroupEntry } = $props();
</script>

<div class="plate cover" aria-hidden="true">
  {#each itemsIn(group).slice(0, 4) as item (item.book)}
    <Cover
      book={item.work?.work ?? item.book}
      title={entryTitle(item)}
      author={null}
      size="panel"
      faded={item.missing}
    />
  {/each}
</div>

<style>
  /* 표지와 크기가 같다. 칸의 높이와 누르는 자리가 책과 같아진다. */
  .plate {
    display: grid;
    box-sizing: border-box;
    width: 148px;
    aspect-ratio: 5 / 7;
    flex: none;
    align-content: center;
    justify-content: center;
    gap: 6px;
    grid-template-columns: repeat(2, 64px);
    grid-template-rows: repeat(2, 90px);
    border: 1px solid var(--line);
    border-radius: var(--radius-cover);
    background: var(--panel);
  }
</style>
