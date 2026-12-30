<!-- 단축키 목록(F1과 설정의 [단축키 보기], docs/DESIGN.md 8장, KEY-03). 지금 듣는 키를 그대로 보인다. -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { keyNames } from '../keys/key-map';
  import { showModal } from '../modal';
  import { keys } from '../state/keys.svelte';
  import { text } from '../strings/ko';
  import Button from './Button.svelte';
  import Icon from './Icon.svelte';

  let { onclose }: { onclose: () => void } = $props();

  const id = $props.id();
  const opener = $derived(keys.current.keyText('shortcuts'));
  let dialog: HTMLDialogElement;

  onMount(() => showModal(dialog));
</script>

{#snippet combo(pressed: string)}
  <span class="combo">
    {#each keyNames(pressed) as name, i (i)}
      {#if i > 0}<span class="plus">+</span>{/if}<kbd>{name}</kbd>
    {/each}
  </span>
{/snippet}

<dialog bind:this={dialog} {onclose} aria-labelledby="{id}-title">
  <header>
    <h2 id="{id}-title">{text('keys.title')}</h2>
    {#if opener !== null}{@render combo(opener)}{/if}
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
      <section aria-labelledby="{id}-{section}">
        <h3 id="{id}-{section}">{text(`keys.section.${section}`)}</h3>
        <dl>
          {#each rows as row, i (i)}
            <div>
              <dt>{row.map(({ action }) => text(`keys.${action}`)).join(' · ')}</dt>
              <dd>
                {#each row as { action, keys: combos } (action)}
                  {#each combos as pressed (pressed)}
                    {@render combo(pressed)}
                  {:else}
                    <span class="none">{text('keys.none')}</span>
                  {/each}
                {/each}
              </dd>
            </div>
          {/each}
        </dl>
      </section>
    {/each}
  </div>
  <footer>
    <p>{text('keys.note')}</p>
    <Button onclick={() => dialog.close()}>{text('action.close')}</Button>
  </footer>
</dialog>

<style>
  dialog {
    box-sizing: border-box;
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

  .combo {
    display: inline-flex;
    align-items: center;
    gap: var(--space-4);
    white-space: nowrap;
  }

  .none {
    color: var(--muted);
  }

  .plus {
    color: var(--muted);
    font-size: var(--ui-xs);
  }

  kbd {
    min-width: 1.5em;
    box-sizing: border-box;
    padding: 1px var(--space-8);
    border: 1px solid var(--line);
    border-bottom-width: 2px;
    border-radius: var(--radius-control);
    background: var(--panel);
    font-family: var(--font-ui);
    font-size: var(--ui-sm);
    text-align: center;
  }

  footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-8);
    margin-top: var(--space-16);
  }

  footer p {
    margin: 0;
    color: var(--muted);
    font-size: var(--ui-sm);
  }
</style>
