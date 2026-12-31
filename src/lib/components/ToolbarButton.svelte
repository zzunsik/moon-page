<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import type { Action } from '../keys/key-map';
  import { keys } from '../state/keys.svelte';

  interface Props extends HTMLButtonAttributes {
    /** 단추 이름. 글자를 보이지 않아도 화면 읽기 프로그램과 툴팁이 쓴다. */
    label: string;
    /** 키 지도의 동작. 그 단축키를 툴팁에 이름과 함께 보인다. */
    shortcut?: Action;
    /** 이 단추가 여는 패널이 열려 있는지. 패널을 여는 단추가 아니면 비운다. */
    open?: boolean;
    /** 켜고 끄는 단추가 켜져 있는지. 켜고 끄는 단추가 아니면 비운다. */
    pressed?: boolean;
    showLabel?: boolean;
    icon: Snippet;
  }

  let { label, title, shortcut, open, pressed, showLabel = false, icon, ...rest }: Props = $props();

  const key = $derived(shortcut ? keys.current.keyText(shortcut) : null);
</script>

<button
  {...rest}
  type="button"
  aria-label={label}
  aria-expanded={open}
  aria-pressed={pressed}
  title={title ?? (key === null ? label : `${label} ${key}`)}
>
  {@render icon()}
  {#if showLabel}<span>{label}</span>{/if}
</button>

<style>
  button {
    display: inline-flex;
    min-width: 36px;
    min-height: 36px;
    flex: none;
    align-items: center;
    justify-content: center;
    gap: var(--space-4);
    padding: 0 var(--space-8);
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: inherit;
    font: inherit;
  }

  button:hover {
    background: var(--hover);
  }

  button[aria-expanded='true'],
  button[aria-pressed='true'] {
    background: var(--hover);
    color: var(--accent);
  }

  /* 대비 테마에는 옅은 바탕이 없다. 켜진 단추를 고른 것으로 칠한다. */
  @media (forced-colors: active) {
    button[aria-expanded='true'],
    button[aria-pressed='true'] {
      background: Highlight;
      color: HighlightText;
      forced-color-adjust: none;
    }
  }
</style>
