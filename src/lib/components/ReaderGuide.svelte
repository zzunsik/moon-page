<!-- 첫 실행 안내(docs/DESIGN.md 7.2절). 본문을 막지 않으므로 넘기는 키는 그대로 된다. -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { keys } from '../state/keys.svelte';
  import { activeTheme } from '../state/theme.svelte';
  import { keyAsObject, text } from '../strings/ko';
  import Button from './Button.svelte';

  let { onclose }: { onclose: () => void } = $props();

  const id = $props.id();
  // 도구 막대의 키는 모두 뺄 수 없다.
  const key = $derived(keyAsObject(keys.current.keyText('open_bar')!));
  let box: HTMLElement;

  onMount(() => {
    // 책을 여는 동안 뜬 대화 상자의 초점은 빼앗지 않는다.
    if (!document.querySelector('dialog[open]')) box.querySelector('button')?.focus();
  });
</script>

<div bind:this={box} role="dialog" aria-labelledby={id} data-theme={activeTheme.base}>
  <p {id}>{text('reader.guide', { key })}</p>
  <Button kind="primary" onclick={onclose}>{text('reader.guide.close')}</Button>
</div>

<style>
  div {
    position: absolute;
    z-index: 2;
    top: var(--space-24);
    left: 50%;
    display: flex;
    box-sizing: border-box;
    width: 420px;
    max-width: calc(100% - 2 * var(--space-24));
    flex-direction: column;
    align-items: flex-end;
    gap: var(--space-12);
    padding: var(--space-16) var(--space-20);
    border: 1px solid var(--accent);
    border-radius: var(--radius-dialog);
    background: var(--panel);
    box-shadow: var(--shadow);
    color: var(--fg);
    font-size: var(--ui-lg);
    transform: translateX(-50%);
  }

  /* 위쪽을 가리키는 꼬리. */
  div::before {
    position: absolute;
    top: -7px;
    left: calc(50% - 6px);
    width: 12px;
    height: 12px;
    box-sizing: border-box;
    border-top: 1px solid var(--accent);
    border-left: 1px solid var(--accent);
    background: var(--panel);
    content: '';
    transform: rotate(45deg);
  }

  p {
    margin: 0;
    align-self: stretch;
    line-height: 1.65;
    word-break: keep-all;
  }
</style>
