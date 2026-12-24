<!-- 서랍의 탭(docs/DESIGN.md 7.4절). -->
<script lang="ts" generics="Id extends string">
  interface Props {
    /** 화면 읽기 프로그램이 읽는 탭 묶음의 이름. */
    label: string;
    tabs: readonly { id: Id; label: string }[];
    selected: Id;
    /** 탭이 바꾸는 내용의 id. */
    controls: string;
    onselect: (id: Id) => void;
  }

  let { label, tabs, selected, controls, onselect }: Props = $props();
  let list: HTMLElement;

  /** 화살표로 옆 탭을 고른다(WAI-ARIA tabs 패턴). */
  function onkeydown(event: KeyboardEvent) {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step || event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return;
    event.preventDefault();
    const index = tabs.findIndex(({ id }) => id === selected);
    const next = (index + step + tabs.length) % tabs.length;
    onselect(tabs[next].id);
    list.querySelectorAll('button')[next].focus();
  }
</script>

<div bind:this={list} role="tablist" tabindex="-1" aria-label={label} {onkeydown}>
  {#each tabs as tab (tab.id)}
    <button
      type="button"
      role="tab"
      aria-selected={tab.id === selected}
      aria-controls={controls}
      tabindex={tab.id === selected ? 0 : -1}
      onclick={() => onselect(tab.id)}
    >
      {tab.label}
    </button>
  {/each}
</div>

<style>
  div {
    display: flex;
    flex: none;
    gap: 2px;
    padding: 0 var(--space-20);
    border-bottom: 1px solid var(--line);
  }

  button {
    margin-bottom: -1px;
    padding: var(--space-8) var(--space-12);
    border: 0;
    border-bottom: 2px solid transparent;
    background: transparent;
    color: var(--muted);
    font: inherit;
    font-size: var(--ui-md);
  }

  button:hover {
    background: var(--hover);
  }

  button:focus-visible {
    outline-offset: -2px;
  }

  button[aria-selected='true'] {
    border-color: var(--accent);
    color: var(--fg);
    font-weight: 600;
  }

  /* 대비 테마는 투명한 테두리도 그린다. 고른 탭에만 밑줄을 남긴다. 토큰이 시스템 색이라 나머지는 그대로다. */
  @media (forced-colors: active) {
    button[aria-selected='false'] {
      forced-color-adjust: none;
    }
  }
</style>
