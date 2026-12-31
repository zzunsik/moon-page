<!-- 묶음 정보 패널(docs/DESIGN.md 7.6절, LIB-13). 이름을 고치고, 책을 더하고, 묶음을 푼다. 폴더의
  묶음은 풀기만 한다. -->
<script lang="ts">
  import { library } from '../state/library.svelte';
  import { movedFolders } from '../state/moved-folders.svelte';
  import { text } from '../strings/ko';
  import { groupStatus, type GroupEntry } from '../work-entries';
  import Button from './Button.svelte';
  import DissolveDialog from './DissolveDialog.svelte';
  import Icon from './Icon.svelte';
  import LostFolder from './LostFolder.svelte';
  import SidePanel from './SidePanel.svelte';
  import TextField from './TextField.svelte';

  interface Props {
    group: GroupEntry;
    covering: boolean;
    onclose: () => void;
    onadd: () => void;
    /** 묶음을 푼 뒤. */
    ondissolved: () => void;
  }

  let { group, covering, onclose, onadd, ondissolved }: Props = $props();

  const id = $props.id();

  // 고치는 동안 목록을 다시 받아도 쓰던 글을 덮지 않게 처음 값만 가져온다.
  // svelte-ignore state_referenced_locally
  let title = $state(group.shelf.title);
  let error = $state<string | null>(null);
  let saving = false;
  let asking = $state(false);
  let input = $state<TextField>();

  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (saving) return;
    if (!title.trim()) return fail(text('group.title.required'));
    saving = true;
    const result = await library.renameGroup(group.shelf.group, title);
    saving = false;
    if (result === 'saved') onclose();
    if (result === 'too_long') fail(text('group.title.too_long'));
  }

  function fail(message: string) {
    error = message;
    input?.focus();
  }

  async function dissolve() {
    if (await library.dissolveGroup(group.shelf.group)) ondissolved();
  }
</script>

<SidePanel title={text('group.info')} width={400} {covering} {onclose}>
  <h3>{group.title}</h3>
  <p>{groupStatus(group)}</p>
  {#if movedFolders.lostIn(group) !== undefined}
    <p class="warning">{text('group.lost')}</p>
  {/if}
  <LostFolder {group} ongone={() => document.getElementById(`${id}-dissolve`)?.focus()} />

  {#if group.shelf.folder}
    <p class="note">{text('group.folder.note')}</p>
  {:else}
    <form onsubmit={save}>
      <TextField
        bind:this={input}
        bind:value={title}
        label={text('group.title')}
        {error}
        oninput={() => (error = null)}
      />
      <div class="save"><Button type="submit" kind="primary">{text('book.save')}</Button></div>
    </form>
  {/if}

  <div class="actions">
    {#if !group.shelf.folder}
      <Button onclick={onadd}><Icon name="plus" />{text('group.add')}</Button>
    {/if}
    <Button
      id="{id}-dissolve"
      kind={group.shelf.folder ? 'normal' : 'ghost'}
      onclick={() => (asking = true)}
    >
      {text('group.dissolve')}
    </Button>
  </div>
</SidePanel>

{#if asking}
  <DissolveDialog
    kind="group"
    title={group.title}
    notes={[
      group.folders > 0 && text('group.dissolve.folders', { count: group.folders }),
      group.shelf.folder === true && text('group.dissolve.again'),
    ].filter((note) => note !== false)}
    onconfirm={() => void dissolve()}
    onclose={() => (asking = false)}
  />
{/if}

<style>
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

  p {
    margin: var(--space-4) 0 0;
    color: var(--muted);
    font-size: var(--ui-sm);
  }

  .warning {
    color: var(--accent);
  }

  .note {
    margin-top: var(--space-16);
    word-break: keep-all;
  }

  form {
    display: grid;
    margin-top: var(--space-20);
    gap: var(--space-16);
  }

  .save {
    display: flex;
    justify-content: flex-end;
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
