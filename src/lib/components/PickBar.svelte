<!-- 작품으로 묶거나 묶음에 넣을 책을 고르는 동안 격자 위에 붙는 막대(docs/DESIGN.md 7.6절). -->
<script lang="ts">
  import { activeTheme } from '../state/theme.svelte';
  import { text } from '../strings/ko';
  import Button from './Button.svelte';

  interface Props {
    /** 막대의 이름. */
    label: string;
    /** 무엇을 고르는지. */
    message: string;
    /** `message`에 든 작품이나 묶음의 이름. 길면 한 줄에서 줄인다. */
    name?: string;
    /** 고른 뒤에 누를 단추의 글. */
    confirm: string;
    /** 고른 권수. */
    count: number;
    /** 묶을 만큼 골랐는지. */
    enough: boolean;
    onconfirm: () => void;
    oncancel: () => void;
  }

  let { label, message, name, confirm, count, enough, onconfirm, oncancel }: Props = $props();

  /** 이름의 앞, 이름, 이름의 뒤. */
  const parts = $derived.by(() => {
    const at = name ? message.indexOf(name) : -1;
    if (!name || at < 0) return [message];
    return [message.slice(0, at), name, message.slice(at + name.length)];
  });

  function onkeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
    // 위에 뜬 대화 상자나 패널의 Esc는 그것만 닫는다.
    if (document.querySelector('dialog[open], aside')) return;
    oncancel();
  }
</script>

<svelte:window {onkeydown} />

<div class="bar" role="group" aria-label={label} data-theme={activeTheme.base}>
  <p>
    {#if parts.length > 1}
      {parts[0]}<span class="name" title={parts[1]}>{parts[1]}</span>{parts[2]}
    {:else}
      {message}
    {/if}
    <span role="status">{text('work.picked', { count })}</span>
  </p>
  <Button kind="ghost" onclick={oncancel}>{text('action.cancel')}</Button>
  <Button kind="primary" disabled={!enough} onclick={onconfirm}>
    {confirm}
  </Button>
</div>

<style>
  .bar {
    position: sticky;
    z-index: 1;
    top: 0;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-8);
    padding: var(--space-12) var(--space-16);
    border: 1px solid var(--line);
    border-radius: var(--radius-card);
    background: var(--panel);
    box-shadow: var(--shadow);
    color: var(--fg);
  }

  p {
    min-width: 0;
    flex: 1 1 14rem;
    margin: 0;
    font-size: var(--ui-lg);
    overflow-wrap: anywhere;
    word-break: keep-all;
  }

  /* 이름은 500자까지 쓸 수 있다. 막대가 커지면 아래에 있는 초점을 가린다. 따옴표는 이름과 같은 줄에 남긴다. */
  .name {
    display: inline-block;
    max-width: calc(100% - 2em);
    overflow: hidden;
    text-overflow: ellipsis;
    vertical-align: bottom;
    white-space: nowrap;
  }

  [role='status'] {
    margin-left: var(--space-8);
    color: var(--muted);
    white-space: nowrap;
  }
</style>
