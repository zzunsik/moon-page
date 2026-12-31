<!-- 단축키 목록(F1과 설정의 [단축키 보기])과 키를 바꿀 동작 고르기(docs/DESIGN.md 8장, KEY-03, KEY-04). -->
<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { isChanged } from '../keys/change-keys';
  import { shelfKeys, type Action } from '../keys/key-map';
  import { showModal } from '../modal';
  import { keys } from '../state/keys.svelte';
  import { settings } from '../state/settings.svelte';
  import { actionName, text } from '../strings/ko';
  import Button from './Button.svelte';
  import ChangeKeysDialog from './ChangeKeysDialog.svelte';
  import Icon from './Icon.svelte';
  import KeyCaps from './KeyCaps.svelte';
  import ResetKeysDialog from './ResetKeysDialog.svelte';

  let { onclose }: { onclose: () => void } = $props();

  const id = $props.id();
  const opener = $derived(keys.current.keyText('shortcuts'));
  /** 동작마다 [바꾸기]를 보이는지. */
  let editing = $state(false);
  /** 키를 바꾸고 있는 동작. 누를 때마다 새 객체라 같은 동작을 다시 열어도 다른 창이다. */
  let changing = $state.raw<{ action: Action } | null>(null);
  /** 모두 되돌릴지 묻고 있는지. */
  let resetting = $state(false);
  let result = $state('');
  let dialog: HTMLDialogElement;

  onMount(() => showModal(dialog));

  /** 누른 단추가 사라지므로 초점을 새 모양의 단추로 옮긴다. */
  async function edit(on: boolean) {
    editing = on;
    result = '';
    await tick();
    if (on) dialog.scrollTop = 0;
    dialog.querySelector<HTMLElement>(on ? 'dl button' : '[data-edit]')?.focus();
  }

  async function resetAll() {
    result = '';
    if (await keys.reset()) result = text('change_keys.reset_all.result');
  }
</script>

