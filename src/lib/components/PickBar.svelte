<!-- 작품으로 묶을 책을 고르는 동안 격자 위에 붙는 막대(docs/DESIGN.md 7.6절). -->
<script lang="ts">
  import { activeTheme } from '../state/theme.svelte';
  import { text } from '../strings/ko';
  import Button from './Button.svelte';

  interface Props {
    /** 더할 작품의 제목. 새로 묶을 때는 `null`이다. */
    target: string | null;
    /** 고른 권수. */
    count: number;
    /** 묶을 만큼 골랐는지. */
    enough: boolean;
    onconfirm: () => void;
    oncancel: () => void;
  }

  let { target, count, enough, onconfirm, oncancel }: Props = $props();

  function onkeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
    // 위에 뜬 대화 상자나 패널의 Esc는 그것만 닫는다.
    if (document.querySelector('dialog[open], aside')) return;
    oncancel();
  }
</script>

<svelte:window {onkeydown} />

<div class="bar" role="group" aria-label={text('work.group')} data-theme={activeTheme.base}>
  <p>
    {target === null ? text('work.pick') : text('work.pick.add', { title: target })}
    <span role="status">{text('work.picked', { count })}</span>
  </p>
  <Button kind="ghost" onclick={oncancel}>{text('action.cancel')}</Button>
  <Button kind="primary" disabled={!enough} onclick={onconfirm}>
    {text(target === null ? 'work.pick.group' : 'work.pick.add.confirm')}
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

  span {
    margin-left: var(--space-8);
    color: var(--muted);
    white-space: nowrap;
  }
</style>
