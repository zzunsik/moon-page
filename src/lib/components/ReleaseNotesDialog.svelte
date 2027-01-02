<!-- 새로워진 점. 업데이트한 뒤 처음 켰을 때와 설정에서 띄운다(docs/DESIGN.md 8장, APP-06). -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { showModal } from '../modal';
  import type { Release, Span } from '../release-notes';
  import { activeTheme } from '../state/theme.svelte';
  import { text } from '../strings/ko';
  import Button from './Button.svelte';

  interface Props {
    releases: readonly Release[];
    onclose: () => void;
  }

  let { releases, onclose }: Props = $props();

  const id = $props.id();
  let dialog: HTMLDialogElement;
  let body: HTMLElement;

  onMount(() => {
    const gone = showModal(dialog);
    // 바로 방향키로 읽을 수 있게 글에서 시작한다.
    body.focus();
    return gone;
  });
</script>

{#snippet line(spans: Span[])}
  {#each spans as span, i (i)}
    {#if span.style === 'strong'}
      <strong>{span.text}</strong>
    {:else if span.style === 'code'}
      <code>{span.text}</code>
    {:else}
      {span.text}
    {/if}
  {/each}
{/snippet}

<dialog bind:this={dialog} {onclose} data-theme={activeTheme.base} aria-labelledby="{id}-title">
  <div class="frame">
    <h2 id="{id}-title">{text('release_notes.title')}</h2>
    <!-- 초점을 받아야 키보드로 스크롤한다. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div bind:this={body} class="body" role="region" aria-labelledby="{id}-title" tabindex="0">
      {#each releases as release (release.version)}
        <section aria-labelledby="{id}-{release.version}">
          <h3 id="{id}-{release.version}">
            {release.version}
            {#if release.date}<time datetime={release.date}>{release.date}</time>{/if}
          </h3>
          {#each release.blocks as block, i (i)}
            {#if block.type === 'heading'}
              <h4>{@render line(block.spans)}</h4>
            {:else if block.type === 'paragraph'}
              <p>{@render line(block.spans)}</p>
            {:else}
              <ul>
                {#each block.items as item, i (i)}<li>{@render line(item)}</li>{/each}
              </ul>
            {/if}
          {/each}
        </section>
      {/each}
    </div>
    <footer>
      <Button kind="primary" onclick={() => dialog.close()}>{text('action.close')}</Button>
    </footer>
  </div>
</dialog>

<style>
  dialog {
    box-sizing: border-box;
    width: 560px;
    max-width: calc(100vw - 2 * var(--space-24));
    max-height: calc(100vh - 2 * var(--space-24));
    padding: 0;
    border: 1px solid var(--line);
    border-radius: var(--radius-dialog);
    background: var(--panel);
    box-shadow: var(--shadow);
    color: var(--fg);
  }

  dialog::backdrop {
    background: var(--scrim);
  }

  /* 글이 짧으면 그만큼만 차지하고, 길면 글만 스크롤해 단추는 늘 보인다. */
  .frame {
    display: flex;
    box-sizing: border-box;
    max-height: calc(100vh - 2 * var(--space-24) - 2px);
    flex-direction: column;
    padding: var(--space-24);
  }

  h2 {
    margin: 0;
    font-size: var(--ui-2xl);
    font-weight: 600;
  }

  .body {
    overflow-y: auto;
    min-height: 0;
    margin-top: var(--space-16);
    padding: var(--space-12) var(--space-16);
    border: 1px solid var(--line);
    border-radius: var(--radius-tile);
    font-size: var(--ui-lg);
    line-height: 1.6;
    overflow-wrap: anywhere;
    user-select: text;
    word-break: keep-all;
  }

  .body:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  section + section {
    margin-top: var(--space-24);
    padding-top: var(--space-16);
    border-top: 1px solid var(--line);
  }

  h3 {
    margin: 0;
    font-size: var(--ui-xl);
    font-weight: 600;
  }

  time {
    margin-left: var(--space-4);
    color: var(--muted);
    font-size: var(--ui-md);
    font-weight: 400;
  }

  h4 {
    margin: var(--space-16) 0 0;
    font-size: var(--ui-lg);
    font-weight: 600;
  }

  p {
    margin: var(--space-8) 0 0;
  }

  ul {
    margin: var(--space-8) 0 0;
    padding-left: var(--space-20);
  }

  li + li {
    margin-top: var(--space-8);
  }

  /* 브라우저는 <code>를 고정폭 OS 글꼴로 그린다. */
  code {
    font-family: var(--font-ui);
    font-size: var(--ui-md);
  }

  footer {
    display: flex;
    justify-content: flex-end;
    margin-top: var(--space-16);
  }
</style>
