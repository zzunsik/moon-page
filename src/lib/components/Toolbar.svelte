<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    /** 화면 읽기 프로그램이 읽는 막대 이름. */
    label: string;
    children: Snippet;
  }

  let { label, children }: Props = $props();
  let bar: HTMLDivElement;

  const buttons = () => [...bar.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];

  /** Tab으로는 막대에 한 번만 멈추고, 막대 안에서는 화살표로 옮긴다(WAI-ARIA toolbar 패턴). */
  function setTabStop(current: HTMLButtonElement | undefined) {
    for (const button of bar.querySelectorAll('button')) {
      button.tabIndex = button === current ? 0 : -1;
    }
  }

  // 단추가 생기거나 사라져도 Tab이 멈출 곳은 하나다.
  $effect(() => {
    const keep = () => {
      const all = buttons();
      setTabStop(all.find((button) => button.tabIndex === 0) ?? all[0]);
    };
    setTabStop(buttons()[0]);
    const observer = new MutationObserver(keep);
    observer.observe(bar, { childList: true, subtree: true });
    return () => observer.disconnect();
  });

  function onfocusin(event: FocusEvent) {
    const button = (event.target as Element).closest('button');
    if (button) setTabStop(button);
  }

  function onkeydown(event: KeyboardEvent) {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step || event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return;
    const all = buttons();
    const focused = document.activeElement;
    // 막대 자체에 초점이 있으면 →는 첫 단추로, ←는 마지막 단추로 간다.
    const index =
      focused === bar && step < 0 ? all.length : all.indexOf(focused as HTMLButtonElement);
    if (index < 0 && focused !== bar) return;
    event.preventDefault();
    all[(index + step + all.length) % all.length]?.focus();
  }
</script>

<div bind:this={bar} role="toolbar" tabindex="-1" aria-label={label} {onfocusin} {onkeydown}>
  {@render children()}
</div>

<style>
  div {
    display: flex;
    box-sizing: border-box;
    min-height: 52px;
    align-items: center;
    gap: var(--space-4);
    padding: 0 var(--space-12);
    border-bottom: 1px solid var(--line);
    background: var(--ui);
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.06);
    color: var(--fg);
    font-size: var(--ui-md);
  }

  /* 막대는 창 끝까지 차서 바깥에 그리면 잘린다. */
  div:focus-visible {
    outline-offset: -2px;
  }
</style>
