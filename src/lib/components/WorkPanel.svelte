<!-- 작품 상세 패널(docs/DESIGN.md 7.7절). 파일 순서를 바꾸고, 파일을 더하고, 묶음을 푼다. -->
<script lang="ts">
  import type { LibraryItem } from '../ipc/types/LibraryItem';
  import type { WorkItem } from '../ipc/types/WorkItem';
  import { library } from '../state/library.svelte';
  import { text } from '../strings/ko';
  import { workStatus } from '../work-entries';
  import Button from './Button.svelte';
  import Cover from './Cover.svelte';
  import DissolveDialog from './DissolveDialog.svelte';
  import Icon from './Icon.svelte';
  import SidePanel from './SidePanel.svelte';
  import VolumeList from './VolumeList.svelte';

  interface Props {
    item: LibraryItem;
    work: WorkItem;
    covering: boolean;
    onclose: () => void;
    onopen: (book: number) => void;
    /** 책 한 권의 정보를 본다. */
    oninfo: (book: number) => void;
    onadd: () => void;
    /** 묶음을 푼 뒤. */
    ondissolved: () => void;
  }

  let { item, work, covering, onclose, onopen, oninfo, onadd, ondissolved }: Props = $props();

  const id = $props.id();
  let asking = $state(false);
  const count = $derived(work.volumes.length);
  const note = $derived(
    [item.author, item.last_opened_at !== null && text('work.files', { count }), workStatus(item)]
      .filter(Boolean)
      .join(' · '),
  );

  async function dissolve() {
    if (await library.dissolveWork(work.work)) ondissolved();
  }
</script>

<SidePanel title={text('work.info')} width={400} {covering} {onclose}>
  <div class="work">
    <Cover book={work.work} title={work.title} author={item.author} size="panel" />
    <div>
      <h3>{work.title}</h3>
      <p>{note}</p>
    </div>
  </div>

  <h4 id="{id}-order">{text('work.order')}</h4>
  <VolumeList
    volumes={work.volumes}
    labelledby="{id}-order"
    onreorder={(books) => library.reorderWork(work.work, books)}
    {onopen}
    {oninfo}
    onrelocate={(book) => void library.relocate(book)}
  />
  <p class="hint">{text('work.order.note')}</p>
  <div class="actions">
    <Button onclick={onadd}><Icon name="plus" />{text('work.add')}</Button>
    <Button kind="ghost" onclick={() => (asking = true)}>{text('work.dissolve')}</Button>
  </div>
</SidePanel>

{#if asking}
  <DissolveDialog
    title={work.title}
    onconfirm={() => void dissolve()}
    onclose={() => (asking = false)}
  />
{/if}

<style>
  .work {
    display: flex;
    align-items: center;
    gap: var(--space-16);
  }

  h3 {
    display: -webkit-box;
    margin: 0;
    overflow: hidden;
    -webkit-box-orient: vertical;
    font-family: var(--font-body);
    font-size: var(--title-sm);
    font-weight: 600;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    overflow-wrap: anywhere;
    word-break: keep-all;
  }

  h4 {
    margin: var(--space-20) 0 var(--space-4);
    color: var(--muted);
    font-size: var(--ui-sm);
    font-weight: 600;
  }

  p {
    margin: 0;
    color: var(--muted);
    font-size: var(--ui-sm);
    overflow-wrap: anywhere;
    word-break: keep-all;
  }

  .hint {
    margin-top: var(--space-12);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    margin-top: var(--space-20);
    padding-top: var(--space-20);
    border-top: 1px solid var(--line);
    gap: var(--space-8);
  }
</style>