{#snippet combosOf(combos: readonly string[])}
  {#each combos as combo (combo)}
    <KeyCaps {combo} />
  {:else}
    <span class="none">{text('keys.none')}</span>
  {/each}
{/snippet}

<dialog bind:this={dialog} {onclose} aria-labelledby="{id}-title">
  <header>
    <h2 id="{id}-title">{text(editing ? 'change_keys.title' : 'keys.title')}</h2>
    {#if opener !== null && !editing}<KeyCaps combo={opener} />{/if}
    <button
      class="close"
      type="button"
      aria-label={text('action.close')}
      onclick={() => dialog.close()}
    >
      <Icon name="close" size={18} />
    </button>
  </header>
  <div class="sections">
    {#each keys.current.sections as { section, rows } (section)}
      <section class={section} aria-labelledby="{id}-{section}">
        <h3 id="{id}-{section}">{text(`keys.section.${section}`)}</h3>
        <dl class={{ editing }}>
          {#if editing}
            {#each rows.flat() as { action, keys: combos } (action)}
              <div>
                <dt>
                  {actionName(action)}
                  {#if isChanged(keys.current, action)}
                    <span class="changed">{text('change_keys.changed')}</span>
                  {/if}
                </dt>
                <dd>{@render combosOf(combos)}</dd>
                <dd class="change">
                  {#if action === 'close'}
                    <span class="none">{text('change_keys.fixed')}</span>
                  {:else}
                    <Button
                      aria-label={text('change_keys.of', { action: actionName(action) })}
                      onclick={() => (changing = { action })}
                    >
                      {text('change_keys.change')}
                    </Button>
                  {/if}
                </dd>
              </div>
            {/each}
          {:else}
            {#each rows as row, i (i)}
              <div>
                <dt>{row.map(({ action }) => text(`keys.${action}`)).join(' · ')}</dt>
                <dd>
                  {#each row as { action, keys: combos } (action)}{@render combosOf(combos)}{/each}
                </dd>
              </div>
            {/each}
          {/if}
        </dl>
      </section>
    {/each}
    <section class="shelf" aria-labelledby="{id}-shelf">
      <h3 id="{id}-shelf">{text('keys.section.shelf')}</h3>
      <dl class={{ editing }}>
        {#if editing}
          {#each shelfKeys.flat() as { name, keys: combos } (name)}
            <div>
              <dt>{text(`keys.shelf.${name}`)}</dt>
              <dd>{@render combosOf(combos)}</dd>
              <dd class="change"><span class="none">{text('change_keys.fixed')}</span></dd>
            </div>
          {/each}
        {:else}
          {#each shelfKeys as row, i (i)}
            <div>
              <dt>{row.map(({ name }) => text(`keys.shelf.${name}`)).join(' · ')}</dt>
              <dd>
                {#each row as { name, keys: combos } (name)}{@render combosOf(combos)}{/each}
              </dd>
            </div>
          {/each}
        {/if}
      </dl>
    </section>
  </div>
  <footer>
    {#if editing}
      <p role="status">{result}</p>
      <Button onclick={() => (resetting = true)}>{text('change_keys.reset_all')}</Button>
      <Button onclick={() => void edit(false)}>{text('change_keys.done')}</Button>
    {:else}
      <p>{text('keys.note')}</p>
      <!-- 설정을 읽지 못했으면 바꾼 키를 저장할 수 없다. -->
      {#if settings.current}
        <Button data-edit onclick={() => void edit(true)}>{text('change_keys.open')}</Button>
      {/if}
      <Button onclick={() => dialog.close()}>{text('action.close')}</Button>
    {/if}
  </footer>
</dialog>

<!-- close 이벤트는 닫힌 뒤에 늦게 온다. 그사이에 연 창까지 닫지 않게 onclose를 그 창에 묶는다(#272). -->
{#each changing ? [changing] : [] as opened (opened)}
  <ChangeKeysDialog
    action={opened.action}
    onclose={() => {
      if (changing === opened) changing = null;
    }}
  />
{/each}
{#if resetting}
  <ResetKeysDialog onconfirm={() => void resetAll()} onclose={() => (resetting = false)} />
{/if}

<style>
  dialog {
    box-sizing: border-box;
    container-type: inline-size;
    width: 800px;
    max-width: calc(100vw - 2 * var(--space-24));
    max-height: calc(100vh - 2 * var(--space-24));
    padding: var(--space-24);
    border: 1px solid var(--line);
    border-radius: var(--radius-dialog);
    background: var(--panel);
    box-shadow: var(--shadow);
    color: var(--fg);
    word-break: keep-all;
  }

  dialog::backdrop {
    background: var(--scrim);
  }

  header {
    display: flex;
    align-items: center;
    gap: var(--space-16);
  }

  h2 {
    margin: 0;
    font-size: var(--ui-2xl);
    font-weight: 600;
  }

  .close {
    display: grid;
    min-width: 28px;
    min-height: 28px;
    margin-left: auto;
    padding: 0;
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--fg);
    place-items: center;
  }

  .close:hover {
    background: var(--hover);
  }

  /* 두 열이 들어가지 않는 창이나 큰 글자에서는 한 열이 된다. */
  .sections {
    display: grid;
    margin-top: var(--space-16);
    gap: var(--space-16) 36px;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 21.5rem), 1fr));
  }

  /* 두 열이면 서재를 찾기의 빈자리로 올린다. 줄을 더 쓰면 기본 창에서 목록이 스크롤된다. */
  @container (min-width: calc(43rem + 36px)) {
    .find {
      grid-area: 2 / 1;
    }

    .window {
      grid-area: 2 / 2 / span 2;
    }

    .shelf {
      grid-area: 3 / 1 / span 2;
    }

    .work {
      grid-area: 4 / 2;
    }
  }

  h3 {
    margin: 0;
    padding-bottom: var(--space-4);
    border-bottom: 1px solid var(--line);
    color: var(--muted);
    font-size: var(--ui-sm);
    font-weight: 600;
  }

  dl {
    margin: var(--space-8) 0 0;
  }

  dl div {
    display: flex;
    min-height: 30px;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-4) var(--space-12);
    font-size: var(--ui-md);
  }

  dd {
    display: flex;
    flex-wrap: wrap;
    margin: 0 0 0 auto;
    gap: var(--space-4) var(--space-12);
  }

  .none {
    color: var(--muted);
  }

  .editing div {
    padding: var(--space-4) 0;
  }

  /* 키가 많으면 단추를 밀어내지 않고 제자리에서 줄을 바꾼다. */
  .editing dd {
    flex: 1 1 min-content;
    justify-content: flex-end;
  }

  .editing .change {
    flex: none;
  }

  .changed {
    margin-left: var(--space-4);
    color: var(--accent);
    font-size: var(--ui-xs);
  }

  footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: var(--space-8);
    margin-top: var(--space-16);
  }

  footer p {
    margin: 0 auto 0 0;
    color: var(--muted);
    font-size: var(--ui-sm);
  }
</style>
